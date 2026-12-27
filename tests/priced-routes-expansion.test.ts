import { describe, expect, it } from 'vitest';
import { boundedManagedRouteQuote, catalog, planGeneration } from '@media-router/catalog';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import type { GenerateInput, OutputAsset } from '@media-router/contracts';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { privateStorageFixture } from './helpers/private-storage.js';
import {
  createBflAdapter,
  createFalAdapter,
  createMiniMaxAdapter,
  createOpenAIAdapter,
  createPikaAdapter,
  createReplicateAdapter,
  createRunwayAdapter,
  Engine,
  falDeliveryApiKey,
  inspectInputImageDimensions,
  isOpaqueBillingRoute,
  listedPriceFallbackQuote,
  snapshotCredentialEnvironment,
  SubmissionRejected,
  type AdapterContext,
  type StoreProviderOutput,
} from '@media-router/engine';
import { keepOpen } from './helpers/keep-open';

keepOpen();

const IMAGE_ASSET = { url: 'https://assets.example.com/source.png' } as const;
const VIDEO_ASSET = { url: 'https://assets.example.com/clip.mp4' } as const;
const VALID_MP3 = Buffer.concat([
  Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00', 'binary'),
  Buffer.from([0xff, 0xfb, 0x90, 0x00, 0x00, 0x00, 0x00, 0x00]),
]);

function routeAndDeployment(routeId: string) {
  const route = catalog.routes.find((r) => r.id === routeId);
  if (!route) throw new Error(`Missing route: ${routeId}`);
  const deployment = catalog.deployments.find((d) => d.id === route.deploymentId);
  if (!deployment) throw new Error(`Missing deployment: ${route.deploymentId}`);
  return { route, deployment };
}

function makeCtx(routeId: string, rawInput: GenerateInput): AdapterContext {
  const { route, deployment } = routeAndDeployment(routeId);
  return {
    jobId: '00000000-0000-4000-8000-000000000101',
    route,
    deployment,
    input: parseGenerationRequest(rawInput),
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Milestone 1 — OpenAI TTS, fal utility & US Seedance 2.0, and active-route operation gaps', () => {
  it('executes openai/gpt-4o-mini-tts via /v1/audio/speech SSE with conservative upper-bound reservation and authoritative usage settlement', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const storeOutput: StoreProviderOutput = async ({ jobId, mediaType, bytes }) => {
      const asset: OutputAsset = {
        url: `https://outputs.opengen.test/${jobId}.mp3`,
        mediaType,
        fidelity: 'unverified',
        byteLength: bytes.byteLength,
      };
      return asset;
    };
    const ssePayload = [
      `data: ${JSON.stringify({ type: 'speech.audio.delta', audio: VALID_MP3.subarray(0, 8).toString('base64') })}`,
      '',
      `data: ${JSON.stringify({ type: 'speech.audio.delta', audio: VALID_MP3.subarray(8).toString('base64') })}`,
      '',
      `data: ${JSON.stringify({ type: 'speech.audio.done', usage: { input_tokens: 18, output_tokens: 250, total_tokens: 268 } })}`,
      '',
    ].join('\n');
    const adapter = createOpenAIAdapter({
      env: { OPENAI_API_KEY: 'sk-test' },
      storeOutput,
      fetch: async (url, init) => {
        calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return new Response(ssePayload, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      },
    });
    const ctx = makeCtx('openai-undisclosed/openai-gpt-4o-mini-tts', {
      modelId: 'openai/gpt-4o-mini-tts',
      operation: 'text-to-speech',
      routeId: 'openai-undisclosed/openai-gpt-4o-mini-tts',
      billing: 'managed',
      input: {
        prompt: 'Welcome to OpenGen unified media routing.',
        voice: 'marin',
        speed: 1.15,
        systemPrompt: 'Speak warmly and concisely.',
        outputFormat: 'mp3',
      },
    });
    expect(adapter.isConfigured(ctx.route, ctx.deployment)).toBe(true);
    expect(adapter.preflight(ctx)).toBeNull();
    expect(isOpaqueBillingRoute(ctx.route)).toBe(false);

    const plan = planGeneration(ctx.input, { executableRouteIds: [ctx.route.id] });
    expect(plan.selectedRouteId).toBe(ctx.route.id);
    // Conservative hold covers UTF-8 text byte ceiling + 16,384 audio output token ceiling (> $0.19)
    expect(plan.reservationMicros!).toBeGreaterThanOrEqual(196_608);
    expect(plan.reservationMicros!).toBeGreaterThan(plan.candidates[0]!.estimatedCostMicros!);
    const fallback = listedPriceFallbackQuote(ctx.route, ctx.input);
    expect(fallback?.amountMicros).toBe(plan.candidates[0]?.estimatedCostMicros);

    // Non-Latin CJK text with slow-delivery instructions still stays strictly bounded by reservation
    const slowCjkPlan = planGeneration(
      parseGenerationRequest({
        modelId: 'openai/gpt-4o-mini-tts',
        operation: 'text-to-speech',
        routeId: ctx.route.id,
        billing: 'managed',
        input: {
          prompt: '你好世界，这是一个缓慢朗读测试。'.repeat(20),
          systemPrompt: 'Speak extremely slowly with long dramatic pauses.',
          speed: 0.25,
        },
      }),
      { executableRouteIds: [ctx.route.id] },
    );
    expect(slowCjkPlan.reservationMicros!).toBeGreaterThan(197_000);

    const submitted = await adapter.submit(ctx);
    expect(submitted.immediateResult?.status).toBe('succeeded');
    expect(submitted.immediateResult?.outputs?.[0]?.mediaType).toBe('audio/mpeg');
    // Authoritative SSE usage: 18 * 600n + 250 * 12_000n = 3,010,800 nanos -> ceil = 3,011 micros
    expect(submitted.immediateResult?.billedCostMicros).toBe(3_011);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.openai.com/v1/audio/speech');
    expect(calls[0]!.body).toEqual({
      model: 'gpt-4o-mini-tts',
      input: 'Welcome to OpenGen unified media routing.',
      voice: 'marin',
      response_format: 'mp3',
      stream_format: 'sse',
      speed: 1.15,
      instructions: 'Speak warmly and concisely.',
    });
  });

  it('executes fal Clarity Upscaler and BRIA Background Remove with singular output.image poll handling', async () => {
    const requests: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
    const adapter = createFalAdapter({
      env: { FAL_KEY: 'fal-test' },
      fetch: async (url, init) => {
        const u = String(url);
        const method = init?.method ?? 'GET';
        requests.push({
          url: u,
          method,
          ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}),
        });
        if (method === 'POST') return jsonResponse({ request_id: 'req-img-1' });
        if (u.endsWith('/status')) return jsonResponse({ status: 'COMPLETED' });
        return jsonResponse({
          image: {
            url: 'https://v3.fal.media/files/output-result.png',
            content_type: 'image/png',
            width: 2048,
            height: 2048,
          },
        });
      },
    });

    // Clarity Upscaler
    const upscaleCtx = makeCtx('fal-undisclosed/clarity-clarity-upscaler', {
      modelId: 'clarity/clarity-upscaler',
      operation: 'image-upscale',
      routeId: 'fal-undisclosed/clarity-clarity-upscaler',
      billing: 'managed',
      input: {
        references: [{ type: 'image', asset: IMAGE_ASSET }],
        scale: 3,
        strength: 0.4,
        prompt: 'crisp architectural photo',
        negativePrompt: 'blurry',
        seed: 7,
      },
    });
    expect(adapter.isConfigured(upscaleCtx.route, upscaleCtx.deployment)).toBe(true);
    expect(adapter.preflight(upscaleCtx)).toBeNull();
    const upscalePlan = planGeneration(upscaleCtx.input, {
      executableRouteIds: [upscaleCtx.route.id],
    });
    // 40 MP admission ceiling * 3^2 = 360 MP * $0.03 = $10.80 (tightens to measured input at admission)
    expect(upscalePlan.reservationMicros).toBe(10_800_000);
    const upSub = await adapter.submit(upscaleCtx);
    expect(upSub.upstreamId).toBe('req-img-1');
    const upPoll = await adapter.poll({ ...upscaleCtx, upstreamId: 'req-img-1' });
    expect(upPoll.status).toBe('succeeded');
    expect(upPoll.outputs?.[0]?.mediaType).toBe('image/png');
    expect(requests[0]!.url).toBe('https://queue.fal.run/fal-ai/clarity-upscaler');
    expect(requests[0]!.body).toMatchObject({
      image_url: IMAGE_ASSET.url,
      upscale_factor: 3,
      creativity: 0.4,
      prompt: 'crisp architectural photo',
      negative_prompt: 'blurry',
      seed: 7,
      enable_safety_checker: true,
      sync_mode: false,
    });

    // BRIA Background Remove
    requests.length = 0;
    const bgCtx = makeCtx('fal-undisclosed/bria-remove-background', {
      modelId: 'bria/remove-background',
      operation: 'background-remove',
      routeId: 'fal-undisclosed/bria-remove-background',
      billing: 'managed',
      input: {
        references: [{ type: 'image', asset: IMAGE_ASSET }],
      },
    });
    expect(adapter.isConfigured(bgCtx.route, bgCtx.deployment)).toBe(true);
    expect(adapter.preflight(bgCtx)).toBeNull();
    const bgPlan = planGeneration(bgCtx.input, { executableRouteIds: [bgCtx.route.id] });
    expect(bgPlan.reservationMicros).toBe(18_000);
    expect(listedPriceFallbackQuote(bgCtx.route, bgCtx.input)?.amountMicros).toBe(18_000);
    const bgSub = await adapter.submit(bgCtx);
    expect(bgSub.upstreamId).toBe('req-img-1');
    const bgPoll = await adapter.poll({ ...bgCtx, upstreamId: 'req-img-1' });
    expect(bgPoll.status).toBe('succeeded');
    expect(bgPoll.outputs?.[0]?.url).toBe('https://v3.fal.media/files/output-result.png');
    expect(requests[0]!.url).toBe('https://queue.fal.run/fal-ai/bria/background/remove');
    expect(requests[0]!.body).toEqual({ image_url: IMAGE_ASSET.url, sync_mode: false });
  });

  it('isolates fal-seedance-us-account-enabled strictly to FAL_SEEDANCE_US_KEY (never FAL_KEY)', async () => {
    const ctx = makeCtx('fal-seedance-us-account-enabled/bytedance-seedance-2.0', {
      modelId: 'bytedance/seedance-2.0',
      operation: 'text-to-video',
      routeId: 'fal-seedance-us-account-enabled/bytedance-seedance-2.0',
      billing: 'managed',
      input: {
        prompt: 'A sailboat gliding across calm water at sunset',
        resolution: '720p',
        duration: 5,
      },
    });

    // Ordinary FAL_KEY must NEVER configure or execute US Seedance 2.0
    const ordinaryFal = createFalAdapter({ env: { FAL_KEY: 'regular-fal-key' } });
    expect(ordinaryFal.isConfigured(ctx.route, ctx.deployment)).toBe(false);
    await expect(ordinaryFal.submit(ctx)).rejects.toBeInstanceOf(SubmissionRejected);

    // Explicit FAL_SEEDANCE_US_KEY executes US endpoint with isolated Authorization header
    const calls: Array<{ url: string; auth: string | null }> = [];
    const usFal = createFalAdapter({
      env: { FAL_SEEDANCE_US_KEY: 'us-qualified-key' },
      fetch: async (url, init) => {
        const headers = new Headers(init?.headers);
        calls.push({ url: String(url), auth: headers.get('Authorization') });
        return jsonResponse({ request_id: 'us-req-1' });
      },
    });
    expect(usFal.isConfigured(ctx.route, ctx.deployment)).toBe(true);
    expect(usFal.preflight(ctx)).toBeNull();
    const plan = planGeneration(ctx.input, { executableRouteIds: [ctx.route.id] });
    expect(plan.selectedRouteId).toBe(ctx.route.id);
    expect(plan.reservationMicros).toBeGreaterThan(0);

    const submitted = await usFal.submit(ctx);
    expect(submitted.upstreamId).toBe('us-req-1');
    expect(calls[0]).toEqual({
      url: 'https://queue.fal.run/bytedance/seedance-2.0/us/text-to-video',
      auth: 'Key us-qualified-key',
    });

    // Restricted fal CDN delivery for US Seedance snapshots ONLY FAL_SEEDANCE_US_KEY (never FAL_KEY)
    const frozenEnv = snapshotCredentialEnvironment(ctx.deployment, {
      FAL_KEY: 'regular-fal-key',
      FAL_SEEDANCE_US_KEY: 'us-qualified-key',
    });
    expect(frozenEnv.FAL_KEY).toBeUndefined();
    expect(frozenEnv.FAL_SEEDANCE_US_KEY).toBe('us-qualified-key');
    expect(falDeliveryApiKey(ctx.deployment.id, frozenEnv)).toBe('us-qualified-key');
    expect(falDeliveryApiKey('fal-undisclosed', { FAL_KEY: 'regular-fal-key' })).toBe(
      'regular-fal-key',
    );
  });

  it('executes BFL FLUX 3 Video video-edit via /v1/flux-tools/video-edit-v1', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const adapter = createBflAdapter({
      env: { BFL_API_KEY: 'bfl-test' },
      fetch: async (url, init) => {
        calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return jsonResponse({ id: 'bfl-edit-1' });
      },
    });
    const ctx = makeCtx('bfl-undisclosed/bfl-flux-3-video', {
      modelId: 'bfl/flux-3-video',
      operation: 'video-edit',
      routeId: 'bfl-undisclosed/bfl-flux-3-video',
      billing: 'managed',
      input: {
        prompt: 'Turn the daytime street into neon rain at night',
        sourceVideo: VIDEO_ASSET,
      },
    });
    expect(adapter.preflight(ctx)).toBeNull();
    const plan = planGeneration(ctx.input, { executableRouteIds: [ctx.route.id] });
    expect(plan.selectedRouteId).toBe(ctx.route.id);
    expect(plan.reservationMicros).toBe(450_000); // 15s cap * $0.03/s
    const submitted = await adapter.submit(ctx);
    expect(submitted.upstreamId).toBe('api.bfl.ai/bfl-edit-1');
    expect(calls[0]!.url).toBe('https://api.bfl.ai/v1/flux-tools/video-edit-v1');
    expect(calls[0]!.body).toEqual({
      video: VIDEO_ASSET.url,
      prompt: 'Turn the daytime street into neon rain at night',
    });
  });

  it('keeps MiniMax H3 direct routes scoped to documented generation operations (rejecting undocumented video-edit/extend)', () => {
    const adapter = createMiniMaxAdapter({ env: { MINIMAX_API_KEY: 'mm-test' } });
    const { route } = routeAndDeployment('minimax-undisclosed/minimax-h3');
    expect(route.operations).toEqual(['text-to-video', 'image-to-video', 'reference-to-video']);
    for (const operation of ['video-edit', 'video-extend'] as const) {
      const ctx = makeCtx('minimax-undisclosed/minimax-h3', {
        modelId: 'minimax/h3',
        operation,
        routeId: 'minimax-undisclosed/minimax-h3',
        billing: 'managed',
        input: {
          prompt: 'Edit scene',
          sourceVideo: VIDEO_ASSET,
          resolution: '768p',
          duration: 6,
        },
      });
      expect(adapter.preflight(ctx)).toMatch(/not implemented/i);
    }
  });

  it('executes Runway Kling 4.0 (source-derived duration, omitted upstream) and Kling 4.0 Flash (explicit duration) video-edit via /v1/video_to_video', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const adapter = createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'rw-test' },
      fetch: async (url, init) => {
        calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return jsonResponse({ id: 'rw-kling-v2v-1' });
      },
    });

    // Standard Kling 4.0 omits duration (source-derived) and rejects explicit duration
    const stdBadCtx = makeCtx('runway-undisclosed/kling-kling-4.0', {
      modelId: 'kling/kling-4.0',
      operation: 'video-edit',
      routeId: 'runway-undisclosed/kling-kling-4.0',
      billing: 'managed',
      input: {
        prompt: 'Explicit duration rejected on standard Kling 4.0 edit',
        sourceVideo: VIDEO_ASSET,
        resolution: '720p',
        duration: 5,
      },
    });
    expect(adapter.preflight(stdBadCtx)).toMatch(/preserves source video duration/i);
    expect(
      planGeneration(stdBadCtx.input, { executableRouteIds: [stdBadCtx.route.id] }).selectedRouteId,
    ).toBeNull();

    const stdCtx = makeCtx('runway-undisclosed/kling-kling-4.0', {
      modelId: 'kling/kling-4.0',
      operation: 'video-edit',
      routeId: 'runway-undisclosed/kling-kling-4.0',
      billing: 'managed',
      input: {
        prompt: 'Apply warm film grain and golden-hour lighting',
        sourceVideo: VIDEO_ASSET,
        resolution: '720p',
        references: [
          { type: 'image', asset: IMAGE_ASSET },
          { type: 'video', asset: { url: 'https://assets.example.com/style.mp4' } },
        ],
      },
    });
    expect(adapter.preflight(stdCtx)).toBeNull();
    const stdPlan = planGeneration(stdCtx.input, {
      executableRouteIds: [stdCtx.route.id],
      inputMedia: { sourceVideoDurationSeconds: 5, referenceVideoDurationsSeconds: [4] },
    });
    expect(stdPlan.selectedRouteId).toBe(stdCtx.route.id);
    expect(stdPlan.reservationMicros).toBeGreaterThan(0);
    await adapter.submit(stdCtx);
    expect(calls[0]!.url).toBe('https://api.dev.runwayml.com/v1/video_to_video');
    expect(calls[0]!.body).toEqual({
      model: 'kling_4',
      videoUri: VIDEO_ASSET.url,
      promptText: 'Apply warm film grain and golden-hour lighting',
      ratio: 'auto_720p',
      references: [{ uri: IMAGE_ASSET.url }],
      referenceVideos: [{ uri: 'https://assets.example.com/style.mp4' }],
    });
    expect(calls[0]!.body).not.toHaveProperty('duration');

    // Kling 4.0 Flash keeps explicit numeric duration
    const flashCtx = makeCtx('runway-undisclosed/kling-kling-4.0-flash', {
      modelId: 'kling/kling-4.0-flash',
      operation: 'video-edit',
      routeId: 'runway-undisclosed/kling-kling-4.0-flash',
      billing: 'managed',
      input: {
        prompt: 'Apply warm film grain and golden-hour lighting',
        sourceVideo: VIDEO_ASSET,
        resolution: '720p',
        duration: 5,
        references: [
          { type: 'image', asset: IMAGE_ASSET },
          { type: 'video', asset: { url: 'https://assets.example.com/style.mp4' } },
        ],
      },
    });
    expect(adapter.preflight(flashCtx)).toBeNull();
    const flashPlan = planGeneration(flashCtx.input, { executableRouteIds: [flashCtx.route.id] });
    expect(flashPlan.selectedRouteId).toBe(flashCtx.route.id);
    expect(flashPlan.reservationMicros).toBeGreaterThan(0);
    await adapter.submit(flashCtx);
    expect(calls[1]!.url).toBe('https://api.dev.runwayml.com/v1/video_to_video');
    expect(calls[1]!.body).toEqual({
      model: 'kling_4_flash',
      videoUri: VIDEO_ASSET.url,
      promptText: 'Apply warm film grain and golden-hour lighting',
      duration: 5,
      ratio: 'auto_720p',
      references: [{ uri: IMAGE_ASSET.url }],
      referenceVideos: [{ uri: 'https://assets.example.com/style.mp4' }],
    });
  });
});

