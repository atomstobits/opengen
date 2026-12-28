import { describe, expect, it } from 'vitest';
import { catalog, estimateGenerationPricing, planGeneration as quote } from '@media-router/catalog';
import type { GenerateInput } from '@media-router/contracts';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import { listedPriceFallbackQuote } from '../packages/engine/src/opaque-tariff.js';
import { createOpenAIAdapter, observedOpenAICostMicros } from '../packages/engine/src/openai.js';
import { createGoogleImageAdapter } from '../packages/engine/src/google.js';
import { createGoogleVideoAdapter } from '../packages/engine/src/google-video.js';
import {
  observedGoogleImageCostMicros,
  observedGoogleVideoCostMicros,
} from '../packages/engine/src/google-usage.js';
import { catalogSmokeCases } from '../scripts/live-smoke.js';
import { keepOpen } from './helpers/keep-open';

keepOpen();

const png = Buffer.from('89504e470d0a1a0a00000000', 'hex');
const mp4 = Buffer.from('000000186674797069736f6d00000200', 'hex');

describe('fal H3 Max and xAI Grok Imagine Video 1.5 scoped text-to-video tariffs', () => {
  it.each([
    ['480p', 250_000],
    ['768p', 400_000],
    ['1080p', 800_000],
  ] as const)('quotes fal H3 Max five-second text-to-video at %s', (resolution, expected) => {
    const routeId = 'fal-undisclosed/minimax-h3-max';
    const result = quote(
      {
        modelId: 'minimax/h3-max',
        routeId,
        operation: 'text-to-video',
        input: { prompt: 'A paper lantern drifting.', duration: 5, resolution },
        routing: { fallback: false },
      },
      { executableRouteIds: [routeId] },
    );
    expect(result.selectedRouteId).toBe(routeId);
    expect(result.reservationMicros).toBe(expected);
    expect(result.candidates[0]!.notices.join(' ')).toContain('0.7 seconds longer');

    // Legacy alias resolves to the unified route and produces the same quote.
    const aliasResult = quote(
      {
        modelId: 'minimax/h3-max',
        routeId: 'fal-undisclosed/fal-h3-max',
        operation: 'text-to-video',
        input: { prompt: 'A paper lantern drifting.', duration: 5, resolution },
        routing: { fallback: false },
      },
      { executableRouteIds: ['fal-undisclosed/fal-h3-max'] },
    );
    expect(aliasResult.selectedRouteId).toBe(routeId);
    expect(aliasResult.reservationMicros).toBe(expected);

    const expanded = quote(
      {
        modelId: 'minimax/h3-max',
        routeId,
        operation: 'text-to-video',
        input: {
          prompt: 'A paper lantern drifting.',
          duration: 5,
          resolution,
          promptExpansion: 'quality',
        },
        routing: { fallback: false },
      },
      { executableRouteIds: [routeId] },
    );
    expect(expanded.selectedRouteId).toBe(routeId);
    // Conservative +1s headroom above the base 5s tariff
    expect(expanded.candidates[0]!.estimatedCostMicros).toBe(expected + expected / 5);
  });

  it.each([
    [
      'xai/grok-imagine-video-1.5',
      'xai-undisclosed/xai-grok-imagine-video-1.5',
      '480p',
      5,
      400_000,
    ],
    [
      'xai/grok-imagine-video-1.5',
      'xai-undisclosed/xai-grok-imagine-video-1.5',
      '720p',
      5,
      700_000,
    ],
    [
      'xai/grok-imagine-video-1.5',
      'xai-undisclosed/xai-grok-imagine-video-1.5',
      '1080p',
      5,
      1_250_000,
    ],
    [
      'xai/grok-imagine-video-1.5-lite',
      'xai-undisclosed/xai-grok-imagine-video-1.5-lite',
      '480p',
      5,
      100_000,
    ],
    [
      'xai/grok-imagine-video-1.5-lite',
      'xai-undisclosed/xai-grok-imagine-video-1.5-lite',
      '720p',
      5,
      150_000,
    ],
    [
      'xai/grok-imagine-video-1.5-lite',
      'xai-undisclosed/xai-grok-imagine-video-1.5-lite',
      '1080p',
      5,
      700_000,
    ],
  ] as const)(
    'quotes %s (%s) at %s for %ss and adds +$0.01 input-image fee for image-to-video',
    (modelId, routeId, resolution, duration, expected) => {
      const textResult = quote(
        {
          modelId,
          routeId,
          operation: 'text-to-video',
          input: { prompt: 'Ocean waves at dusk.', duration, resolution },
          routing: { fallback: false },
        },
        { executableRouteIds: [routeId] },
      );
      expect(textResult.selectedRouteId).toBe(routeId);
      expect(textResult.reservationMicros).toBe(expected);

      const frameResult = quote(
        {
          modelId,
          routeId,
          operation: 'image-to-video',
          input: {
            prompt: 'Ocean waves at dusk.',
            duration,
            resolution,
            aspectRatio: 'source',
            firstFrame: { url: 'https://media.example.com/frame.png' },
          },
          routing: { fallback: false },
        },
        { executableRouteIds: [routeId] },
      );
      expect(frameResult.selectedRouteId).toBe(routeId);
      expect(frameResult.candidates[0]!.estimatedCostMicros).toBe(expected + 10_000);
    },
  );

  it('registers conservative smoke cases for fal H3 Max and xAI Video 1.5 / Lite', () => {
    const smoke = catalogSmokeCases(catalog);
    expect(smoke.find((entry) => entry.routeId === 'fal-undisclosed/minimax-h3-max')).toMatchObject(
      {
        state: 'ready',
        estimateMicros: 250_000,
        reserveMicros: 500_000,
      },
    );
    expect(
      smoke.find((entry) => entry.routeId === 'xai-undisclosed/xai-grok-imagine-video-1.5'),
    ).toMatchObject({
      state: 'ready',
      estimateMicros: 80_000,
      reserveMicros: 160_000,
    });
    expect(
      smoke.find((entry) => entry.routeId === 'xai-undisclosed/xai-grok-imagine-video-1.5-lite'),
    ).toMatchObject({
      state: 'ready',
      estimateMicros: 20_000,
      reserveMicros: 40_000,
    });
  });
});

