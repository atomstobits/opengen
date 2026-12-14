import { describe, expect, it } from 'vitest';
import { catalog, planGeneration } from '@media-router/catalog';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import type { GenerateInput, OutputAsset } from '@media-router/contracts';
import {
  createBflAdapter,
  createFalAdapter,
  createMiniMaxAdapter,
  createOpenAIAdapter,
  createRunwayAdapter,
  isOpaqueBillingRoute,
  listedPriceFallbackQuote,
  SubmissionRejected,
  type AdapterContext,
  type StoreProviderOutput,
} from '@media-router/engine';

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
  it('executes openai/gpt-4o-mini-tts via /v1/audio/speech with bounded managed pricing and opaque settlement', async () => {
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
    const adapter = createOpenAIAdapter({
      env: { OPENAI_API_KEY: 'sk-test' },
      storeOutput,
      fetch: async (url, init) => {
        calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return new Response(VALID_MP3, {
          status: 200,
          headers: { 'Content-Type': 'audio/mpeg' },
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
    expect(isOpaqueBillingRoute(ctx.route)).toBe(true);

    const plan = planGeneration(ctx.input, { executableRouteIds: [ctx.route.id] });
    expect(plan.selectedRouteId).toBe(ctx.route.id);
    expect(plan.reservationMicros).toBeGreaterThan(0);
    const fallback = listedPriceFallbackQuote(ctx.route, ctx.input);
    expect(fallback?.amountMicros).toBe(plan.candidates[0]?.estimatedCostMicros);

    const submitted = await adapter.submit(ctx);
    expect(submitted.immediateResult?.status).toBe('succeeded');
    expect(submitted.immediateResult?.outputs?.[0]?.mediaType).toBe('audio/mpeg');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.openai.com/v1/audio/speech');
    expect(calls[0]!.body).toEqual({
      model: 'gpt-4o-mini-tts',
      input: 'Welcome to OpenGen unified media routing.',
      voice: 'marin',
      response_format: 'mp3',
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
    // 4 MP base * 3^2 = 36 MP * $0.03 = $1.08
    expect(upscalePlan.reservationMicros).toBe(1_080_000);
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

  it('executes MiniMax H3 video-edit and video-extend with role=base_video while rejecting other H3 variants', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const adapter = createMiniMaxAdapter({
      env: { MINIMAX_API_KEY: 'mm-test' },
      fetch: async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return jsonResponse({ task_id: 'mm-task-1', base_resp: { status_code: 0 } });
      },
    });

    for (const operation of ['video-edit', 'video-extend'] as const) {
      const ctx = makeCtx('minimax-undisclosed/minimax-h3', {
        modelId: 'minimax/h3',
        operation,
        routeId: 'minimax-undisclosed/minimax-h3',
        billing: 'managed',
        input: {
          prompt:
            operation === 'video-edit'
              ? 'Change the jacket color to crimson'
              : 'Continue the dolly shot through the doorway',
          sourceVideo: VIDEO_ASSET,
          resolution: '768p',
          duration: 6,
        },
      });
      expect(adapter.preflight(ctx)).toBeNull();
      const plan = planGeneration(ctx.input, { executableRouteIds: [ctx.route.id] });
      expect(plan.selectedRouteId).toBe(ctx.route.id);
      const sub = await adapter.submit(ctx);
      expect(sub.upstreamId).toBe('mm-task-1');
    }

    expect(bodies).toHaveLength(2);
    expect(bodies[0]!.model).toBe('MiniMax-H3');
    expect(bodies[0]!.content).toEqual(
      expect.arrayContaining([
        { type: 'video_url', video_url: { url: VIDEO_ASSET.url }, role: 'base_video' },
      ]),
    );
  });

  it('executes Runway Kling 4.0 and Kling 4.0 Flash video-edit via /v1/video_to_video', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const adapter = createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'rw-test' },
      fetch: async (url, init) => {
        calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return jsonResponse({ id: 'rw-kling-v2v-1' });
      },
    });

    for (const [routeId, modelId, upstream] of [
      ['runway-undisclosed/kling-kling-4.0', 'kling/kling-4.0', 'kling_4'],
      ['runway-undisclosed/kling-kling-4.0-flash', 'kling/kling-4.0-flash', 'kling_4_flash'],
    ] as const) {
      const ctx = makeCtx(routeId, {
        modelId,
        operation: 'video-edit',
        routeId,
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
      expect(adapter.preflight(ctx)).toBeNull();
      const plan = planGeneration(ctx.input, { executableRouteIds: [ctx.route.id] });
      expect(plan.selectedRouteId).toBe(ctx.route.id);
      expect(plan.reservationMicros).toBeGreaterThan(0);

      const sub = await adapter.submit(ctx);
      expect(sub.upstreamId).toBe('rw-kling-v2v-1');
      const last = calls.at(-1)!;
      expect(last.url).toBe('https://api.dev.runwayml.com/v1/video_to_video');
      expect(last.body).toEqual({
        model: upstream,
        videoUri: VIDEO_ASSET.url,
        promptText: 'Apply warm film grain and golden-hour lighting',
        duration: 5,
        ratio: 'auto_720p',
        references: [{ uri: IMAGE_ASSET.url }],
        referenceVideos: [{ uri: 'https://assets.example.com/style.mp4' }],
      });
    }
  });
});