describe('Milestone 2 — All 16 remaining Pika routes (10 video + 6 image)', () => {
  it('configures every active Pika route with zero unimplemented routes left on pika-undisclosed', () => {
    const pikaRoutes = catalog.routes.filter(
      (r) => r.deploymentId === 'pika-undisclosed' && r.status !== 'retired',
    );
    expect(pikaRoutes.filter((r) => r.adapter === null)).toHaveLength(0);
    const adapter = createPikaAdapter({ env: { PIKA_API_KEY: 'pika-test' } });
    const deployment = catalog.deployments.find((d) => d.id === 'pika-undisclosed')!;
    for (const route of pikaRoutes) {
      expect(adapter.isConfigured(route, deployment), `expected configured: ${route.id}`).toBe(
        true,
      );
    }
  });

  it('executes all 6 new Pika image models with multi-image poll and authoritative billing settlement', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const adapter = createPikaAdapter({
      env: { PIKA_API_KEY: 'pika-test' },
      fetch: async (url, init) => {
        const u = String(url);
        if (init?.method === 'POST') {
          calls.push({ url: u, body: JSON.parse(String(init.body)) });
          return jsonResponse({ id: `pika-img-${calls.length}` });
        }
        return jsonResponse({
          status: 'completed',
          output: {
            images: [
              { url: 'https://cdn.pika.art/out-1.webp', content_type: 'image/webp' },
              { url: 'https://cdn.pika.art/out-2.webp', content_type: 'image/webp' },
            ],
          },
          billing: { state: 'settled', charge_micro_usd: 42_000 },
        });
      },
    });

    // Multi-image GPT Image 2.5 Sunburst edit (count: 2, mask, webp)
    const gptCtx = makeCtx('pika-undisclosed/openai-gpt-image-2.5-sunburst', {
      modelId: 'openai/gpt-image-2.5-sunburst',
      operation: 'image-edit',
      routeId: 'pika-undisclosed/openai-gpt-image-2.5-sunburst',
      billing: 'managed',
      input: {
        prompt: 'Replace the background with snow-capped mountains',
        resolution: '2K',
        aspectRatio: '16:9',
        quality: 'high',
        outputFormat: 'webp',
        count: 2,
        references: [{ type: 'image', asset: IMAGE_ASSET }],
        mask: IMAGE_ASSET,
      },
    });
    expect(adapter.preflight(gptCtx)).toBeNull();
    const gptPlan = planGeneration(gptCtx.input, { executableRouteIds: [gptCtx.route.id] });
    expect(gptPlan.selectedRouteId).toBe(gptCtx.route.id);
    const gptSub = await adapter.submit(gptCtx);
    expect(calls[0]!.url).toBe(
      'https://api.dev.pika.art/v1/media/openai/gpt-image-2.5-sunburst/image-to-image',
    );
    expect(calls[0]!.body).toMatchObject({
      num_images: 2,
      resolution: '2K',
      aspect_ratio: '16:9',
      quality: 'high',
      output_format: 'webp',
      image_urls: [IMAGE_ASSET.url],
      mask_image_url: IMAGE_ASSET.url,
    });
    const gptPoll = await adapter.poll({ ...gptCtx, upstreamId: gptSub.upstreamId! });
    expect(gptPoll.status).toBe('succeeded');
    expect(gptPoll.billedCostMicros).toBe(42_000);
    expect(gptPoll.outputs).toHaveLength(2);
    expect(gptPoll.outputs?.[0]?.mediaType).toBe('image/webp');

    // Verify the remaining 5 Pika image models submit to exact upstream endpoints
    const otherImages: Array<{
      routeId: string;
      modelId: string;
      expectedPath: string;
      extra?: Record<string, unknown>;
    }> = [
      {
        routeId: 'pika-undisclosed/openai-gpt-image-2.5-flare',
        modelId: 'openai/gpt-image-2.5-flare',
        expectedPath: 'openai/gpt-image-2.5-flare/text-to-image',
      },
      {
        routeId: 'pika-undisclosed/openai-gpt-image-2',
        modelId: 'openai/gpt-image-2',
        expectedPath: 'openai/gpt-image-2/text-to-image',
      },
      {
        routeId: 'pika-undisclosed/google-nano-banana-2.1',
        modelId: 'google/nano-banana-2.1',
        expectedPath: 'google/gemini-nano-banana-2.1/text-to-image',
        extra: { thinkingLevel: 'high', outputFormat: 'webp' },
      },
      {
        routeId: 'pika-undisclosed/xai-grok-imagine-image-2.0',
        modelId: 'xai/grok-imagine-image-2.0',
        expectedPath: 'x-ai/grok-imagine-image-2.0/text-to-image',
        extra: { quality: 'medium' },
      },
      {
        routeId: 'pika-undisclosed/bytedance-seedream-5.0-pro',
        modelId: 'bytedance/seedream-5.0-pro',
        expectedPath: 'bytedance/seedream-5.0-pro/text-to-image',
        extra: { resolution: '1.5K', aspectRatio: '16:9' },
      },
    ];
    for (const item of otherImages) {
      const ctx = makeCtx(item.routeId, {
        modelId: item.modelId,
        operation: 'text-to-image',
        routeId: item.routeId,
        billing: 'managed',
        input: {
          prompt: 'Editorial portrait in soft window light',
          resolution: '1K',
          ...item.extra,
        },
      });
      expect(adapter.preflight(ctx), `preflight failed for ${item.routeId}`).toBeNull();
      const plan = planGeneration(ctx.input, { executableRouteIds: [ctx.route.id] });
      expect(plan.selectedRouteId).toBe(ctx.route.id);
      await adapter.submit(ctx);
      expect(calls.at(-1)!.url).toBe(`https://api.dev.pika.art/v1/media/${item.expectedPath}`);
    }
    // Seedream 5.0 Pro sends size: "1.5K" and aspect_ratio: "16:9"
    expect(calls.at(-1)!.body).toMatchObject({ size: '1.5K', aspect_ratio: '16:9' });
  });

  it('executes all 10 new Pika video models with exact upstream schemas (Seedance 2.0, Kling omni, Wan omni, MiniMax H3, Gemini Omni 1.1, Grok)', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const adapter = createPikaAdapter({
      env: { PIKA_API_KEY: 'pika-test' },
      fetch: async (url, init) => {
        calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return jsonResponse({ id: `pika-vid-${calls.length}` });
      },
    });

    const cases: Array<{
      routeId: string;
      req: GenerateInput;
      expectedPath: string;
      bodyMatch: Record<string, unknown>;
    }> = [
      {
        routeId: 'pika-undisclosed/bytedance-seedance-2.0',
        req: {
          modelId: 'bytedance/seedance-2.0',
          operation: 'reference-to-video',
          routeId: 'pika-undisclosed/bytedance-seedance-2.0',
          billing: 'managed',
          input: {
            prompt: 'Slow pan around the lighthouse',
            resolution: '4K',
            duration: 5,
            references: [{ type: 'image', asset: IMAGE_ASSET }],
          },
        },
        expectedPath: 'bytedance/seedance-2.0/reference-to-video',
        bodyMatch: { resolution: '4k', image_urls: [IMAGE_ASSET.url], generate_audio: true },
      },
      {
        routeId: 'pika-undisclosed/bytedance-seedance-2.0-fast',
        req: {
          modelId: 'bytedance/seedance-2.0-fast',
          operation: 'text-to-video',
          routeId: 'pika-undisclosed/bytedance-seedance-2.0-fast',
          billing: 'managed',
          input: { prompt: 'Ocean waves at dawn', resolution: '720p', duration: 6 },
        },
        expectedPath: 'bytedance/seedance-2.0-fast/text-to-video',
        bodyMatch: { resolution: '720p', duration: 6 },
      },
      {
        routeId: 'pika-undisclosed/bytedance-seedance-2.0-mini',
        req: {
          modelId: 'bytedance/seedance-2.0-mini',
          operation: 'image-to-video',
          routeId: 'pika-undisclosed/bytedance-seedance-2.0-mini',
          billing: 'managed',
          input: {
            prompt: 'Animate gently',
            resolution: '480p',
            duration: 5,
            firstFrame: IMAGE_ASSET,
          },
        },
        expectedPath: 'bytedance/seedance-2.0-mini/image-to-video',
        bodyMatch: { resolution: '480p', image_url: IMAGE_ASSET.url },
      },
      {
        routeId: 'pika-undisclosed/kling-kling-4.0',
        req: {
          modelId: 'kling/kling-4.0',
          operation: 'reference-to-video',
          routeId: 'pika-undisclosed/kling-kling-4.0',
          billing: 'managed',
          input: {
            prompt: 'Keep subject consistent across hallway',
            resolution: '1080p',
            duration: 5,
            references: [
              { type: 'image', asset: IMAGE_ASSET },
              { type: 'video', asset: VIDEO_ASSET },
            ],
          },
        },
        expectedPath: 'kling/kling-4.0/omni-video',
        bodyMatch: {
          resolution: '1080p',
          duration: 5,
          contents: [
            { type: 'prompt', text: 'Keep subject consistent across hallway' },
            { type: 'refer_image', url: IMAGE_ASSET.url },
            { type: 'feature_video', url: VIDEO_ASSET.url },
          ],
        },
      },
      {
        routeId: 'pika-undisclosed/alibaba-wan-3.0',
        req: {
          modelId: 'alibaba/wan-3.0',
          operation: 'reference-to-video',
          routeId: 'pika-undisclosed/alibaba-wan-3.0',
          billing: 'managed',
          input: {
            prompt: 'Follow the storyboard PDF',
            resolution: '720p',
            duration: 5,
            references: [
              { type: 'image', asset: IMAGE_ASSET },
              { type: 'document', asset: { url: 'https://assets.example.com/brief.pdf' } },
            ],
          },
        },
        expectedPath: 'alibaba/wan3.0-video/omni-video',
        bodyMatch: {
          resolution: '720p',
          reference_image_urls: [IMAGE_ASSET.url],
          file_url: 'https://assets.example.com/brief.pdf',
        },
      },
      {
        routeId: 'pika-undisclosed/alibaba-wan-3.0-prime',
        req: {
          modelId: 'alibaba/wan-3.0-prime',
          operation: 'image-to-video',
          routeId: 'pika-undisclosed/alibaba-wan-3.0-prime',
          billing: 'managed',
          input: {
            prompt: 'Subtle camera push',
            resolution: '1080p',
            duration: 6,
            firstFrame: IMAGE_ASSET,
          },
        },
        expectedPath: 'alibaba/wan3.0-video-prime/image-to-video',
        bodyMatch: { resolution: '1080p', first_frame_url: IMAGE_ASSET.url },
      },
      {
        routeId: 'pika-undisclosed/minimax-h3',
        req: {
          modelId: 'minimax/h3',
          operation: 'reference-to-video',
          routeId: 'pika-undisclosed/minimax-h3',
          billing: 'managed',
          input: {
            prompt: 'Character walks down rainy boulevard',
            resolution: '768p',
            duration: 6,
            references: [{ type: 'image', asset: IMAGE_ASSET }],
          },
        },
        expectedPath: 'minimax/h3/reference-to-video',
        bodyMatch: { resolution: '768P', image_urls: [IMAGE_ASSET.url], duration: 6 },
      },
      {
        routeId: 'pika-undisclosed/google-gemini-omni-1.1-flash',
        req: {
          modelId: 'google/gemini-omni-1.1-flash',
          operation: 'video-edit',
          routeId: 'pika-undisclosed/google-gemini-omni-1.1-flash',
          billing: 'managed',
          input: { prompt: 'Convert lighting to dramatic twilight', sourceVideo: VIDEO_ASSET },
        },
        expectedPath: 'google/gemini-omni-1.1-flash/video-to-video',
        bodyMatch: { prompt: 'Convert lighting to dramatic twilight', video_url: VIDEO_ASSET.url },
      },
      {
        routeId: 'pika-undisclosed/xai-grok-imagine-video-1.5',
        req: {
          modelId: 'xai/grok-imagine-video-1.5',
          operation: 'image-to-video',
          routeId: 'pika-undisclosed/xai-grok-imagine-video-1.5',
          billing: 'managed',
          input: {
            prompt: 'Bring the scene to life',
            resolution: '720p',
            duration: 6,
            firstFrame: IMAGE_ASSET,
          },
        },
        expectedPath: 'x-ai/grok-imagine-video-1.5/image-to-video',
        bodyMatch: { image_url: IMAGE_ASSET.url, resolution: '720p', duration: 6 },
      },
      {
        routeId: 'pika-undisclosed/xai-grok-imagine-video',
        req: {
          modelId: 'xai/grok-imagine-video',
          operation: 'video-edit',
          routeId: 'pika-undisclosed/xai-grok-imagine-video',
          billing: 'managed',
          input: { prompt: 'Add autumn leaves drifting in the breeze', sourceVideo: VIDEO_ASSET },
        },
        expectedPath: 'x-ai/grok-imagine-video/video-to-video',
        bodyMatch: {
          prompt: 'Add autumn leaves drifting in the breeze',
          video_url: VIDEO_ASSET.url,
        },
      },
    ];

    for (const c of cases) {
      const ctx = makeCtx(c.routeId, c.req);
      expect(adapter.preflight(ctx), `preflight failed for ${c.routeId}`).toBeNull();
      const plan = planGeneration(ctx.input, { executableRouteIds: [ctx.route.id] });
      expect(plan.selectedRouteId, `plan failed for ${c.routeId}`).toBe(ctx.route.id);
      expect(plan.reservationMicros).toBeGreaterThan(0);
      await adapter.submit(ctx);
      expect(calls.at(-1)!.url).toBe(`https://api.dev.pika.art/v1/media/${c.expectedPath}`);
      expect(calls.at(-1)!.body).toMatchObject(c.bodyMatch);
    }
  });
});