describe('OpenAI GPT Image 2 and 2.5 bounded max-token quotes and exact usage settlement', () => {
  it.each([
    ['openai/gpt-image-2', '1K', 'low', 1, 'Boat', 30_340],
    ['openai/gpt-image-2', '1K', 'medium', 1, 'Boat', 75_340],
    ['openai/gpt-image-2', '2K', 'high', 2, 'Boat', 900_340],
    ['openai/gpt-image-2.5-flare', '1K', 'medium', 1, 'Boat', 105_340],
    ['openai/gpt-image-2.5-sunburst', '4K', 'max', 1, 'Boat', 1_920_340],
  ] as const)(
    'computes conservative bounded max-token reservation for %s %s %s x%s',
    (modelId, resolution, quality, count, prompt, expectedMicros) => {
      const route = catalog.routes.find(
        (entry) => entry.modelId === modelId && entry.adapter === 'openai',
      )!;
      expect(route.rates).toEqual([]);
      const input: GenerateInput = {
        modelId,
        routeId: route.id,
        operation: 'text-to-image',
        input: {
          prompt,
          resolution,
          quality,
          count,
          ...(resolution === '4K' ? { aspectRatio: '16:9' } : {}),
        },
        routing: { fallback: false },
      };
      const result = quote(input, { executableRouteIds: [route.id] });
      expect(result.selectedRouteId).toBe(route.id);
      expect(result.reservationMicros).toBe(expectedMicros);
      expect(result.candidates[0]!.estimatedCostMicros).toBeLessThan(expectedMicros);
      expect(result.candidates[0]!.notices.join(' ')).toContain('Estimated token cost');
    },
  );

  it('quotes OpenAI image-edit and custom pixel size conservatively while keeping unsupported 4K square unpriced', () => {
    const route = catalog.routes.find(
      (entry) => entry.modelId === 'openai/gpt-image-2' && entry.adapter === 'openai',
    )!;
    const options = { executableRouteIds: [route.id] };

    const editQuote = quote(
      {
        modelId: route.modelId,
        routeId: route.id,
        operation: 'image-edit',
        input: {
          prompt: 'Edit sky.',
          resolution: '1K',
          references: [{ type: 'image', asset: { url: 'https://media.example.com/ref.png' } }],
        },
      },
      options,
    );
    expect(editQuote.selectedRouteId).toBe(route.id);
    // 1K medium text + 4,096 image input tokens ($0.032768) + 2,500 output tokens ($0.075)
    expect(editQuote.reservationMicros).toBeGreaterThan(107_000);

    const customSizeQuote = quote(
      {
        modelId: route.modelId,
        routeId: route.id,
        operation: 'text-to-image',
        input: { prompt: 'Custom box.', size: { width: 1024, height: 1024 } },
      },
      options,
    );
    expect(customSizeQuote.selectedRouteId).toBe(route.id);
    expect(customSizeQuote.reservationMicros).toBeGreaterThan(75_000);

    expect(
      quote(
        {
          modelId: route.modelId,
          routeId: route.id,
          operation: 'text-to-image',
          input: { prompt: 'Square 4K.', resolution: '4K', aspectRatio: '1:1' },
        },
        options,
      ).selectedRouteId,
    ).toBeNull();
  });

  it('settles exact OpenAI token usage via captureOutputs and fails closed on partial usage', async () => {
    // 56 text input tokens * $5/1M = $0.00028; 1,000 image output tokens * $30/1M = $0.03000 -> 30,280 micros
    expect(
      observedOpenAICostMicros({
        usage: {
          total_tokens: 1_056,
          input_tokens: 56,
          output_tokens: 1_000,
          input_tokens_details: { text_tokens: 56, image_tokens: 0 },
        },
      }),
    ).toBe(30_280);

    // Cached text input: 40 cached ($1.25/1M = 50,000 pico) + 16 uncached ($5/1M = 80,000 pico) + 440 output ($30/1M = 13,200,000 pico) = 13,330,000 pico -> 13,330 micros
    expect(
      observedOpenAICostMicros({
        usage: {
          total_tokens: 496,
          input_tokens: 56,
          output_tokens: 440,
          input_tokens_details: { text_tokens: 56, image_tokens: 0, cached_tokens: 40 },
        },
      }),
    ).toBe(13_330);

    // Ambiguous cached modality mix fails closed to null
    expect(
      observedOpenAICostMicros({
        usage: {
          total_tokens: 300,
          input_tokens: 100,
          output_tokens: 200,
          input_tokens_details: { text_tokens: 50, image_tokens: 50, cached_tokens: 20 },
        },
      }),
    ).toBeNull();

    const route = catalog.routes.find(
      (entry) => entry.modelId === 'openai/gpt-image-2.5-flare' && entry.adapter === 'openai',
    )!;
    const deployment = catalog.deployments.find((entry) => entry.id === route.deploymentId)!;
    const input = parseGenerationRequest({
      modelId: route.modelId,
      routeId: route.id,
      operation: 'text-to-image',
      input: { prompt: 'A red paper sailboat.', resolution: '1K' },
    });
    const adapter = createOpenAIAdapter({
      env: { OPENAI_API_KEY: 'fixture' },
      fetch: async () =>
        Response.json({
          data: [{ b64_json: png.toString('base64') }],
          usage: {
            total_tokens: 451,
            input_tokens: 11,
            output_tokens: 440,
            input_tokens_details: { text_tokens: 11, image_tokens: 0 },
          },
        }),
      captureOutputs: async () => [
        {
          url: 'https://assets.example.com/out.png',
          mediaType: 'image/png',
          fidelity: 'unverified',
        },
      ],
    });
    const submitted = await adapter.submit({ jobId: 'job-1', input, route, deployment });
    // 11 * 5_000 + 440 * 30_000 = 13_255_000 pico -> 13,255 micros (much lower than bounded reservation!)
    expect(submitted.immediateResult).toMatchObject({
      status: 'succeeded',
      billedCostMicros: 13_255,
    });
  });
});