describe('Milestone 3 — All 17 remaining Runway routes (11 video + 6 image)', () => {
  it('configures every active Runway route with zero unimplemented routes left on runway-undisclosed', () => {
    const rwRoutes = catalog.routes.filter(
      (r) => r.deploymentId === 'runway-undisclosed' && r.status !== 'retired',
    );
    expect(rwRoutes.filter((r) => r.adapter === null)).toHaveLength(0);
    const adapter = createRunwayAdapter({ env: { RUNWAYML_API_SECRET: 'rw-test' } });
    const deployment = catalog.deployments.find((d) => d.id === 'runway-undisclosed')!;
    for (const route of rwRoutes) {
      expect(adapter.isConfigured(route, deployment), `expected configured: ${route.id}`).toBe(
        true,
      );
    }
  });

  it('executes all 6 Runway image models via /v1/text_to_image with multi-image poll and exact credit quotes', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const adapter = createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'rw-test' },
      fetch: async (url, init) => {
        if (init?.method === 'POST') {
          calls.push({ url: String(url), body: JSON.parse(String(init.body)) });
          return jsonResponse({ id: `rw-img-${calls.length}` });
        }
        return jsonResponse({
          status: 'SUCCEEDED',
          output: [
            'https://dnznrvs05pmza.cloudfront.net/img-1.png',
            'https://dnznrvs05pmza.cloudfront.net/img-2.png',
          ],
        });
      },
    });

    // Multi-output GPT Image 2.5 Sunburst edit (2K high 16:9 + 2 refs × 2 outputs = (6 + 2) * 2 = 16 credits = $0.16)
    const gptCtx = makeCtx('runway-undisclosed/openai-gpt-image-2.5-sunburst', {
      modelId: 'openai/gpt-image-2.5-sunburst',
      operation: 'image-edit',
      routeId: 'runway-undisclosed/openai-gpt-image-2.5-sunburst',
      billing: 'managed',
      input: {
        prompt: 'Add sunset reflections across the glass facade',
        resolution: '2K',
        aspectRatio: '16:9',
        quality: 'high',
        count: 2,
        references: [
          { type: 'image', asset: IMAGE_ASSET },
          { type: 'image', asset: { url: 'https://assets.example.com/ref2.png' } },
        ],
      },
    });
    expect(adapter.preflight(gptCtx)).toBeNull();
    const gptPlan = planGeneration(gptCtx.input, { executableRouteIds: [gptCtx.route.id] });
    expect(gptPlan.reservationMicros).toBe(160_000);
    expect(listedPriceFallbackQuote(gptCtx.route, gptCtx.input)?.amountMicros).toBe(160_000);
    const gptSub = await adapter.submit(gptCtx);
    expect(calls[0]!.url).toBe('https://api.dev.runwayml.com/v1/text_to_image');
    expect(calls[0]!.body).toMatchObject({
      model: 'gpt_image_2_5_sunburst',
      ratio: '2560:1440',
      quality: 'high',
      outputCount: 2,
      referenceImages: [{ uri: IMAGE_ASSET.url }, { uri: 'https://assets.example.com/ref2.png' }],
    });
    const gptPoll = await adapter.poll({ ...gptCtx, upstreamId: gptSub.upstreamId! });
    expect(gptPoll.status).toBe('succeeded');
    expect(gptPoll.outputs).toHaveLength(2);
    expect(gptPoll.outputs?.[0]?.mediaType).toBe('image/png');

    // Remaining 5 Runway image models
    const cases: Array<{
      routeId: string;
      req: GenerateInput;
      expectedMicros: number;
      bodyMatch: Record<string, unknown>;
    }> = [
      {
        routeId: 'runway-undisclosed/openai-gpt-image-2.5-flare',
        req: {
          modelId: 'openai/gpt-image-2.5-flare',
          operation: 'text-to-image',
          routeId: 'runway-undisclosed/openai-gpt-image-2.5-flare',
          billing: 'managed',
          input: {
            prompt: 'Studio ceramic vase',
            resolution: '1K',
            aspectRatio: '1:1',
            quality: 'medium',
          },
        },
        expectedMicros: 30_000, // 3 credits
        bodyMatch: { model: 'gpt_image_2_5_flare', ratio: '1920:1920', quality: 'medium' },
      },
      {
        routeId: 'runway-undisclosed/openai-gpt-image-2',
        req: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          routeId: 'runway-undisclosed/openai-gpt-image-2',
          billing: 'managed',
          input: {
            prompt: 'Minimal poster',
            resolution: '4K',
            aspectRatio: '16:9',
            quality: 'high',
          },
        },
        expectedMicros: 410_000, // 41 credits
        bodyMatch: { model: 'gpt_image_2', ratio: '3840:2160', quality: 'high' },
      },
      {
        routeId: 'runway-undisclosed/google-nano-banana-2.1',
        req: {
          modelId: 'google/nano-banana-2.1',
          operation: 'text-to-image',
          routeId: 'runway-undisclosed/google-nano-banana-2.1',
          billing: 'managed',
          input: {
            prompt: 'Botanical watercolor',
            resolution: '2K',
            aspectRatio: '16:9',
            thinkingLevel: 'high',
          },
        },
        expectedMicros: 60_000, // 6 credits
        bodyMatch: { model: 'nano_banana_2.1', ratio: '2752:1536', thinkingLevel: 'high' },
      },
      {
        routeId: 'runway-undisclosed/xai-grok-imagine-image-2.0',
        req: {
          modelId: 'xai/grok-imagine-image-2.0',
          operation: 'image-edit',
          routeId: 'runway-undisclosed/xai-grok-imagine-image-2.0',
          billing: 'managed',
          input: {
            prompt: 'Convert to silver gelatin photograph',
            resolution: '1K',
            aspectRatio: '1:1',
            quality: 'medium',
            references: [{ type: 'image', asset: IMAGE_ASSET }],
          },
        },
        expectedMicros: 70_000, // 6 + 1 ref credit
        bodyMatch: {
          model: 'grok_imagine_image_2',
          ratio: '1024:1024',
          quality: 'medium',
          edit: true,
        },
      },
      {
        routeId: 'runway-undisclosed/bytedance-seedream-5.0-pro',
        req: {
          modelId: 'bytedance/seedream-5.0-pro',
          operation: 'text-to-image',
          routeId: 'runway-undisclosed/bytedance-seedream-5.0-pro',
          billing: 'managed',
          input: {
            prompt: 'Alpine cabin at dusk',
            resolution: '2K',
            aspectRatio: '16:9',
            outputFormat: 'jpeg',
          },
        },
        expectedMicros: 90_000, // 9 credits
        bodyMatch: { model: 'seedream5_pro', ratio: '2720:1530', outputFormat: 'jpeg' },
      },
    ];
    for (const c of cases) {
      const ctx = makeCtx(c.routeId, c.req);
      expect(adapter.preflight(ctx), `preflight failed for ${c.routeId}`).toBeNull();
      const plan = planGeneration(ctx.input, { executableRouteIds: [ctx.route.id] });
      expect(plan.reservationMicros).toBe(c.expectedMicros);
      await adapter.submit(ctx);
      expect(calls.at(-1)!.url).toBe('https://api.dev.runwayml.com/v1/text_to_image');
      expect(calls.at(-1)!.body).toMatchObject(c.bodyMatch);
    }
  });

  it('executes all 11 new Runway video models across text_to_video, image_to_video, and video_to_video', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const adapter = createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'rw-test' },
      fetch: async (url, init) => {
        calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return jsonResponse({ id: `rw-vid-${calls.length}` });
      },
    });

    const cases: Array<{
      routeId: string;
      req: GenerateInput;
      endpoint: string;
      bodyMatch: Record<string, unknown>;
    }> = [
      {
        routeId: 'runway-undisclosed/bytedance-seedance-2.0',
        req: {
          modelId: 'bytedance/seedance-2.0',
          operation: 'reference-to-video',
          routeId: 'runway-undisclosed/bytedance-seedance-2.0',
          billing: 'managed',
          input: {
            prompt: 'Tracking shot along harbor pier',
            resolution: '1080p',
            duration: 5,
            aspectRatio: '16:9',
            references: [{ type: 'image', asset: IMAGE_ASSET }],
          },
        },
        endpoint: 'text_to_video',
        bodyMatch: {
          model: 'seedance2',
          ratio: '1920:1080',
          duration: 5,
          references: [{ uri: IMAGE_ASSET.url }],
        },
      },
      {
        routeId: 'runway-undisclosed/bytedance-seedance-2.0-fast',
        req: {
          modelId: 'bytedance/seedance-2.0-fast',
          operation: 'text-to-video',
          routeId: 'runway-undisclosed/bytedance-seedance-2.0-fast',
          billing: 'managed',
          input: { prompt: 'Desert canyon flyover', resolution: '720p', duration: 5 },
        },
        endpoint: 'text_to_video',
        bodyMatch: { model: 'seedance2_fast', ratio: '1280:720', duration: 5 },
      },
      {
        routeId: 'runway-undisclosed/bytedance-seedance-2.0-mini',
        req: {
          modelId: 'bytedance/seedance-2.0-mini',
          operation: 'image-to-video',
          routeId: 'runway-undisclosed/bytedance-seedance-2.0-mini',
          billing: 'managed',
          input: {
            prompt: 'Soft breeze through grass',
            resolution: '480p',
            duration: 4,
            aspectRatio: '9:16',
            firstFrame: IMAGE_ASSET,
          },
        },
        endpoint: 'image_to_video',
        bodyMatch: {
          model: 'seedance2_mini',
          promptImage: IMAGE_ASSET.url,
          ratio: '496:864',
          duration: 4,
        },
      },
      {
        routeId: 'runway-undisclosed/alibaba-wan-3.0',
        req: {
          modelId: 'alibaba/wan-3.0',
          operation: 'text-to-video',
          routeId: 'runway-undisclosed/alibaba-wan-3.0',
          billing: 'managed',
          input: {
            prompt: 'Lantern festival street scene',
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
          },
        },
        endpoint: 'text_to_video',
        bodyMatch: { model: 'wan3', ratio: '1280:720', duration: 5 },
      },
      {
        routeId: 'runway-undisclosed/alibaba-wan-3.0-prime',
        req: {
          modelId: 'alibaba/wan-3.0-prime',
          operation: 'image-to-video',
          routeId: 'runway-undisclosed/alibaba-wan-3.0-prime',
          billing: 'managed',
          input: {
            prompt: 'Camera glides forward',
            resolution: '1080p',
            duration: 6,
            firstFrame: IMAGE_ASSET,
          },
        },
        endpoint: 'image_to_video',
        bodyMatch: {
          model: 'wan3_prime',
          promptImage: IMAGE_ASSET.url,
          ratio: 'auto_1080p',
          duration: 6,
        },
      },
      {
        routeId: 'runway-undisclosed/minimax-h3',
        req: {
          modelId: 'minimax/h3',
          operation: 'reference-to-video',
          routeId: 'runway-undisclosed/minimax-h3',
          billing: 'managed',
          input: {
            prompt: 'Character steps into neon arcade',
            resolution: '768p',
            duration: 6,
            references: [{ type: 'image', asset: IMAGE_ASSET }],
          },
        },
        endpoint: 'text_to_video',
        bodyMatch: {
          model: 'hailuo3',
          resolution: '768p',
          duration: 6,
          references: [{ uri: IMAGE_ASSET.url }],
        },
      },
      {
        routeId: 'runway-undisclosed/minimax-h3-max',
        req: {
          modelId: 'minimax/h3-max',
          operation: 'text-to-video',
          routeId: 'runway-undisclosed/minimax-h3-max',
          billing: 'managed',
          input: {
            prompt: 'Mountain fog drifting',
            resolution: '768p',
            duration: 5,
            promptExpansion: 'balanced',
          },
        },
        endpoint: 'text_to_video',
        bodyMatch: {
          model: 'h3_max',
          resolution: '768p',
          duration: 5,
          promptExpansionMode: 'balanced',
        },
      },
      {
        routeId: 'runway-undisclosed/google-gemini-omni-1.2-flash',
        req: {
          modelId: 'google/gemini-omni-1.2-flash',
          operation: 'video-edit',
          routeId: 'runway-undisclosed/google-gemini-omni-1.2-flash',
          billing: 'managed',
          input: {
            prompt: 'Recolor sky to emerald aurora',
            resolution: '1080p',
            sourceVideo: VIDEO_ASSET,
          },
        },
        endpoint: 'video_to_video',
        bodyMatch: {
          model: 'gemini_omni_flash_1.2',
          videoUri: VIDEO_ASSET.url,
          mode: 'edit',
          resolution: '1080p',
          duration: 'auto',
        },
      },
      {
        routeId: 'runway-undisclosed/google-gemini-omni-1.1-flash',
        req: {
          modelId: 'google/gemini-omni-1.1-flash',
          operation: 'video-extend',
          routeId: 'runway-undisclosed/google-gemini-omni-1.1-flash',
          billing: 'managed',
          input: {
            prompt: 'Extend the coastal flyover',
            duration: 5,
            sourceVideo: VIDEO_ASSET,
          },
        },
        endpoint: 'video_to_video',
        bodyMatch: {
          model: 'gemini_omni_flash_1.1',
          videoUri: VIDEO_ASSET.url,
          mode: 'extend',
          duration: 5,
        },
      },
      {
        routeId: 'runway-undisclosed/xai-grok-imagine-video-1.5',
        req: {
          modelId: 'xai/grok-imagine-video-1.5',
          operation: 'reference-to-video',
          routeId: 'runway-undisclosed/xai-grok-imagine-video-1.5',
          billing: 'managed',
          input: {
            prompt: 'Cinematic car chase through tunnel',
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
            references: [{ type: 'image', asset: IMAGE_ASSET }],
          },
        },
        endpoint: 'text_to_video',
        bodyMatch: { model: 'grok_imagine_1_5', resolution: '720p', duration: 5, ratio: '16:9' },
      },
      {
        routeId: 'runway-undisclosed/xai-grok-imagine-video-1.5-lite',
        req: {
          modelId: 'xai/grok-imagine-video-1.5-lite',
          operation: 'image-to-video',
          routeId: 'runway-undisclosed/xai-grok-imagine-video-1.5-lite',
          billing: 'managed',
          input: {
            prompt: 'Gentle camera tilt up',
            resolution: '720p',
            duration: 5,
            firstFrame: IMAGE_ASSET,
          },
        },
        endpoint: 'image_to_video',
        bodyMatch: {
          model: 'grok_imagine_1_5_lite',
          promptImage: IMAGE_ASSET.url,
          ratio: 'auto_720p',
          duration: 5,
        },
      },
    ];

    for (const c of cases) {
      const ctx = makeCtx(c.routeId, c.req);
      expect(adapter.preflight(ctx), `preflight failed for ${c.routeId}`).toBeNull();
      const plan = planGeneration(ctx.input, { executableRouteIds: [ctx.route.id] });
      expect(plan.selectedRouteId, `plan failed for ${c.routeId}`).toBe(ctx.route.id);
      expect(plan.reservationMicros).toBeGreaterThan(0);
      await adapter.submit(ctx);
      expect(calls.at(-1)!.url).toBe(`https://api.dev.runwayml.com/v1/${c.endpoint}`);
      expect(calls.at(-1)!.body).toMatchObject(c.bodyMatch);
    }
    // Gemini Omni 1.1 Flash v2v omits ratio on source framing so Runway preserves source video proportions
    const omni11ExtendCall = calls.find(
      (c) => c.body.model === 'gemini_omni_flash_1.1' && c.body.mode === 'extend',
    )!;
    expect(omni11ExtendCall.body).not.toHaveProperty('ratio');
    // Runway Seedance 2.0 image-to-video keeps the shape of the frame, and its ratio sets only the resolution
    const seedance2Ctx = makeCtx('runway-undisclosed/bytedance-seedance-2.0-mini', {
      modelId: 'bytedance/seedance-2.0-mini',
      operation: 'image-to-video',
      routeId: 'runway-undisclosed/bytedance-seedance-2.0-mini',
      billing: 'managed',
      input: {
        prompt: 'Portrait subject blinks',
        resolution: '480p',
        duration: 4,
        firstFrame: IMAGE_ASSET,
      },
    });
    expect(adapter.preflight(seedance2Ctx)).toBeNull();
    expect(
      planGeneration(seedance2Ctx.input, { executableRouteIds: [seedance2Ctx.route.id] })
        .selectedRouteId,
    ).toBe(seedance2Ctx.route.id);
    await adapter.submit(seedance2Ctx);
    expect(calls.at(-1)!.body).toMatchObject({ ratio: '864:496' });
  });
});

describe('Milestone 4 — All 19 remaining Replicate routes and zero-gap catalog invariant', () => {
  it('leaves zero unimplemented active routes across the entire catalog and configures every Replicate route', () => {
    const unimplemented = catalog.routes.filter(
      (r) => r.adapter === null && r.status !== 'retired',
    );
    expect(unimplemented).toHaveLength(0);

    const repRoutes = catalog.routes.filter(
      (r) => r.deploymentId === 'replicate-undisclosed' && r.status !== 'retired',
    );
    const storeOutput: StoreProviderOutput = async ({ jobId, mediaType, bytes }) => ({
      url: `https://outputs.opengen.test/${jobId}`,
      mediaType,
      fidelity: 'unverified',
      byteLength: bytes.byteLength,
    });
    const adapter = createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'rep-test' },
      storeOutput,
    });
    const deployment = catalog.deployments.find((d) => d.id === 'replicate-undisclosed')!;
    for (const route of repRoutes) {
      expect(adapter.isConfigured(route, deployment), `expected configured: ${route.id}`).toBe(
        true,
      );
    }
  });

  it('executes all 7 new Replicate image/utility models including multi-output GPT Image arrays and BRIA background removal', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const storeOutput: StoreProviderOutput = async ({ jobId, mediaType, bytes }) => ({
      url: `https://outputs.opengen.test/${jobId}`,
      mediaType,
      fidelity: 'unverified',
      byteLength: bytes.byteLength,
    });
    const adapter = createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'rep-test' },
      storeOutput,
      readAsset: async (url) => ({
        bytes: Buffer.from('synthetic-image'),
        mediaType: url.endsWith('.jpg')
          ? 'image/jpeg'
          : url.endsWith('.webp')
            ? 'image/webp'
            : 'image/png',
        byteLength: 15,
      }),
      fetch: async (url, init) => {
        if (init?.method === 'POST') {
          calls.push({ url: String(url), body: JSON.parse(String(init.body)) });
          return jsonResponse({ id: `rep-img-${calls.length}` });
        }
        return jsonResponse({
          status: 'succeeded',
          output: [
            'https://replicate.delivery/pbxt/img-1.webp',
            'https://replicate.delivery/pbxt/img-2.webp',
          ],
        });
      },
    });

    // Multi-output GPT Image 2.5 Sunburst (output: array of 2 WebP URLs, no openai_api_key sent)
    const gptCtx = makeCtx('replicate-undisclosed/openai-gpt-image-2.5-sunburst', {
      modelId: 'openai/gpt-image-2.5-sunburst',
      operation: 'image-edit',
      routeId: 'replicate-undisclosed/openai-gpt-image-2.5-sunburst',
      billing: 'managed',
      input: {
        prompt: 'Turn into a vintage lithograph poster',
        resolution: '2K',
        aspectRatio: '16:9',
        quality: 'high',
        outputFormat: 'webp',
        count: 2,
        references: [{ type: 'image', asset: IMAGE_ASSET }],
      },
    });
    expect(adapter.preflight(gptCtx)).toBeNull();
    const gptPlan = planGeneration(gptCtx.input, { executableRouteIds: [gptCtx.route.id] });
    expect(gptPlan.reservationMicros).toBe(256_000); // 128k * 2
    const gptSub = await adapter.submit(gptCtx);
    expect(calls[0]!.url).toBe(
      'https://api.replicate.com/v1/models/openai/gpt-image-2.5-sunburst/predictions',
    );
    expect(calls[0]!.body.input).toMatchObject({
      quality: 'high',
      aspect_ratio: '2048x1152',
      output_format: 'webp',
      number_of_images: 2,
      input_images: [IMAGE_ASSET.url],
    });
    expect((calls[0]!.body.input as Record<string, unknown>).openai_api_key).toBeUndefined();
    const gptPoll = await adapter.poll({ ...gptCtx, upstreamId: gptSub.upstreamId! });
    expect(gptPoll.status).toBe('succeeded');
    expect(gptPoll.outputs).toHaveLength(2);
    expect(gptPoll.outputs?.[0]?.mediaType).toBe('image/webp');

    // Remaining 6 Replicate image & utility models
    const cases: Array<{
      routeId: string;
      req: GenerateInput;
      expectedModel: string;
      inputMatch: Record<string, unknown>;
    }> = [
      {
        routeId: 'replicate-undisclosed/openai-gpt-image-2.5-flare',
        req: {
          modelId: 'openai/gpt-image-2.5-flare',
          operation: 'text-to-image',
          routeId: 'replicate-undisclosed/openai-gpt-image-2.5-flare',
          billing: 'managed',
          input: { prompt: 'Minimal clock', resolution: '1K', aspectRatio: '1:1', quality: 'low' },
        },
        expectedModel: 'openai/gpt-image-2.5-flare',
        inputMatch: { quality: 'low', aspect_ratio: '1024x1024' },
      },
      {
        routeId: 'replicate-undisclosed/openai-gpt-image-2',
        req: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          routeId: 'replicate-undisclosed/openai-gpt-image-2',
          billing: 'managed',
          input: {
            prompt: 'Ceramic teacup',
            resolution: '4K',
            aspectRatio: '16:9',
            quality: 'medium',
          },
        },
        expectedModel: 'openai/gpt-image-2',
        inputMatch: { quality: 'medium', aspect_ratio: '3840x2160' },
      },
      {
        routeId: 'replicate-undisclosed/google-nano-banana-2.1',
        req: {
          modelId: 'google/nano-banana-2.1',
          operation: 'text-to-image',
          routeId: 'replicate-undisclosed/google-nano-banana-2.1',
          billing: 'managed',
          input: {
            prompt: 'Isometric treehouse',
            resolution: '2K',
            aspectRatio: '16:9',
            outputFormat: 'jpeg',
          },
        },
        expectedModel: 'google/nano-banana-2.1',
        inputMatch: { resolution: '2K', aspect_ratio: '16:9', output_format: 'jpg' },
      },
      {
        routeId: 'replicate-undisclosed/xai-grok-imagine-image-2.0',
        req: {
          modelId: 'xai/grok-imagine-image-2.0',
          operation: 'image-edit',
          routeId: 'replicate-undisclosed/xai-grok-imagine-image-2.0',
          billing: 'managed',
          input: {
            prompt: 'Paint in oil impasto',
            resolution: '2K',
            quality: 'low',
            references: [{ type: 'image', asset: IMAGE_ASSET }],
          },
        },
        expectedModel: 'xai/grok-imagine-image-2',
        inputMatch: { resolution: '2k', quality: 'low', image: IMAGE_ASSET.url },
      },
      {
        routeId: 'replicate-undisclosed/alibaba-qwen-image-3.0-pro',
        req: {
          modelId: 'alibaba/qwen-image-3.0-pro',
          operation: 'image-edit',
          routeId: 'replicate-undisclosed/alibaba-qwen-image-3.0-pro',
          billing: 'managed',
          input: {
            prompt: 'Add calligraphy border',
            resolution: '1K',
            references: [{ type: 'image', asset: IMAGE_ASSET }],
          },
        },
        expectedModel: 'alibaba/qwen-image-3-pro',
        inputMatch: { image: IMAGE_ASSET.url, match_input_image: true },
      },
      {
        routeId: 'replicate-undisclosed/bria-remove-background',
        req: {
          modelId: 'bria/remove-background',
          operation: 'background-remove',
          routeId: 'replicate-undisclosed/bria-remove-background',
          billing: 'managed',
          input: { references: [{ type: 'image', asset: IMAGE_ASSET }] },
        },
        expectedModel: 'bria/remove-background',
        inputMatch: { image_url: IMAGE_ASSET.url, preserve_alpha: true },
      },
    ];
    for (const c of cases) {
      const ctx = makeCtx(c.routeId, c.req);
      expect(adapter.preflight(ctx), `preflight failed for ${c.routeId}`).toBeNull();
      const plan = planGeneration(ctx.input, { executableRouteIds: [ctx.route.id] });
      expect(plan.selectedRouteId, `plan failed for ${c.routeId}`).toBe(ctx.route.id);
      await adapter.submit(ctx);
      expect(calls.at(-1)!.url).toBe(
        `https://api.replicate.com/v1/models/${c.expectedModel}/predictions`,
      );
      expect(calls.at(-1)!.body.input).toMatchObject(c.inputMatch);
    }
  });

  it('executes all 12 new Replicate video routes including xai/grok-imagine-video-extension', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const storeOutput: StoreProviderOutput = async ({ jobId, mediaType, bytes }) => ({
      url: `https://outputs.opengen.test/${jobId}`,
      mediaType,
      fidelity: 'unverified',
      byteLength: bytes.byteLength,
    });
    const adapter = createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'rep-test' },
      storeOutput,
      fetch: async (url, init) => {
        calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return jsonResponse({ id: `rep-vid-${calls.length}` });
      },
    });

    const cases: Array<{
      routeId: string;
      req: GenerateInput;
      expectedModel: string;
      inputMatch: Record<string, unknown>;
    }> = [
      {
        routeId: 'replicate-undisclosed/bytedance-seedance-2.0',
        req: {
          modelId: 'bytedance/seedance-2.0',
          operation: 'reference-to-video',
          routeId: 'replicate-undisclosed/bytedance-seedance-2.0',
          billing: 'managed',
          input: {
            prompt: 'Train crossing snow bridge',
            resolution: '1080p',
            duration: 'auto',
            references: [{ type: 'image', asset: IMAGE_ASSET }],
          },
        },
        expectedModel: 'bytedance/seedance-2.0',
        inputMatch: { resolution: '1080p', duration: -1, reference_images: [IMAGE_ASSET.url] },
      },
      {
        routeId: 'replicate-undisclosed/bytedance-seedance-2.0-fast',
        req: {
          modelId: 'bytedance/seedance-2.0-fast',
          operation: 'text-to-video',
          routeId: 'replicate-undisclosed/bytedance-seedance-2.0-fast',
          billing: 'managed',
          input: { prompt: 'City skyline timelapse', resolution: '720p', duration: 5 },
        },
        expectedModel: 'bytedance/seedance-2.0-fast',
        inputMatch: { resolution: '720p', duration: 5 },
      },
      {
        routeId: 'replicate-undisclosed/bytedance-seedance-2.0-mini',
        req: {
          modelId: 'bytedance/seedance-2.0-mini',
          operation: 'image-to-video',
          routeId: 'replicate-undisclosed/bytedance-seedance-2.0-mini',
          billing: 'managed',
          input: {
            prompt: 'Gentle cloud motion',
            resolution: '480p',
            duration: 5,
            firstFrame: IMAGE_ASSET,
          },
        },
        expectedModel: 'bytedance/seedance-2.0-mini',
        inputMatch: { resolution: '480p', image: IMAGE_ASSET.url },
      },
      {
        routeId: 'replicate-undisclosed/kling-kling-4.0',
        req: {
          modelId: 'kling/kling-4.0',
          operation: 'reference-to-video',
          routeId: 'replicate-undisclosed/kling-kling-4.0',
          billing: 'managed',
          input: {
            prompt: 'Subject walks down marble stairs',
            resolution: '1080p',
            duration: 5,
            references: [{ type: 'image', asset: IMAGE_ASSET }],
          },
        },
        expectedModel: 'kwaivgi/kling-v4.0',
        inputMatch: { resolution: '1080p', duration: 5, reference_images: [IMAGE_ASSET.url] },
      },
      {
        routeId: 'replicate-undisclosed/alibaba-wan-3.0',
        req: {
          modelId: 'alibaba/wan-3.0',
          operation: 'text-to-video',
          routeId: 'replicate-undisclosed/alibaba-wan-3.0',
          billing: 'managed',
          input: { prompt: 'Bamboo forest in mist', resolution: '720p', duration: 5 },
        },
        expectedModel: 'alibaba/wan-3',
        inputMatch: { resolution: '720p', duration: 5 },
      },
      {
        routeId: 'replicate-undisclosed/alibaba-wan-3.0-prime',
        req: {
          modelId: 'alibaba/wan-3.0-prime',
          operation: 'image-to-video',
          routeId: 'replicate-undisclosed/alibaba-wan-3.0-prime',
          billing: 'managed',
          input: {
            prompt: 'Slow zoom in',
            resolution: '1080p',
            duration: 6,
            firstFrame: IMAGE_ASSET,
          },
        },
        expectedModel: 'alibaba/wan-3-prime',
        inputMatch: { resolution: '1080p', image: IMAGE_ASSET.url },
      },
      {
        routeId: 'replicate-undisclosed/minimax-h3',
        req: {
          modelId: 'minimax/h3',
          operation: 'reference-to-video',
          routeId: 'replicate-undisclosed/minimax-h3',
          billing: 'managed',
          input: {
            prompt: 'Character smiles under umbrellas',
            resolution: '2K',
            duration: 5,
            references: [{ type: 'image', asset: IMAGE_ASSET }],
          },
        },
        expectedModel: 'minimax/h3',
        inputMatch: { resolution: '2K', reference_image_urls: [IMAGE_ASSET.url] },
      },
      {
        routeId: 'replicate-undisclosed/minimax-h3-highspeed',
        req: {
          modelId: 'minimax/h3-highspeed',
          operation: 'text-to-video',
          routeId: 'replicate-undisclosed/minimax-h3-highspeed',
          billing: 'managed',
          input: { prompt: 'Fast drone pan', resolution: '768p', duration: 5 },
        },
        expectedModel: 'minimax/h3-highspeed',
        inputMatch: { duration: 5 },
      },
      {
        routeId: 'replicate-undisclosed/minimax-h3-lite',
        req: {
          modelId: 'minimax/h3-lite',
          operation: 'text-to-video',
          routeId: 'replicate-undisclosed/minimax-h3-lite',
          billing: 'managed',
          input: { prompt: 'Paper lantern floating', resolution: '480p', duration: 5 },
        },
        expectedModel: 'minimax/h3-lite',
        inputMatch: { resolution: '480P', duration: 5 },
      },
      {
        routeId: 'replicate-undisclosed/google-gemini-omni-1.1-flash',
        req: {
          modelId: 'google/gemini-omni-1.1-flash',
          operation: 'video-edit',
          routeId: 'replicate-undisclosed/google-gemini-omni-1.1-flash',
          billing: 'managed',
          input: { prompt: 'Add soft snowfall', resolution: '720p', sourceVideo: VIDEO_ASSET },
        },
        expectedModel: 'google/gemini-omni-1.1',
        inputMatch: { resolution: '720p', video: VIDEO_ASSET.url },
      },
      {
        routeId: 'replicate-undisclosed/xai-grok-imagine-video-1.5',
        req: {
          modelId: 'xai/grok-imagine-video-1.5',
          operation: 'image-to-video',
          routeId: 'replicate-undisclosed/xai-grok-imagine-video-1.5',
          billing: 'managed',
          input: {
            prompt: 'Animate ocean horizon',
            resolution: '720p',
            duration: 5,
            firstFrame: IMAGE_ASSET,
          },
        },
        expectedModel: 'xai/grok-imagine-video-1.5',
        inputMatch: { image: IMAGE_ASSET.url, resolution: '720p', duration: 5 },
      },
      {
        routeId: 'replicate-undisclosed/xai-grok-imagine-video',
        req: {
          modelId: 'xai/grok-imagine-video',
          operation: 'video-edit',
          routeId: 'replicate-undisclosed/xai-grok-imagine-video',
          billing: 'managed',
          input: { prompt: 'Add warm film tint', sourceVideo: VIDEO_ASSET },
        },
        expectedModel: 'xai/grok-imagine-video',
        inputMatch: { video: VIDEO_ASSET.url },
      },
      {
        routeId: 'replicate-undisclosed/xai-grok-imagine-video',
        req: {
          modelId: 'xai/grok-imagine-video',
          operation: 'video-extend',
          routeId: 'replicate-undisclosed/xai-grok-imagine-video',
          billing: 'managed',
          input: {
            prompt: 'Continue walking down the pier',
            duration: 6,
            sourceVideo: VIDEO_ASSET,
          },
        },
        expectedModel: 'xai/grok-imagine-video-extension',
        inputMatch: { video: VIDEO_ASSET.url, duration: 6 },
      },
    ];

    for (const c of cases) {
      const ctx = makeCtx(c.routeId, c.req);
      expect(
        adapter.preflight(ctx),
        `preflight failed for ${c.routeId} ${c.req.operation}`,
      ).toBeNull();
      const plan = planGeneration(ctx.input, { executableRouteIds: [ctx.route.id] });
      expect(plan.selectedRouteId, `plan failed for ${c.routeId} ${c.req.operation}`).toBe(
        ctx.route.id,
      );
      expect(plan.reservationMicros).toBeGreaterThan(0);
      await adapter.submit(ctx);
      expect(calls.at(-1)!.url).toBe(
        `https://api.replicate.com/v1/models/${c.expectedModel}/predictions`,
      );
      expect(calls.at(-1)!.body.input).toMatchObject(c.inputMatch);
    }
  });
});