describe('Google Nano Banana 2.1 and Gemini Omni 1.1 Flash bounded max-token quotes and usage settlement', () => {
  it('quotes bounded max-token reservations for Nano Banana text-to-image and Omni text-to-video', () => {
    const nanoRoute = catalog.routes.find(
      (entry) => entry.modelId === 'google/nano-banana-2.1' && entry.adapter === 'google',
    )!;
    expect(nanoRoute.rates).toEqual([]);
    const nanoQuote = quote(
      {
        modelId: nanoRoute.modelId,
        routeId: nanoRoute.id,
        operation: 'text-to-image',
        input: { prompt: 'Boat', resolution: '1K', thinkingLevel: 'minimal' },
        routing: { fallback: false },
      },
      { executableRouteIds: [nanoRoute.id] },
    );
    // (68 * 1,500 + 2,048 * 7,500 + 1,120 * 30,000) pico = 102,000 + 15,360,000 + 33,600,000 = 49,062,000 pico -> 49,062 micros
    expect(nanoQuote.selectedRouteId).toBe(nanoRoute.id);
    expect(nanoQuote.reservationMicros).toBe(49_062);

    // Multi-output and edit remain unpriced on Google Nano Banana
    expect(
      quote(
        {
          modelId: nanoRoute.modelId,
          routeId: nanoRoute.id,
          operation: 'text-to-image',
          input: { prompt: 'Boat', resolution: '1K', count: 2 },
        },
        { executableRouteIds: [nanoRoute.id] },
      ).selectedRouteId,
    ).toBeNull();

    const omniRoute = catalog.routes.find(
      (entry) => entry.modelId === 'google/gemini-omni-1.1-flash' && entry.adapter === 'google',
    )!;
    expect(omniRoute.rates).toEqual([]);
    const omniQuote = quote(
      {
        modelId: omniRoute.modelId,
        routeId: omniRoute.id,
        operation: 'text-to-video',
        input: { prompt: 'Boat', resolution: '720p', duration: 5 },
        routing: { fallback: false },
      },
      { executableRouteIds: [omniRoute.id] },
    );
    // (68 * 1,500 + 8,192 * 9,000 + 30,000 * 12,000) pico = 102,000 + 73,728,000 + 360,000,000 = 433,830,000 pico -> 433,830 micros
    // (Effective Dec 3, 2026, Google routes gemini-omni-1.1-flash to gemini-omni-1.2-flash and bills at $12/1M video output.)
    expect(omniQuote.selectedRouteId).toBe(omniRoute.id);
    expect(omniQuote.reservationMicros).toBe(433_830);

    // Image-to-video, reference-to-video, video-edit, and video-extend now produce bounded max-token quotes on Omni
    const omniI2v = quote(
      {
        modelId: omniRoute.modelId,
        routeId: omniRoute.id,
        operation: 'image-to-video',
        input: {
          prompt: 'Boat',
          resolution: '720p',
          duration: 5,
          firstFrame: { url: 'https://media.example.com/f.png' },
        },
      },
      { executableRouteIds: [omniRoute.id] },
    );
    expect(omniI2v.selectedRouteId).toBe(omniRoute.id);
    // Adds 3,000 image input tokens * $1.50/1M = 4,500 micros over text-to-video
    expect(omniI2v.reservationMicros).toBe(433_830 + 4_500);
  });

  it('settles conserved Google modality token usage and leaves incomplete or cached usage unresolved', async () => {
    // Nano Banana: 20 input ($1.50/1M = 30,000 pico) + (10 text + 300 thought) * $7.50/1M (2,325,000 pico) + 1,120 image * $30/1M (33,600,000 pico) = 35,955,000 pico -> 35,955 micros
    const nanoUsage = {
      total_tokens: 1_450,
      total_input_tokens: 20,
      total_output_tokens: 1_130,
      total_thought_tokens: 300,
      output_tokens_by_modality: [
        { modality: 'text', tokens: 10 },
        { modality: 'image', tokens: 1_120 },
      ],
    };
    expect(observedGoogleImageCostMicros({ usage: nanoUsage })).toBe(35_955);

    // Non-conserved total_tokens or missing modality breakdown fails closed to null
    expect(
      observedGoogleImageCostMicros({ usage: { ...nanoUsage, total_tokens: 1_451 } }),
    ).toBeNull();
    expect(
      observedGoogleImageCostMicros({
        usage: { ...nanoUsage, output_tokens_by_modality: undefined },
      }),
    ).toBeNull();
    expect(
      observedGoogleVideoCostMicros({
        usage: { ...nanoUsage, total_cached_tokens: 5, total_tokens: 1_455 },
      }),
    ).toBeNull();

    // Live GCP Billing SKU shape (gemini-3.1-flash-lite-image, 2026-11-27):
    // 19 input ($0.25/1M = 4,750 nano) + 385 residual thought/text output ($1.50/1M = 577,500 nano)
    // + 1,120 image output ($30/1M = 33,600,000 nano) = 34,182,250 nano -> 34,183 micros
    const flashLiteThoughtResidual = {
      usage: {
        total_tokens: 1_524,
        total_input_tokens: 19,
        total_output_tokens: 1_505,
        total_thought_tokens: 0,
        total_cached_tokens: 0,
        total_tool_use_tokens: 0,
        output_tokens_by_modality: [{ modality: 'image', tokens: 1_120 }],
      },
      steps: [
        { type: 'user_input', content: [{ type: 'text', text: 'Minimal ceramic vase.' }] },
        { type: 'thought', content: null },
        {
          type: 'model_output',
          content: [{ type: 'image', mime_type: 'image/jpeg', data: 'AAAA' }],
        },
      ],
    };
    expect(
      observedGoogleImageCostMicros(flashLiteThoughtResidual, 'gemini-3.1-flash-lite-image'),
    ).toBe(34_183);

    // Residual output MUST fail closed without proving steps, with extra image/unknown blocks,
    // without image modality tokens, or on video interactions
    expect(
      observedGoogleImageCostMicros(
        { usage: flashLiteThoughtResidual.usage },
        'gemini-3.1-flash-lite-image',
      ),
    ).toBeNull();
    expect(
      observedGoogleImageCostMicros(
        {
          usage: flashLiteThoughtResidual.usage,
          steps: [
            { type: 'user_input', content: [{ type: 'text', text: 'No thought step.' }] },
            {
              type: 'model_output',
              content: [{ type: 'image', mime_type: 'image/jpeg', data: 'AAAA' }],
            },
          ],
        },
        'gemini-3.1-flash-lite-image',
      ),
    ).toBeNull();
    expect(
      observedGoogleImageCostMicros(
        {
          usage: flashLiteThoughtResidual.usage,
          steps: [
            { type: 'thought', content: null },
            {
              type: 'model_output',
              content: [
                { type: 'image', mime_type: 'image/jpeg', data: 'AAAA' },
                { type: 'image', mime_type: 'image/jpeg', data: 'BBBB' },
              ],
            },
          ],
        },
        'gemini-3.1-flash-lite-image',
      ),
    ).toBeNull();
    expect(
      observedGoogleImageCostMicros(
        {
          usage: flashLiteThoughtResidual.usage,
          steps: [
            { type: 'thought', content: null },
            {
              type: 'model_output',
              content: [
                { type: 'image', mime_type: 'image/jpeg', data: 'AAAA' },
                { type: 'audio', mime_type: 'audio/mp3', data: 'BBBB' },
              ],
            },
          ],
        },
        'gemini-3.1-flash-lite-image',
      ),
    ).toBeNull();
    expect(
      observedGoogleImageCostMicros(
        {
          usage: { ...flashLiteThoughtResidual.usage, output_tokens_by_modality: [] },
          steps: flashLiteThoughtResidual.steps,
        },
        'gemini-3.1-flash-lite-image',
      ),
    ).toBeNull();
    expect(
      observedGoogleVideoCostMicros(
        {
          usage: {
            total_tokens: 60_500,
            total_input_tokens: 200,
            total_output_tokens: 60_300,
            total_thought_tokens: 0,
            output_tokens_by_modality: [{ modality: 'video', tokens: 60_000 }],
          },
          steps: flashLiteThoughtResidual.steps,
        },
        'gemini-omni-1.2-flash',
      ),
    ).toBeNull();

    const nanoRoute = catalog.routes.find(
      (entry) => entry.modelId === 'google/nano-banana-2.1' && entry.adapter === 'google',
    )!;
    const deployment = catalog.deployments.find((entry) => entry.id === nanoRoute.deploymentId)!;
    const imageAdapter = createGoogleImageAdapter({
      env: { GEMINI_API_KEY: 'fixture' },
      fetch: async () =>
        Response.json({
          id: 'ix-1',
          status: 'completed',
          usage: nanoUsage,
          steps: [
            {
              type: 'model_output',
              content: [{ type: 'image', mime_type: 'image/png', data: png.toString('base64') }],
            },
          ],
        }),
      captureOutputs: async () => [
        {
          url: 'https://assets.example.com/nano.png',
          mediaType: 'image/png',
          fidelity: 'unverified',
        },
      ],
    });
    const polledNano = await imageAdapter.poll({
      jobId: 'job-nano',
      upstreamId: 'ix-1',
      input: parseGenerationRequest({
        modelId: nanoRoute.modelId,
        operation: 'text-to-image',
        input: { prompt: 'Boat', resolution: '1K' },
      }),
      route: nanoRoute,
      deployment,
    });
    expect(polledNano).toMatchObject({ status: 'succeeded', billedCostMicros: 35_955 });

    // Omni 1.1 (routed to 1.2 rates effective Dec 3, 2026): 20 input ($1.50/1M = 30,000 pico) + 400 thought ($9/1M = 3,600,000 pico) + 28,960 video ($12/1M = 347,520,000 pico) = 351,150,000 pico -> 351,150 micros
    const omniRoute = catalog.routes.find(
      (entry) => entry.modelId === 'google/gemini-omni-1.1-flash' && entry.adapter === 'google',
    )!;
    const videoAdapter = createGoogleVideoAdapter({
      env: { GEMINI_API_KEY: 'fixture' },
      fetch: async () =>
        Response.json({
          id: 'ix-2',
          status: 'completed',
          usage: {
            total_tokens: 29_380,
            total_input_tokens: 20,
            total_output_tokens: 28_960,
            total_thought_tokens: 400,
            output_tokens_by_modality: [{ modality: 'video', tokens: 28_960 }],
          },
          steps: [
            {
              type: 'model_output',
              content: [{ type: 'video', mime_type: 'video/mp4', data: mp4.toString('base64') }],
            },
          ],
        }),
      captureOutputs: async () => [
        {
          url: 'https://assets.example.com/omni.mp4',
          mediaType: 'video/mp4',
          fidelity: 'unverified',
        },
      ],
    });
    const polledOmni = await videoAdapter.poll({
      jobId: 'job-omni',
      upstreamId: 'ix-2',
      input: parseGenerationRequest({
        modelId: omniRoute.modelId,
        operation: 'text-to-video',
        input: { prompt: 'Boat', resolution: '720p', duration: 5 },
      }),
      route: omniRoute,
      deployment,
    });
    expect(polledOmni).toMatchObject({ status: 'succeeded', billedCostMicros: 351_150 });
  });
});

describe('Normal-case estimates vs internal conservative reservations', () => {
  const byteplusSeedance = 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5';
  const replicateSeedance = 'replicate-undisclosed/bytedance-seedance-2.5';
  const falSeedance = 'fal-undisclosed/bytedance-seedance-2.5';
  const allSeedance = [byteplusSeedance, replicateSeedance, falSeedance];

  it.each([
    ['480p', 513_600, 514_000, 555_266],
    ['720p', 1_155_600, 1_156_000, 1_220_656],
  ] as const)(
    'routes Seedance 2.5 %s 5s 16:9 to official BytePlus via normal-case estimate while keeping internal hold conservative and hidden from external estimates',
    (resolution, expectedBytePlusEst, expectedReplicateEst, expectedBytePlusReserve) => {
      const request: GenerateInput = {
        modelId: 'bytedance/seedance-2.5',
        operation: 'text-to-video',
        input: {
          prompt: 'Ocean mist over cedar cliffs.',
          resolution,
          duration: 5,
          aspectRatio: '16:9',
        },
      };

      const plan = quote(request, { executableRouteIds: allSeedance });
      expect(plan.selectedRouteId).toBe(byteplusSeedance);
      expect(plan.reservationMicros).toBe(expectedBytePlusReserve);
      expect(plan.candidateReservationMicros?.[byteplusSeedance]).toBe(expectedBytePlusReserve);
      expect(plan.candidateReservationMicros?.[replicateSeedance]).toBe(expectedReplicateEst);

      const bpCandidate = plan.candidates.find((c) => c.routeId === byteplusSeedance)!;
      const repCandidate = plan.candidates.find((c) => c.routeId === replicateSeedance)!;
      expect(bpCandidate.estimatedCostMicros).toBe(expectedBytePlusEst);
      expect(repCandidate.estimatedCostMicros).toBe(expectedReplicateEst);
      expect(bpCandidate.estimatedCostMicros!).toBeLessThan(repCandidate.estimatedCostMicros!);

      const externalEstimate = estimateGenerationPricing(request, {
        executableRouteIds: allSeedance,
      });
      expect(externalEstimate).not.toHaveProperty('reservationMicros');
      expect(externalEstimate).not.toHaveProperty('candidateReservationMicros');
      expect(externalEstimate.selectedRouteId).toBe(byteplusSeedance);
      expect(externalEstimate.lowestEstimatedCostMicros).toBe(expectedBytePlusEst);
      expect(externalEstimate.recommendedMaxCostMicros).toBe(expectedBytePlusReserve);
      for (const candidate of externalEstimate.candidates) {
        expect(candidate).not.toHaveProperty('reservationMicros');
      }
    },
  );

  it('enforces maxCostMicros against internal conservative reservation on Seedance 2.5 so tight caps select Replicate safely', () => {
    const tightCapRequest: GenerateInput = {
      modelId: 'bytedance/seedance-2.5',
      operation: 'text-to-video',
      maxCostMicros: 1_160_000,
      input: {
        prompt: 'Ocean mist over cedar cliffs.',
        resolution: '720p',
        duration: 5,
        aspectRatio: '16:9',
      },
    };
    const plan = quote(tightCapRequest, { executableRouteIds: allSeedance });
    // BytePlus normal estimate is $1.1556, but internal hold is $1.2207 > $1.16 cap -> falls back to Replicate ($1.1560).
    expect(plan.selectedRouteId).toBe(replicateSeedance);
    expect(plan.reservationMicros).toBe(1_156_000);
    expect(plan.candidates.find((c) => c.routeId === byteplusSeedance)).toMatchObject({
      executable: false,
      reason:
        'Maximum spend ceiling exceeds the request budget; raise maxCostMicros to cover this variable-billed route.',
    });
  });

  it('routes Seedance 2.5 reference-to-video to official BytePlus using normal-case estimate while preserving worst-case internal hold', () => {
    const request: GenerateInput = {
      modelId: 'bytedance/seedance-2.5',
      operation: 'reference-to-video',
      input: {
        prompt: 'Preserve camera sweep.',
        resolution: '720p',
        duration: 5,
        aspectRatio: '16:9',
        references: [{ type: 'video', asset: { url: 'https://assets.example.com/ref.mp4' } }],
      },
    };
    const plan = quote(request, { executableRouteIds: allSeedance });
    expect(plan.selectedRouteId).toBe(byteplusSeedance);
    // Normal-case: (5s output + 5s typical ref) * 21,600 tok/s * $6.40/1M = $1.3824 vs Replicate flat $4.8380
    expect(plan.candidates.find((c) => c.routeId === byteplusSeedance)?.estimatedCostMicros).toBe(
      1_382_400,
    );
    expect(plan.candidates.find((c) => c.routeId === replicateSeedance)?.estimatedCostMicros).toBe(
      4_838_000,
    );
    // Internal conservative hold still covers 5s output + 30s max ref video + latent frame ceiling
    expect(plan.reservationMicros).toBe(4_993_024);
  });

  it('routes official Google Gemini Omni 1.2 Flash and Nano Banana 2 ahead of flat-rate fal via normal-case estimates', () => {
    const omniPlan = quote(
      {
        modelId: 'google/gemini-omni-1.2-flash',
        operation: 'text-to-video',
        input: { prompt: 'Rain over a quiet courtyard.', resolution: '720p', duration: 5 },
      },
      {
        executableRouteIds: [
          'google-undisclosed/google-gemini-omni-1.2-flash',
          'fal-undisclosed/google-gemini-omni-1.2-flash',
        ],
      },
    );
    expect(omniPlan.selectedRouteId).toBe('google-undisclosed/google-gemini-omni-1.2-flash');
    expect(omniPlan.reservationMicros!).toBeGreaterThan(
      omniPlan.candidates.find((c) => c.routeId === omniPlan.selectedRouteId)!.estimatedCostMicros!,
    );

    // 1080p Gemini Omni 1.2 Flash must also use the published 8,688 tok/s conversion (~$0.104/s vs fal $0.1229/s).
    const omni1080Plan = quote(
      {
        modelId: 'google/gemini-omni-1.2-flash',
        operation: 'text-to-video',
        input: { prompt: 'Rain over a quiet courtyard.', resolution: '1080p', duration: 5 },
      },
      {
        executableRouteIds: [
          'google-undisclosed/google-gemini-omni-1.2-flash',
          'fal-undisclosed/google-gemini-omni-1.2-flash',
        ],
      },
    );
    expect(omni1080Plan.selectedRouteId).toBe('google-undisclosed/google-gemini-omni-1.2-flash');
    expect(
      omni1080Plan.candidates.find((c) => c.routeId === omni1080Plan.selectedRouteId)!
        .estimatedCostMicros!,
    ).toBeLessThan(
      omni1080Plan.candidates.find(
        (c) => c.routeId === 'fal-undisclosed/google-gemini-omni-1.2-flash',
      )!.estimatedCostMicros!,
    );

    const nb2Plan = quote(
      {
        modelId: 'google/nano-banana-2',
        operation: 'text-to-image',
        input: { prompt: 'Studio ceramic cup.', resolution: '1K' },
      },
      {
        executableRouteIds: [
          'google-undisclosed/google-nano-banana-2',
          'fal-undisclosed/google-nano-banana-2',
        ],
      },
    );
    expect(nb2Plan.selectedRouteId).toBe('google-undisclosed/google-nano-banana-2');
    expect(nb2Plan.reservationMicros!).toBeGreaterThan(
      nb2Plan.candidates.find((c) => c.routeId === nb2Plan.selectedRouteId)!.estimatedCostMicros!,
    );
  });

  it('uses canonical GPT Image 2, 2.5, and 2.6 typical token tables below internal ceilings', () => {
    const gpt2Low = quote(
      {
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        routeId: 'openai-undisclosed/openai-gpt-image-2',
        input: { prompt: 'Ceramic mug.', resolution: '1K', quality: 'low' },
      },
      { executableRouteIds: ['openai-undisclosed/openai-gpt-image-2'] },
    );
    // 196 canonical output tokens * $30/1M = 5,880 micro-USD + small prompt input tokens.
    expect(gpt2Low.candidates[0]!.estimatedCostMicros).toBeGreaterThanOrEqual(5_880);
    expect(gpt2Low.candidates[0]!.estimatedCostMicros).toBeLessThan(7_000);
    expect(gpt2Low.reservationMicros!).toBeGreaterThan(gpt2Low.candidates[0]!.estimatedCostMicros!);

    for (const quality of ['low', 'medium', 'high', 'xhigh', 'max', 'auto'] as const) {
      const gpt26 = quote(
        {
          modelId: 'openai/gpt-image-2.6-flare',
          operation: 'text-to-image',
          routeId: 'openai-undisclosed/openai-gpt-image-2.6-flare',
          input: { prompt: 'Architectural glass pavilion.', resolution: '1K', quality },
        },
        { executableRouteIds: ['openai-undisclosed/openai-gpt-image-2.6-flare'] },
      );
      expect(gpt26.selectedRouteId).toBe('openai-undisclosed/openai-gpt-image-2.6-flare');
      expect(gpt26.candidates[0]!.estimatedCostMicros!).toBeGreaterThan(0);
      expect(gpt26.reservationMicros!).toBeGreaterThan(gpt26.candidates[0]!.estimatedCostMicros!);
    }
    const gpt26Medium = quote(
      {
        modelId: 'openai/gpt-image-2.6-flare',
        operation: 'text-to-image',
        routeId: 'openai-undisclosed/openai-gpt-image-2.6-flare',
        input: { prompt: 'Architectural glass pavilion.', resolution: '1K', quality: 'medium' },
      },
      { executableRouteIds: ['openai-undisclosed/openai-gpt-image-2.6-flare'] },
    );
    // 1,449 canonical output tokens * $30/1M = 43,470 micro-USD + prompt tokens (not 2.5's 439 tokens).
    expect(gpt26Medium.candidates[0]!.estimatedCostMicros).toBeGreaterThanOrEqual(43_470);
    expect(gpt26Medium.candidates[0]!.estimatedCostMicros).toBeLessThan(50_000);
  });

  // Output tokens from the calculator on
  // https://developers.openai.com/api/docs/guides/image-generation, read on 2026-12-23.
  it.each([
    ['openai/gpt-image-2.5-flare', 'high', { '1K': 1_756, '2K': 3_568, '4K': 3_336 }],
    ['openai/gpt-image-2.5-flare', 'xhigh', { '1K': 3_122, '2K': 6_343, '4K': 5_930 }],
    ['openai/gpt-image-2.6-flare', 'medium', { '1K': 1_449, '2K': 2_944, '4K': 2_855 }],
    ['openai/gpt-image-2.6-flare', 'high', { '1K': 1_756, '2K': 3_568, '4K': 3_336 }],
    ['openai/gpt-image-2.6-flare', 'xhigh', { '1K': 3_122, '2K': 6_343, '4K': 5_930 }],
    ['openai/gpt-image-2.6-sunburst', 'high', { '1K': 1_756, '2K': 3_568, '4K': 3_336 }],
  ] as const)('estimates %s at %s quality as OpenAI does', (modelId, quality, tokens) => {
    const routeId = `openai-undisclosed/${modelId.replace('/', '-')}`;
    for (const resolution of ['1K', '2K', '4K'] as const) {
      const plan = quote(
        {
          modelId,
          operation: 'text-to-image',
          routeId,
          input: { prompt: 'Mug.', resolution, aspectRatio: '16:9', quality },
        },
        { executableRouteIds: [routeId] },
      );
      // $30 per million output tokens, and less than $0.0001 for the prompt.
      const promptCost = plan.candidates[0]!.estimatedCostMicros! - tokens[resolution] * 30;
      expect(promptCost).toBeGreaterThanOrEqual(0);
      expect(promptCost).toBeLessThan(100);
    }
  });

  // Atlas Cloud says it reserves 8,000 text-output tokens at $6.50/1M per image and settles to the
  // tokens used (https://www.atlascloud.ai/pricing/models, 2026-12-22). Nobody has seen such a bill,
  // so the estimate counts them until one shows they are not charged.
  it.each([
    ['openai/gpt-image-2.5-flare', 'low', 196],
    ['openai/gpt-image-2.5-flare', 'medium', 439],
    ['openai/gpt-image-2.5-sunburst', 'medium', 439],
    ['openai/gpt-image-2.6-flare', 'low', 823],
    ['openai/gpt-image-2.6-flare', 'medium', 1_449],
    ['openai/gpt-image-2.6-sunburst', 'medium', 1_449],
  ] as const)(
    'counts text output in the Atlas Cloud estimate for %s at %s quality',
    (modelId, quality, imageTokens) => {
      const routeId = `atlascloud-undisclosed/${modelId.replace('/', '-')}`;
      const plan = quote(
        {
          modelId,
          operation: 'text-to-image',
          routeId,
          input: { prompt: 'Ceramic mug.', resolution: '1K', quality },
        },
        { executableRouteIds: [routeId] },
      );
      const tokenMicros = imageTokens * 19.5 + 8_192 * 6.5;
      const estimate = plan.candidates[0]!.estimatedCostMicros!;
      expect(estimate).toBeGreaterThanOrEqual(tokenMicros);
      // Only the short prompt is added.
      expect(estimate - tokenMicros).toBeLessThan(100);
      expect(plan.reservationMicros!).toBeGreaterThanOrEqual(estimate);
      expect(plan.candidates[0]!.notices.join(' ')).toContain('may be lower');
    },
  );

  it('estimates fal Seedance 2.0 Fast at its billed rate and holds the dearer table rate', () => {
    const routeId = 'fal-undisclosed/bytedance-seedance-2.0-fast';
    const plan = quote(
      {
        modelId: 'bytedance/seedance-2.0-fast',
        operation: 'text-to-video',
        routeId,
        input: { prompt: 'Ceramic mug.', resolution: '720p', duration: 5, aspectRatio: '16:9' },
      },
      { executableRouteIds: [routeId] },
    );
    // fal's own example: $0.2419 for every second of 720p video.
    expect(plan.candidates[0]!.estimatedCostMicros! / 5).toBeCloseTo(241_920, -2);
    expect(plan.reservationMicros!).toBeGreaterThanOrEqual(5 * 302_400);
    // fal's page lists both rates, so the estimate says that the bill can be higher.
    expect(plan.candidates[0]!.notices.join(' ')).toContain('also lists $14.00/1M');
    // With no bill from fal, charge the dearer rate: fal may have billed it.
    const route = catalog.routes.find(({ id }) => id === routeId)!;
    expect(
      listedPriceFallbackQuote(route, {
        modelId: route.modelId,
        operation: 'text-to-video',
        routeId,
        input: { prompt: 'Ceramic mug.', resolution: '720p', duration: 5, aspectRatio: '16:9' },
      }),
    ).toEqual({ kind: 'listed-quote', amountMicros: 5 * 302_400 });
  });
});