describe('Conservative managed-billing bounds (image pixels, Runway multi-clip video, Replicate Omni duration)', () => {
  function buildMinimalPng(width: number, height: number): Buffer {
    const chunk = (type: string, data: Buffer) => {
      const out = Buffer.alloc(12 + data.length);
      out.writeUInt32BE(data.length, 0);
      out.write(type, 4, 4, 'ascii');
      data.copy(out, 8);
      return out;
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 2; // RGB
    return Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', ihdr),
      chunk('IDAT', Buffer.from([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01])),
      chunk('IEND', Buffer.alloc(0)),
    ]);
  }

  function buildMinimalJpeg(width: number, height: number): Buffer {
    const sof0 = Buffer.alloc(11);
    sof0[0] = 0xff;
    sof0[1] = 0xc0;
    sof0.writeUInt16BE(9, 2); // length
    sof0[4] = 8; // precision
    sof0.writeUInt16BE(height, 5);
    sof0.writeUInt16BE(width, 7);
    sof0[9] = 1; // components
    const sos = Buffer.from([0xff, 0xda, 0x00, 0x06, 0x01, 0x01, 0x00, 0x00, 0x00]);
    return Buffer.concat([Buffer.from([0xff, 0xd8]), sof0, sos, Buffer.from([0xff, 0xd9])]);
  }

  function buildMinimalWebpVp8l(width: number, height: number): Buffer {
    const vp8lData = Buffer.alloc(5);
    vp8lData[0] = 0x2f;
    const packed = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
    vp8lData.writeUInt32LE(packed >>> 0, 1);
    const payload = Buffer.concat([
      Buffer.from('WEBP', 'ascii'),
      Buffer.from('VP8L', 'ascii'),
      Buffer.from([5, 0, 0, 0]),
      vp8lData,
      Buffer.from([0]), // odd-byte RIFF padding
    ]);
    const header = Buffer.alloc(8);
    header.write('RIFF', 0, 4, 'ascii');
    header.writeUInt32LE(payload.length, 4);
    return Buffer.concat([header, payload]);
  }

  it('probes PNG, JPEG, and WebP dimensions accurately and fails closed on invalid bytes', () => {
    expect(inspectInputImageDimensions(buildMinimalPng(4096, 4096), 'image/png')).toEqual({
      width: 4096,
      height: 4096,
    });
    expect(inspectInputImageDimensions(buildMinimalJpeg(4096, 2160), 'image/jpeg')).toEqual({
      width: 4096,
      height: 2160,
    });
    expect(inspectInputImageDimensions(buildMinimalWebpVp8l(2048, 1024), 'image/webp')).toEqual({
      width: 2048,
      height: 1024,
    });
    expect(inspectInputImageDimensions(Buffer.from('bad'), 'image/png')).toBeNull();
  });

  it('measures input image megapixels for Clarity Upscaler and Replicate Grok image-edit and enforces the 40 MP ceiling at admission', async () => {
    const clarityRouteId = 'fal-undisclosed/clarity-clarity-upscaler';
    const grokRouteId = 'replicate-undisclosed/xai-grok-imagine-image-2.0';

    // Stateless unmeasured Clarity 2x reserves conservative 40 MP * 4 = 160 MP ($4.80)
    const unmeasuredClarity = planGeneration(
      parseGenerationRequest({
        modelId: 'clarity/clarity-upscaler',
        operation: 'image-upscale',
        routeId: clarityRouteId,
        billing: 'managed',
        input: { scale: 2, references: [{ type: 'image', asset: IMAGE_ASSET }] },
      }),
      { executableRouteIds: [clarityRouteId] },
    );
    expect(unmeasuredClarity.reservationMicros).toBe(4_800_000);

    // Measured 4096x4096 (16.78 MP) at 2x reserves ceil(16.777216 * 4) = 68 MP ($2.04)
    const measuredClarity4k = planGeneration(
      parseGenerationRequest({
        modelId: 'clarity/clarity-upscaler',
        operation: 'image-upscale',
        routeId: clarityRouteId,
        billing: 'managed',
        input: { scale: 2, references: [{ type: 'image', asset: IMAGE_ASSET }] },
      }),
      {
        executableRouteIds: [clarityRouteId],
        inputMedia: { referenceImageDimensions: [{ width: 4096, height: 4096 }] },
      },
    );
    expect(measuredClarity4k.reservationMicros).toBe(2_040_000);

    // Stateless unmeasured Replicate Grok image-edit 1K medium reserves $0.06 + 40 MP * $0.01 = $0.46
    const unmeasuredGrok = planGeneration(
      parseGenerationRequest({
        modelId: 'xai/grok-imagine-image-2.0',
        operation: 'image-edit',
        routeId: grokRouteId,
        billing: 'managed',
        input: {
          prompt: 'Warm lantern light',
          resolution: '1K',
          references: [{ type: 'image', asset: IMAGE_ASSET }],
        },
      }),
      { executableRouteIds: [grokRouteId] },
    );
    expect(unmeasuredGrok.reservationMicros).toBe(460_000);

    // Measured 4096x4096 reserves $0.06 + ceil(16.78) * $0.01 = $0.23 (covers $0.06 + $0.168)
    const measuredGrok4k = planGeneration(
      parseGenerationRequest({
        modelId: 'xai/grok-imagine-image-2.0',
        operation: 'image-edit',
        routeId: grokRouteId,
        billing: 'managed',
        input: {
          prompt: 'Warm lantern light',
          resolution: '1K',
          references: [{ type: 'image', asset: IMAGE_ASSET }],
        },
      }),
      {
        executableRouteIds: [grokRouteId],
        inputMedia: { referenceImageDimensions: [{ width: 4096, height: 4096 }] },
      },
    );
    expect(measuredGrok4k.reservationMicros).toBe(230_000);

    // End-to-end PGlite admission: uploaded 4096x4096 PNG automatically tightens reservations to
    // exact measured megapixels, and >40 MP (7000x7000 = 49 MP) is rejected before reserving.
    const db = new PGlite();
    const query = async (text: string, params?: unknown[]) => {
      if (!params || params.length === 0) {
        const results = await db.exec(text);
        const last = results.at(-1);
        return {
          rows: last?.rows ?? [],
          rowCount: last?.rows.length || last?.affectedRows || 0,
        };
      }
      const result = await db.query(text, params);
      return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
    };
    const pool = {
      query,
      connect: async () => ({ query, release() {} }),
      end: async () => {
        await db.close();
      },
    } as unknown as Pool;

    const storage = privateStorageFixture();
    const falAdapter = createFalAdapter({
      env: { FAL_KEY: 'fal-synthetic' },
      fetch: async () => jsonResponse({ request_id: 'fal-1' }),
    });
    const repAdapter = createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'rep-synthetic' },
      captureOutputs: true,
      fetch: async () => jsonResponse({ id: 'rep-1', status: 'starting' }),
    });
    const engine = new Engine({
      pool,
      storage,
      adapters: [falAdapter, repAdapter],
      catalog,
      pollIntervalMs: 0,
    });
    await engine.initialize();
    const wsId = 'ws_pixel_bounds';
    await engine.ensureWorkspace(wsId, 50_000_000);

    const uploaded4k = await engine.ownedAssets!.uploadDirect(wsId, buildMinimalPng(4096, 4096), {
      mediaType: 'image/png',
    });
    const uploaded49mp = await engine.ownedAssets!.uploadDirect(wsId, buildMinimalPng(7000, 7000), {
      mediaType: 'image/png',
    });

    const clarityJob = await engine.submit({
      workspaceId: wsId,
      idempotencyKey: 'clarity-1',
      input: {
        modelId: 'clarity/clarity-upscaler',
        operation: 'image-upscale',
        routeId: clarityRouteId,
        billing: 'managed',
        input: {
          scale: 2,
          references: [{ type: 'image', asset: { assetKey: uploaded4k.assetKey } }],
        },
      },
    });
    expect(clarityJob.reservedMicros).toBe(2_040_000);

    const grokJob = await engine.submit({
      workspaceId: wsId,
      idempotencyKey: 'grok-1',
      input: {
        modelId: 'xai/grok-imagine-image-2.0',
        operation: 'image-edit',
        routeId: grokRouteId,
        billing: 'managed',
        input: {
          prompt: 'Warm lantern light',
          resolution: '1K',
          references: [{ type: 'image', asset: { assetKey: uploaded4k.assetKey } }],
        },
      },
    });
    expect(grokJob.reservedMicros).toBe(230_000);

    await expect(
      engine.submit({
        workspaceId: wsId,
        idempotencyKey: 'clarity-oversized',
        input: {
          modelId: 'clarity/clarity-upscaler',
          operation: 'image-upscale',
          routeId: clarityRouteId,
          billing: 'managed',
          input: {
            scale: 2,
            references: [{ type: 'image', asset: { assetKey: uploaded49mp.assetKey } }],
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'input_image_too_large', statusCode: 422 });

    await expect(
      engine.submit({
        workspaceId: wsId,
        idempotencyKey: 'grok-oversized',
        input: {
          modelId: 'xai/grok-imagine-image-2.0',
          operation: 'image-edit',
          routeId: grokRouteId,
          billing: 'managed',
          input: {
            prompt: 'Warm lantern light',
            resolution: '1K',
            references: [{ type: 'image', asset: { assetKey: uploaded49mp.assetKey } }],
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'input_image_too_large', statusCode: 422 });

    await db.close();
  });

  it('reserves every accepted reference-video clip independently on Runway Gemini Omni, Hailuo 3, and Seedance 2.0', () => {
    const runwayOmni11 = 'runway-undisclosed/google-gemini-omni-1.1-flash';
    const threeVideoRefs = [
      { type: 'video' as const, asset: VIDEO_ASSET },
      { type: 'video' as const, asset: VIDEO_ASSET },
      { type: 'video' as const, asset: VIDEO_ASSET },
    ];
    const req = parseGenerationRequest({
      modelId: 'google/gemini-omni-1.1-flash',
      operation: 'reference-to-video',
      routeId: runwayOmni11,
      billing: 'managed',
      input: {
        prompt: 'Blend all three reference clips',
        resolution: '720p',
        duration: 5,
        aspectRatio: '16:9',
        references: threeVideoRefs,
      },
    });
    // Without measurements: 5s output ($0.50) + 3 * 10s unmeasured refs ($0.30) = $0.80 (never truncated to 1 clip!)
    const unmeasured = planGeneration(req, { executableRouteIds: [runwayOmni11] });
    expect(unmeasured.reservationMicros).toBe(800_000);
    // With 3 measured 5s clips: 5s output ($0.50) + 3 * 6s bounded refs ($0.18) = $0.68
    const measured = planGeneration(req, {
      executableRouteIds: [runwayOmni11],
      inputMedia: { referenceVideoDurationsSeconds: [5, 5, 5] },
    });
    expect(measured.reservationMicros).toBe(680_000);
  });

  it('reserves the full 10s dynamic-duration ceiling on Replicate Gemini Omni 1.1 Flash even when duration=5 is passed', () => {
    const repOmni11 = 'replicate-undisclosed/google-gemini-omni-1.1-flash';
    const { route, deployment } = routeAndDeployment(repOmni11);
    const withDefault5 = parseGenerationRequest({
      modelId: 'google/gemini-omni-1.1-flash',
      operation: 'text-to-video',
      routeId: repOmni11,
      billing: 'managed',
      input: { prompt: 'Ocean sunset', resolution: '720p', duration: 5, aspectRatio: '16:9' },
    });
    const withoutDuration = parseGenerationRequest({
      modelId: 'google/gemini-omni-1.1-flash',
      operation: 'text-to-video',
      routeId: repOmni11,
      billing: 'managed',
      input: { prompt: 'Ocean sunset', resolution: '720p', aspectRatio: '16:9' },
    });
    const plan5 = planGeneration(withDefault5, { executableRouteIds: [repOmni11] });
    const planOmitted = planGeneration(withoutDuration, { executableRouteIds: [repOmni11] });
    expect(plan5.reservationMicros).toBe(1_500_000);
    expect(planOmitted.reservationMicros).toBe(1_500_000);
    expect(listedPriceFallbackQuote(route, withDefault5, deployment)?.amountMicros).toBe(1_500_000);
  });

  it('restricts Replicate Qwen Image 3.0 Pro honestly to native 1K and rejects 2K', () => {
    const repQwen = 'replicate-undisclosed/alibaba-qwen-image-3.0-pro';
    const { route } = routeAndDeployment(repQwen);
    expect(route.resolutions).toEqual(['1K']);
    const req2k = parseGenerationRequest({
      modelId: 'alibaba/qwen-image-3.0-pro',
      operation: 'text-to-image',
      routeId: repQwen,
      billing: 'managed',
      input: { prompt: 'Mountain ink painting', resolution: '2K' },
    });
    const plan2k = planGeneration(req2k, { executableRouteIds: [repQwen] });
    expect(plan2k.selectedRouteId).toBeNull();
    const adapter = createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'rep-synthetic' },
      captureOutputs: true,
    });
    expect(adapter.preflight(makeCtx(repQwen, req2k))).toMatch(/native 1K only/i);
  });

  it('prices complete stitched output on Replicate Grok video-extend (source + extension) with 15s unmeasured source ceiling and 6s default extension', () => {
    const repGrok = 'replicate-undisclosed/xai-grok-imagine-video';
    const { route, deployment } = routeAndDeployment(repGrok);
    const req6s = parseGenerationRequest({
      modelId: 'xai/grok-imagine-video',
      operation: 'video-extend',
      routeId: repGrok,
      billing: 'managed',
      input: { prompt: 'Continue walking', duration: 6, sourceVideo: VIDEO_ASSET },
    });
    // Unmeasured: 15s max source + 6s extension = 21s * $0.05 = $1.05
    const unmeasured = planGeneration(req6s, { executableRouteIds: [repGrok] });
    expect(unmeasured.reservationMicros).toBe(1_050_000);
    expect(listedPriceFallbackQuote(route, req6s, deployment)?.amountMicros).toBe(1_050_000);

    // Measured 10s source + 6s extension -> 16s exact ($0.80) / 17s hold ($0.85)
    const measured10 = planGeneration(req6s, {
      executableRouteIds: [repGrok],
      inputMedia: { sourceVideoDurationSeconds: 10 },
    });
    expect(measured10.candidates[0]!.estimatedCostMicros).toBe(800_000);
    expect(measured10.reservationMicros).toBe(850_000);

    // parseGenerationRequest fills default duration 5s: 5s measured source + 5s = 10s exact ($0.50) / 11s hold ($0.55)
    const reqOmitted = parseGenerationRequest({
      modelId: 'xai/grok-imagine-video',
      operation: 'video-extend',
      routeId: repGrok,
      billing: 'managed',
      input: { prompt: 'Continue walking', sourceVideo: VIDEO_ASSET },
    });
    const measured5Omitted = planGeneration(reqOmitted, {
      executableRouteIds: [repGrok],
      inputMedia: { sourceVideoDurationSeconds: 5 },
    });
    expect(measured5Omitted.candidates[0]!.estimatedCostMicros).toBe(500_000);
    expect(measured5Omitted.reservationMicros).toBe(550_000);

    // Unparsed omitted duration defaults to 6s matching adapter: 5s measured source + 6s = 11s exact ($0.55) / 12s hold ($0.60)
    const rawOmittedQuote = boundedManagedRouteQuote(
      route,
      {
        ...reqOmitted,
        input: { prompt: 'Continue walking', sourceVideo: VIDEO_ASSET },
      },
      { inputMedia: { sourceVideoDurationSeconds: 5 } },
    );
    expect(rawOmittedQuote?.estimatedCostMicros).toBe(550_000);
    expect(rawOmittedQuote?.reservationMicros).toBe(600_000);
  });

  it('binds Runway Gemini Omni 1.1 video-edit/extend to source-derived resolution (4K ceiling when unmeasured) and rejects explicit resolution with source framing', () => {
    const rwOmni11 = 'runway-undisclosed/google-gemini-omni-1.1-flash';
    // Explicit 360p with source framing is rejected (cannot enforce 360p without ratio)
    const bad360 = parseGenerationRequest({
      modelId: 'google/gemini-omni-1.1-flash',
      operation: 'video-edit',
      routeId: rwOmni11,
      billing: 'managed',
      input: { prompt: 'Recolor sky', resolution: '360p', sourceVideo: VIDEO_ASSET },
    });
    expect(planGeneration(bad360, { executableRouteIds: [rwOmni11] }).selectedRouteId).toBeNull();

    // Source framing with omitted resolution reserves 4K ceiling when unmeasured, and tightens to 720p when source is 1280x720
    const sourceFramed = parseGenerationRequest({
      modelId: 'google/gemini-omni-1.1-flash',
      operation: 'video-edit',
      routeId: rwOmni11,
      billing: 'managed',
      input: { prompt: 'Recolor sky', sourceVideo: VIDEO_ASSET },
    });
    const unmeasured = planGeneration(sourceFramed, {
      executableRouteIds: [rwOmni11],
      inputMedia: { sourceVideoDurationSeconds: 5 },
    });
    // 6s output * $0.30/s (4K ceiling) + 6s input * $0.01/s = $1.86
    expect(unmeasured.reservationMicros).toBe(1_860_000);
    const measured720 = planGeneration(sourceFramed, {
      executableRouteIds: [rwOmni11],
      inputMedia: {
        sourceVideoDurationSeconds: 5,
        sourceVideoDimensions: { width: 1280, height: 720 },
      },
    });
    // 6s output * $0.10/s (720p) + 6s input * $0.01/s = $0.66
    expect(measured720.reservationMicros).toBe(660_000);

    // Explicit numeric duration on Runway Gemini Omni 1.1 / 1.2 video-edit is rejected (never
    // under-reserves below source duration since Runway always sends duration: 'auto' on edit).
    const rwOmni12 = 'runway-undisclosed/google-gemini-omni-1.2-flash';
    const adapter = createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'rw-synthetic' },
      captureOutputs: true,
    });
    for (const [routeId, modelId] of [
      [rwOmni11, 'google/gemini-omni-1.1-flash'],
      [rwOmni12, 'google/gemini-omni-1.2-flash'],
    ] as const) {
      const explicitDurEdit = parseGenerationRequest({
        modelId,
        operation: 'video-edit',
        routeId,
        billing: 'managed',
        input: { prompt: 'Recolor sky', duration: 3, sourceVideo: VIDEO_ASSET },
      });
      const { route, deployment } = routeAndDeployment(routeId);
      expect(
        planGeneration(explicitDurEdit, {
          executableRouteIds: [routeId],
          inputMedia: {
            sourceVideoDurationSeconds: 9,
            sourceVideoDimensions: { width: 1280, height: 720 },
          },
        }).selectedRouteId,
      ).toBeNull();
      expect(
        boundedManagedRouteQuote(route, explicitDurEdit, {
          inputMedia: {
            sourceVideoDurationSeconds: 9,
            sourceVideoDimensions: { width: 1280, height: 720 },
          },
        }),
      ).toBeNull();
      expect(listedPriceFallbackQuote(route, explicitDurEdit, deployment)).toBeNull();
      expect(adapter.preflight!(makeCtx(routeId, explicitDurEdit))).toMatch(/duration/i);
    }

    // Omitted duration on measured 9s 720p source reserves full bounded 10s output + 10s input = $1.10 on Omni 1.1
    const measured9 = planGeneration(sourceFramed, {
      executableRouteIds: [rwOmni11],
      inputMedia: {
        sourceVideoDurationSeconds: 9,
        sourceVideoDimensions: { width: 1280, height: 720 },
      },
    });
    expect(measured9.reservationMicros).toBe(1_100_000);
  });

  it('rejects 4K 1:1 square requests on Replicate GPT Image routes instead of falling back to 2048x2048', () => {
    const repGpt = 'replicate-undisclosed/openai-gpt-image-2';
    const req4kSquare = parseGenerationRequest({
      modelId: 'openai/gpt-image-2',
      operation: 'text-to-image',
      routeId: repGpt,
      billing: 'managed',
      input: { prompt: 'Studio portrait', resolution: '4K', aspectRatio: '1:1' },
    });
    expect(
      planGeneration(req4kSquare, { executableRouteIds: [repGpt] }).selectedRouteId,
    ).toBeNull();
    const adapter = createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'rep-synthetic' },
      captureOutputs: true,
    });
    expect(adapter.preflight(makeCtx(repGpt, req4kSquare))).toBeTruthy();
  });

  it('fails OpenAI TTS SSE streams cleanly if speech.audio.done never arrives and settles Pika image format/count mismatches terminally', async () => {
    // 1. Truncated OpenAI TTS SSE (delta without speech.audio.done) throws SubmissionUnknown
    const storeOutput: StoreProviderOutput = async ({ jobId, mediaType, bytes }) => ({
      url: `https://outputs.opengen.test/${jobId}.mp3`,
      mediaType,
      fidelity: 'unverified',
      byteLength: bytes.byteLength,
    });
    const truncatedSse = `data: ${JSON.stringify({ type: 'speech.audio.delta', audio: VALID_MP3.toString('base64') })}\n\n`;
    const openaiAdapter = createOpenAIAdapter({
      env: { OPENAI_API_KEY: 'sk-test' },
      storeOutput,
      fetch: async () =>
        new Response(truncatedSse, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        }),
    });
    const ttsCtx = makeCtx('openai-undisclosed/openai-gpt-4o-mini-tts', {
      modelId: 'openai/gpt-4o-mini-tts',
      operation: 'text-to-speech',
      routeId: 'openai-undisclosed/openai-gpt-4o-mini-tts',
      billing: 'managed',
      input: { prompt: 'Hello OpenGen', outputFormat: 'mp3' },
    });
    await expect(openaiAdapter.submit(ttsCtx)).rejects.toThrow(/speech\.audio\.done/i);

    // 2. Completed Pika image poll with format or count mismatch returns terminal 'failed' AND preserves charge_micro_usd
    const pikaAdapter = createPikaAdapter({
      env: { PIKA_API_KEY: 'pika-synthetic' },
      fetch: async () =>
        jsonResponse({
          status: 'completed',
          output: {
            images: [{ url: 'https://cdn.pika.art/out-1.png', content_type: 'image/png' }],
          },
          billing: { state: 'settled', charge_micro_usd: 42_000 },
        }),
    });
    const imgCtx = makeCtx('pika-undisclosed/openai-gpt-image-2.5-sunburst', {
      modelId: 'openai/gpt-image-2.5-sunburst',
      operation: 'text-to-image',
      routeId: 'pika-undisclosed/openai-gpt-image-2.5-sunburst',
      billing: 'managed',
      input: { prompt: 'Mountain cabin', outputFormat: 'webp', count: 1 },
    });
    const formatMismatch = await pikaAdapter.poll({ ...imgCtx, upstreamId: 'pika-img-fmt' });
    expect(formatMismatch).toMatchObject({
      status: 'failed',
      billedCostMicros: 42_000,
    });

    const countCtx = makeCtx('pika-undisclosed/openai-gpt-image-2.5-sunburst', {
      modelId: 'openai/gpt-image-2.5-sunburst',
      operation: 'text-to-image',
      routeId: 'pika-undisclosed/openai-gpt-image-2.5-sunburst',
      billing: 'managed',
      input: { prompt: 'Mountain cabin', outputFormat: 'png', count: 2 },
    });
    const countMismatch = await pikaAdapter.poll({ ...countCtx, upstreamId: 'pika-img-cnt' });
    expect(countMismatch).toMatchObject({
      status: 'failed',
      billedCostMicros: 42_000,
    });
  });
});
