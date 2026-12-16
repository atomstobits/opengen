import { describe, expect, it } from 'vitest';
import {
  atlasCloudSeedanceTokenRateNano,
  catalog,
  getRoutePrivacyDisclosure,
  planGeneration,
  validateCatalog,
  validateManagedBillingCoverage,
} from '@media-router/catalog';
import type { GenerateInput, Operation, Route } from '@media-router/contracts';
import {
  getGenerationDefinition,
  parseGenerationRequest,
  validateRouteInput,
} from '@media-router/contracts/generation';
import {
  SubmissionRejected,
  SubmissionUnknown,
  type AdapterContext,
} from '../packages/engine/src/adapters.js';
import {
  connectionEnvironment,
  snapshotCredentialEnvironment,
} from '../packages/engine/src/attempt-credentials.js';
import { createAtlasCloudAdapter } from '../packages/engine/src/atlascloud.js';
import {
  isOpaqueBillingRoute,
  listedPriceFallbackQuote,
} from '../packages/engine/src/opaque-tariff.js';
import { createDefaultAdapters } from '../packages/engine/src/providers.js';

const TEST_IMAGE_URL = 'https://media.example.com/frame.png';
const TEST_IMAGE_2_URL = 'https://media.example.com/frame-2.png';
const TEST_MASK_URL = 'https://media.example.com/mask.png';
const TEST_VIDEO_URL = 'https://media.example.com/clip.mp4';
const TEST_AUDIO_URL = 'https://media.example.com/voice.mp3';
const TEST_DOC_URL = 'https://media.example.com/spec.pdf';

const deploymentsById = new Map(catalog.deployments.map((d) => [d.id, d]));

function findRoute(routeId: string): Route {
  const route = catalog.routes.find((r) => r.id === routeId);
  if (!route) throw new Error(`Atlas Cloud route not found: ${routeId}`);
  return route;
}

function makeContext(
  routeId: string,
  operation: Operation,
  input: GenerateInput['input'],
  extra: Partial<AdapterContext> = {},
): AdapterContext {
  const route = findRoute(routeId);
  const deployment = deploymentsById.get(route.deploymentId)!;
  return {
    jobId: '00000000-0000-4000-8000-0000000000ac',
    route,
    deployment,
    input: {
      modelId: route.modelId,
      operation,
      routeId: route.id,
      billing: 'managed',
      input,
    },
    ...extra,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function minimalInputFor(route: Route, operation: Operation): GenerateInput['input'] {
  const def = getGenerationDefinition(route.modelId, operation)!;
  const input: GenerateInput['input'] = {
    ...structuredClone(def.defaults),
  };
  if (operation !== 'background-remove' && operation !== 'image-upscale') {
    input.prompt =
      operation === 'text-to-speech'
        ? 'Hello from Atlas Cloud on OpenGen.'
        : 'A serene studio scene with soft natural daylight.';
  }
  const routeRes = route.operationCapabilities?.[operation]?.resolutions ?? route.resolutions;
  const allowsResolution = def.commonArguments.includes('resolution');
  if (allowsResolution) {
    if (input.resolution && routeRes.length > 0 && !routeRes.includes(input.resolution)) {
      input.resolution = routeRes[0];
    } else if (
      !input.resolution &&
      routeRes.length > 0 &&
      def.capabilities.resolutions.length > 0
    ) {
      input.resolution = routeRes[0];
    }
  } else {
    delete input.resolution;
  }
  if (input.duration === 'auto' && route.modelId === 'bfl/flux-3-video') {
    input.duration = 5;
  }
  const routeDurs = route.operationCapabilities?.[operation]?.durations ?? route.durations;
  if (
    typeof input.duration === 'number' &&
    routeDurs?.length &&
    !routeDurs.includes(input.duration)
  ) {
    input.duration = routeDurs[0];
  }
  if (operation === 'image-to-video') {
    input.firstFrame = { url: TEST_IMAGE_URL };
  } else if (operation === 'reference-to-video') {
    input.references = [{ type: 'image', asset: { url: TEST_IMAGE_URL } }];
  } else if (operation === 'video-edit' || operation === 'video-extend') {
    input.sourceVideo = { url: TEST_VIDEO_URL };
  } else if (
    operation === 'image-edit' ||
    operation === 'image-upscale' ||
    operation === 'background-remove'
  ) {
    input.references = [{ type: 'image', asset: { url: TEST_IMAGE_URL } }];
  }
  return input;
}

describe('Atlas Cloud aggregator catalog, privacy, credentials, and managed billing', () => {
  const atlasRoutes = catalog.routes.filter((r) => r.adapter === 'atlascloud');
  const atlasDeployments = catalog.deployments.filter((d) => d.providerId === 'atlascloud');

  it('registers Atlas Cloud provider, 4 deployments, and 67 documented routes with valid catalog & managed billing coverage', () => {
    const provider = catalog.providers.find((p) => p.id === 'atlascloud');
    expect(provider).toBeDefined();
    expect(provider?.name).toBe('Atlas Cloud');
    expect(provider?.website).toBe('https://www.atlascloud.ai/');

    expect(atlasDeployments.map((d) => d.id).sort()).toEqual([
      'atlascloud-developer-undisclosed',
      'atlascloud-ultra-undisclosed',
      'atlascloud-undisclosed',
      'atlascloud-us',
    ]);
    for (const deployment of atlasDeployments) {
      expect(deployment.credentialEnv).toBe('ATLASCLOUD_API_KEY');
    }

    expect(atlasRoutes).toHaveLength(67);
    expect(atlasRoutes.filter((r) => r.deploymentId === 'atlascloud-undisclosed')).toHaveLength(52);
    expect(atlasRoutes.filter((r) => r.deploymentId === 'atlascloud-us')).toHaveLength(2);
    expect(
      atlasRoutes.filter((r) => r.deploymentId === 'atlascloud-developer-undisclosed'),
    ).toHaveLength(12);
    expect(
      atlasRoutes.filter((r) => r.deploymentId === 'atlascloud-ultra-undisclosed'),
    ).toHaveLength(1);

    for (const route of atlasRoutes) {
      expect(route.status).toBe('documented');
      expect(route.fidelity).toBe('unknown');
      expect(route.liveVerification).toBeUndefined();
      expect(route.adapter).toBe('atlascloud');
    }

    expect(validateCatalog()).toEqual([]);
    expect(validateManagedBillingCoverage()).toEqual([]);
  });

  it('enforces honest privacy disclosures (US-hosted inference on atlascloud-us, retention controls without ZDR claims)', () => {
    for (const route of atlasRoutes) {
      const disclosure = getRoutePrivacyDisclosure(route, catalog);
      expect(disclosure.controls.payloadHistoryOptOut.value).toBe(true);
      expect(disclosure.controls.payloadHistoryOptOut.evidence?.source).toBe(
        'https://www.atlascloud.ai/docs/data-retention',
      );
      expect(disclosure.controls.outputExpiryControl.value).toBe(true);
      expect(disclosure.controls.outputExpiryControl.evidence?.source).toBe(
        'https://www.atlascloud.ai/docs/data-retention',
      );
      expect(disclosure.controls.privateOutputAcl).toEqual({ value: null, evidence: null });
      expect(disclosure.zeroDataRetention).toEqual({ value: null, evidence: null });
      expect(disclosure.storageRegions).toEqual({ value: null, evidence: null });
      expect(disclosure.payloadHistory).toEqual({ value: null, evidence: null });
      expect(disclosure.deploymentLogs).toEqual({ value: null, evidence: null });
      expect(disclosure.maxDataRetentionSeconds).toEqual({ value: null, evidence: null });

      if (route.deploymentId === 'atlascloud-us') {
        expect(disclosure.endpointRegion.value).toBe('us');
        expect(disclosure.inferenceScope.value).toBe('regional');
        expect(disclosure.processingRegions.value).toEqual(['US']);
        expect(disclosure.processingRegions.evidence?.source).toMatch(
          /^https:\/\/www\.atlascloud\.ai\//,
        );
      } else {
        expect(disclosure.endpointRegion).toEqual({ value: null, evidence: null });
        expect(disclosure.processingRegions).toEqual({ value: null, evidence: null });
      }
    }
  });

  it('snapshots ATLASCLOUD_API_KEY and maps BYOK connection environments for all 4 Atlas Cloud deployments', () => {
    for (const deployment of atlasDeployments) {
      const snap = snapshotCredentialEnvironment(deployment, {
        ATLASCLOUD_API_KEY: 'ac-managed-key',
        OPENAI_API_KEY: 'unrelated-secret',
      });
      expect(snap).toEqual({ ATLASCLOUD_API_KEY: 'ac-managed-key' });

      const byok = connectionEnvironment(deployment, { apiKey: 'ac-byok-key' });
      expect(byok).toEqual({ ATLASCLOUD_API_KEY: 'ac-byok-key' });
    }
  });

  it('preflights, quotes managed billing, and classifies opaque vs token-settled billing across all 67 routes', () => {
    const adapters = createDefaultAdapters({ env: { ATLASCLOUD_API_KEY: 'ac-test-key' } });
    const adapter = adapters.find((a) => a.id === 'atlascloud')!;
    expect(adapter).toBeDefined();

    const unconfigured = createAtlasCloudAdapter({ env: {} });

    for (const route of atlasRoutes) {
      const deployment = deploymentsById.get(route.deploymentId)!;
      expect(adapter.isConfigured(route, deployment), route.id).toBe(true);
      expect(unconfigured.isConfigured(route, deployment), route.id).toBe(false);

      const expectOpaque = !route.modelId.startsWith('bytedance/seedance-2.');
      expect(isOpaqueBillingRoute(route), `opaque classification for ${route.id}`).toBe(
        expectOpaque,
      );

      for (const operation of route.operations) {
        const input = minimalInputFor(route, operation);
        const parsed = parseGenerationRequest({
          modelId: route.modelId,
          operation,
          routeId: route.id,
          billing: 'managed',
          input,
        });
        expect(
          validateRouteInput(parsed, route),
          `validateRouteInput failed for ${route.id} ${operation}`,
        ).toEqual([]);
        expect(
          adapter.preflight!({ route, deployment, input: parsed }),
          `preflight failed for ${route.id} ${operation}`,
        ).toBeNull();

        const plan = planGeneration(parsed, { executableRouteIds: [route.id] });
        const candidate = plan.candidates.find((c) => c.routeId === route.id)!;
        expect(candidate.executable, `${route.id} ${operation}`).toBe(true);
        expect(candidate.estimatedCostMicros, `${route.id} ${operation}`).toBeGreaterThan(0);

        const fallback = listedPriceFallbackQuote(route, parsed, deployment);
        expect(
          fallback?.amountMicros,
          `fallback quote for ${route.id} ${operation}`,
        ).toBeGreaterThan(0);
      }
    }
  });

  it('enforces route-level input rejections for FLUX 3 Video auto duration, GPT Image masks/dev quality, Seed Audio watermark, and US Seedance draft', () => {
    const fluxVideo = findRoute('atlascloud-undisclosed/bfl-flux-3-video');
    expect(
      validateRouteInput(
        {
          modelId: 'bfl/flux-3-video',
          operation: 'text-to-video',
          input: { prompt: 'Test', duration: 'auto', resolution: '720p' },
        },
        fluxVideo,
      ),
    ).toContainEqual(
      expect.objectContaining({ code: 'unsupported_duration', field: 'input.duration' }),
    );

    const gpt2 = findRoute('atlascloud-undisclosed/openai-gpt-image-2');
    expect(
      validateRouteInput(
        {
          modelId: 'openai/gpt-image-2',
          operation: 'image-edit',
          input: {
            prompt: 'Edit',
            references: [{ type: 'image', asset: { url: TEST_IMAGE_URL } }],
            mask: { url: TEST_MASK_URL },
          },
        },
        gpt2,
      ),
    ).toContainEqual(
      expect.objectContaining({ code: 'unsupported_argument', field: 'input.mask' }),
    );

    const gpt25Dev = findRoute('atlascloud-developer-undisclosed/openai-gpt-image-2.5-sunburst');
    expect(
      validateRouteInput(
        {
          modelId: 'openai/gpt-image-2.5-sunburst',
          operation: 'text-to-image',
          input: { prompt: 'Portrait', quality: 'high' },
        },
        gpt25Dev,
      ),
    ).toContainEqual(expect.objectContaining({ code: 'invalid_value', field: 'input.quality' }));
    expect(
      validateRouteInput(
        {
          modelId: 'openai/gpt-image-2.5-sunburst',
          operation: 'text-to-image',
          input: { prompt: 'Portrait', quality: 'medium' },
        },
        gpt25Dev,
      ),
    ).toEqual([]);

    const seedAudio = findRoute('atlascloud-undisclosed/bytedance-seed-audio-1.5');
    expect(
      validateRouteInput(
        {
          modelId: 'bytedance/seed-audio-1.5',
          operation: 'text-to-speech',
          input: { prompt: 'Hello', watermark: true },
        },
        seedAudio,
      ),
    ).toContainEqual(
      expect.objectContaining({ code: 'unsupported_argument', field: 'input.watermark' }),
    );

    const seedanceUs = findRoute('atlascloud-us/bytedance-seedance-2.5');
    expect(
      validateRouteInput(
        {
          modelId: 'bytedance/seedance-2.5',
          operation: 'text-to-video',
          input: { prompt: 'Waves', draft: true, resolution: '480p', duration: 5 },
        },
        seedanceUs,
      ),
    ).toContainEqual(
      expect.objectContaining({ code: 'unsupported_argument', field: 'input.draft' }),
    );

    const gpt26 = findRoute('atlascloud-undisclosed/openai-gpt-image-2.6-sunburst');
    expect(
      validateRouteInput(
        {
          modelId: 'openai/gpt-image-2.6-sunburst',
          operation: 'text-to-image',
          input: { prompt: 'Poster', resolution: '4K', aspectRatio: '1:1' },
        },
        gpt26,
      ),
    ).toContainEqual(
      expect.objectContaining({ code: 'incompatible_combination', field: 'input.aspectRatio' }),
    );

    const bria = findRoute('atlascloud-undisclosed/bria-remove-background');
    expect(
      validateRouteInput(
        {
          modelId: 'bria/remove-background',
          operation: 'background-remove',
          input: {
            references: [{ type: 'image', asset: { url: TEST_IMAGE_URL } }],
            outputFormat: 'webp',
          },
        },
        bria,
      ),
    ).toContainEqual(
      expect.objectContaining({ code: 'invalid_value', field: 'input.outputFormat' }),
    );
  });
});

describe('Atlas Cloud adapter wire serialization, polling, settlement, and error handling', () => {
  it('executes Seedance 2.5 draft + draft-complete, settles completion_tokens with qualified-actual-usage costEvidence, and supports US-hosted rate', async () => {
    const requests: Array<{ url: string; method: string; auth: string | null; body?: unknown }> =
      [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = init?.method ?? 'GET';
      const headers = new Headers(init?.headers);
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      requests.push({ url, method, auth: headers.get('authorization'), body });

      if (url.endsWith('/model/generateVideo')) {
        const reqBody = body as Record<string, unknown>;
        if (reqBody.draft_id) {
          return jsonResponse({ code: 200, data: { id: 'pred-final-1', status: 'created' } });
        }
        return jsonResponse({ code: 200, data: { id: 'pred-draft-1', status: 'created' } });
      }
      if (url.endsWith('/model/prediction/pred-draft-1')) {
        return jsonResponse({
          code: 200,
          data: {
            id: 'pred-draft-1',
            status: 'completed',
            outputs: ['https://cdn.atlascloud.ai/outputs/draft.mp4'],
            usage: { completion_tokens: 185_000 },
          },
        });
      }
      if (url.endsWith('/model/prediction/pred-final-1')) {
        return jsonResponse({
          code: 200,
          data: {
            id: 'pred-final-1',
            status: 'completed',
            outputs: ['https://cdn.atlascloud.ai/outputs/final-1080p.mp4'],
            completion_tokens: 600_000,
          },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const adapter = createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-secret' },
      fetch: mockFetch,
    });

    // 1. Seedance 2.5 draft submission + poll
    const draftCtx = makeContext(
      'atlascloud-undisclosed/bytedance-seedance-2.5',
      'text-to-video',
      {
        prompt: 'Golden sunrise over misty mountains',
        resolution: '480p',
        duration: 5,
        draft: true,
      },
      {
        costEvidenceScope: {
          workspaceId: 'ws-1',
          jobId: 'job-1',
          attemptId: 'att-1',
          providerId: 'atlascloud',
          deploymentId: 'atlascloud-undisclosed',
          routeId: 'atlascloud-undisclosed/bytedance-seedance-2.5',
          credentialIdentity: 'managed:atlascloud',
          upstreamReference: 'pred-draft-1',
        },
      },
    );
    const submitted = await adapter.submit(draftCtx);
    expect(submitted).toEqual({ upstreamId: 'pred-draft-1' });
    expect(requests[0]!.url).toBe('https://api.atlascloud.ai/api/v1/model/generateVideo');
    expect(requests[0]!.auth).toBe('Bearer ac-secret');
    expect(requests[0]!.body).toMatchObject({
      model: 'bytedance/seedance-2.5/text-to-video',
      draft: true,
      resolution: '480p',
      duration: 5,
    });

    const draftPoll = await adapter.poll({ ...draftCtx, upstreamId: 'pred-draft-1' });
    expect(draftPoll.status).toBe('succeeded');
    expect(draftPoll.providerDraftId).toBe('pred-draft-1');
    const rate480 = atlasCloudSeedanceTokenRateNano(
      'bytedance/seedance-2.5',
      'atlascloud-undisclosed',
      '480p',
      false,
    )!;
    const expectedDraftMicros = Number((185_000n * rate480 + 999n) / 1_000n);
    expect(draftPoll.billedCostMicros).toBe(expectedDraftMicros);
    expect(draftPoll.costEvidence?.evidence.basis).toBe('qualified-actual-usage');
    expect(draftPoll.costEvidence?.evidence.complete).toBe(true);
    expect(draftPoll.costEvidence?.evidence.lines).toEqual([
      { quantity: 185_000, unitRateMicros: Number(rate480), ratePerUnits: 1_000 },
    ]);

    // 2. Seedance 2.5 draft-complete finalization
    const completeCtx = makeContext(
      'atlascloud-undisclosed/bytedance-seedance-2.5',
      'text-to-video',
      { draftJobId: '00000000-0000-4000-8000-000000000001', resolution: '1080p' },
      { previousUpstreamId: 'pred-draft-1' },
    );
    const completedSub = await adapter.submit(completeCtx);
    expect(completedSub).toEqual({ upstreamId: 'pred-final-1' });
    expect(requests[2]!.body).toMatchObject({
      model: 'bytedance/seedance-2.5/draft-complete',
      draft_id: 'pred-draft-1',
      resolution: '1080p',
    });

    const finalPoll = await adapter.poll({ ...completeCtx, upstreamId: 'pred-final-1' });
    expect(finalPoll.status).toBe('succeeded');
    const rate1080 = atlasCloudSeedanceTokenRateNano(
      'bytedance/seedance-2.5',
      'atlascloud-undisclosed',
      '1080p',
      false,
    )!;
    expect(finalPoll.billedCostMicros).toBe(Number((600_000n * rate1080 + 999n) / 1_000n));

    // 3. US-hosted Seedance 2.5 token rate verification ($19.26/1M 720p, $21.186/1M 1080p, $11.52/1M with video)
    expect(
      atlasCloudSeedanceTokenRateNano('bytedance/seedance-2.5', 'atlascloud-us', '720p', false),
    ).toBe(19_260n);
    expect(
      atlasCloudSeedanceTokenRateNano('bytedance/seedance-2.5', 'atlascloud-us', '1080p', false),
    ).toBe(21_186n);
    expect(
      atlasCloudSeedanceTokenRateNano('bytedance/seedance-2.5', 'atlascloud-us', '720p', true),
    ).toBe(11_520n);
  });

  it('serializes dynamic video wire payloads across Seedance 1.0 Pro, Kling 4.0 elements, Wan 3.0 refers, MiniMax H3, FLUX 3 FLF2V, and Grok 1.5 Lite', async () => {
    const captured: Array<{ url: string; body: Record<string, unknown> }> = [];
    const adapter = createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      fetch: async (input, init) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        captured.push({ url, body: JSON.parse(String(init?.body)) });
        return jsonResponse({ code: 200, data: { id: `pred-${captured.length}` } });
      },
    });

    // Seedance 1.0 Pro dynamic resolution endpoint
    await adapter.submit(
      makeContext('atlascloud-undisclosed/bytedance-seedance-1.0-pro', 'text-to-video', {
        prompt: 'Ocean waves',
        resolution: '1080p',
        duration: 5,
      }),
    );
    expect(captured.at(-1)!.body.model).toBe('bytedance/seedance-v1-pro-t2v-1080p');

    // Kling 4.0 reference-to-video with inline elements
    await adapter.submit(
      makeContext('atlascloud-undisclosed/kling-kling-4.0', 'reference-to-video', {
        prompt: '<<<element_1>>> walks through Tokyo at night',
        resolution: '1080p',
        duration: 5,
        elements: [
          {
            id: 'hero',
            description: 'Main character',
            images: [{ url: TEST_IMAGE_URL }, { url: TEST_IMAGE_2_URL }],
          },
        ],
      }),
    );
    expect(captured.at(-1)!.body).toMatchObject({
      model: 'kwaivgi/kling-v4.0/reference-to-video',
      elements: [
        expect.objectContaining({
          element_name: 'hero',
          reference_type: 'image_refer',
        }),
      ],
    });

    // Wan 3.0 reference-to-video -> refers
    await adapter.submit(
      makeContext('atlascloud-undisclosed/alibaba-wan-3.0', 'reference-to-video', {
        prompt: 'Subject @Image1 dancing',
        resolution: '720p',
        duration: 5,
        references: [{ type: 'image', asset: { url: TEST_IMAGE_URL } }],
      }),
    );
    expect(captured.at(-1)!.body).toMatchObject({
      model: 'alibaba/wan-3.0/reference-to-video',
      refers: [{ type: 'image', url: TEST_IMAGE_URL }],
    });

    // MiniMax H3 uppercase resolution + enable_prompt_expansion
    await adapter.submit(
      makeContext('atlascloud-undisclosed/minimax-h3', 'text-to-video', {
        prompt: 'Rainy street',
        resolution: '768p',
        duration: 6,
        promptExpansion: true,
      }),
    );
    expect(captured.at(-1)!.body).toMatchObject({
      model: 'minimax/h3/text-to-video',
      resolution: '768P',
      prompt_expansion: true,
    });

    // BFL FLUX 3 Video switches to first-last-frame-to-video when lastFrame is supplied
    await adapter.submit(
      makeContext('atlascloud-undisclosed/bfl-flux-3-video', 'image-to-video', {
        prompt: 'Smooth transition',
        resolution: '720p',
        duration: 5,
        firstFrame: { url: TEST_IMAGE_URL },
        lastFrame: { url: TEST_IMAGE_2_URL },
      }),
    );
    expect(captured.at(-1)!.body).toMatchObject({
      model: 'black-forest-labs/flux-3/first-last-frame-to-video',
      start_image_url: TEST_IMAGE_URL,
      end_image_url: TEST_IMAGE_2_URL,
    });

    // Grok Imagine Video 1.5 Lite I2V uses `image`
    await adapter.submit(
      makeContext('atlascloud-undisclosed/xai-grok-imagine-video-1.5-lite', 'image-to-video', {
        prompt: 'Gentle zoom in',
        resolution: '720p',
        duration: 6,
        firstFrame: { url: TEST_IMAGE_URL },
      }),
    );
    expect(captured.at(-1)!.body).toMatchObject({
      model: 'xai/grok-imagine-video-v1.5-lite/image-to-video',
      image: TEST_IMAGE_URL,
    });
  });

  it('serializes image and audio payloads across GPT Image dev, Nano Banana 3/Ultra, Grok Image 2.0, Seedream sequential batch, and ElevenLabs preset voices', async () => {
    const captured: Array<{ url: string; body: Record<string, unknown> }> = [];
    const adapter = createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      fetch: async (input, init) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        captured.push({ url, body: JSON.parse(String(init?.body)) });
        return jsonResponse({ code: 200, data: { id: `pred-${captured.length}` } });
      },
    });

    // Nano Banana 3 edit with mask & grounding
    await adapter.submit(
      makeContext('atlascloud-undisclosed/google-nano-banana-3', 'image-edit', {
        prompt: 'Update layout',
        resolution: '2K',
        mask: { url: TEST_MASK_URL },
        grounding: 'web',
        references: [{ type: 'image', asset: { url: TEST_IMAGE_URL } }],
      }),
    );
    expect(captured.at(-1)!.url).toBe('https://api.atlascloud.ai/api/v1/model/generateImage');
    expect(captured.at(-1)!.body).toMatchObject({
      model: 'google/nano-banana-3/edit',
      resolution: '2k',
      mask_image: TEST_MASK_URL,
      enable_web_search: 'web',
    });

    // Nano Banana 3 edit with document reference (without mask)
    await adapter.submit(
      makeContext('atlascloud-undisclosed/google-nano-banana-3', 'image-edit', {
        prompt: 'Render the specification diagram',
        resolution: '2K',
        references: [
          { type: 'image', asset: { url: TEST_IMAGE_URL } },
          { type: 'document', asset: { url: TEST_DOC_URL } },
        ],
      }),
    );
    expect(captured.at(-1)!.body).toMatchObject({
      model: 'google/nano-banana-3/reference-to-image',
      reference_documents: [TEST_DOC_URL],
    });

    // Nano Banana 3 upscale
    await adapter.submit(
      makeContext('atlascloud-undisclosed/google-nano-banana-3', 'image-upscale', {
        resolution: '4K',
        references: [{ type: 'image', asset: { url: TEST_IMAGE_URL } }],
      }),
    );
    expect(captured.at(-1)!.body).toMatchObject({
      model: 'google/nano-banana-3/upscale',
      resolution: '4k',
      reference_images: [TEST_IMAGE_URL],
    });

    // Nano Banana Pro Ultra (4K)
    await adapter.submit(
      makeContext('atlascloud-ultra-undisclosed/google-nano-banana-pro', 'text-to-image', {
        prompt: 'Macro botanical photograph',
        resolution: '4K',
      }),
    );
    expect(captured.at(-1)!.body).toMatchObject({
      model: 'google/nano-banana-pro/text-to-image-ultra',
      resolution: '4k',
    });

    // Grok Imagine Image 2.0: quality omitted -> low; quality="auto" -> medium
    await adapter.submit(
      makeContext('atlascloud-undisclosed/xai-grok-imagine-image-2.0', 'text-to-image', {
        prompt: 'Desert dunes',
        resolution: '1K',
      }),
    );
    expect(captured.at(-1)!.body).toMatchObject({
      model: 'xai/grok-imagine-image-2.0/text-to-image',
      quality: 'low',
    });

    await adapter.submit(
      makeContext('atlascloud-developer-undisclosed/xai-grok-imagine-image-2.0', 'text-to-image', {
        prompt: 'Desert dunes',
        resolution: '2K',
        quality: 'auto',
      }),
    );
    expect(captured.at(-1)!.body).toMatchObject({
      model: 'xai/grok-imagine-image-2.0-developer/text-to-image',
      quality: 'medium',
      resolution: '2k',
    });

    // Seedream 5.0 Lite sequential batch when count > 1
    await adapter.submit(
      makeContext('atlascloud-undisclosed/bytedance-seedream-5.0-lite', 'text-to-image', {
        prompt: 'Storyboard frames',
        resolution: '2K',
        count: 3,
      }),
    );
    expect(captured.at(-1)!.body).toMatchObject({
      model: 'bytedance/seedream-v5.0-lite/sequential',
      max_images: 3,
    });

    // Seed Audio 1.5 audio reference cloning
    await adapter.submit(
      makeContext('atlascloud-undisclosed/bytedance-seed-audio-1.5', 'text-to-speech', {
        prompt: 'Welcome to OpenGen.',
        references: [{ type: 'audio', asset: { url: TEST_AUDIO_URL } }],
        outputFormat: 'mp3',
      }),
    );
    expect(captured.at(-1)!.url).toBe('https://api.atlascloud.ai/api/v1/model/generateAudio');
    expect(captured.at(-1)!.body).toMatchObject({
      model: 'bytedance/seed-audio-1.5/text-to-audio',
      reference_audios: [TEST_AUDIO_URL],
    });

    // ElevenLabs v4 normalizes preset voice name & ElevenLabs v3 resolves preset voice ID
    await adapter.submit(
      makeContext('atlascloud-undisclosed/elevenlabs-eleven-v4', 'text-to-speech', {
        prompt: 'Clear studio narration.',
        voice: 'george',
      }),
    );
    expect(captured.at(-1)!.body).toMatchObject({
      model: 'elevenlabs/v4/text-to-speech',
      voice: 'George',
    });

    await adapter.submit(
      makeContext('atlascloud-undisclosed/elevenlabs-eleven-v3', 'text-to-speech', {
        prompt: 'Clear studio narration.',
        voice: 'Sarah',
      }),
    );
    expect(captured.at(-1)!.body).toMatchObject({
      model: 'elevenlabs/v3/text-to-speech',
      voice: 'EXAVITQu4vr4xnSDxMaL',
    });

    // Rejects unknown non-preset voice on ElevenLabs Atlas Cloud routes
    expect(
      adapter.preflight!(
        makeContext('atlascloud-undisclosed/elevenlabs-eleven-v4', 'text-to-speech', {
          prompt: 'Test',
          voice: 'custom-cloned-voice-xyz',
        }),
      ),
    ).toMatch(/preset/i);
  });

  it('classifies HTTP 4xx as SubmissionRejected, HTTP 5xx as SubmissionUnknown, moderation code 1039 as policy failure, and queued/processing as running', async () => {
    const adapter4xx = createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      fetch: async () => jsonResponse({ code: 400, message: 'Bad parameter' }, 400),
    });
    await expect(
      adapter4xx.submit(
        makeContext('atlascloud-undisclosed/bfl-flux-3-image', 'text-to-image', {
          prompt: 'A red apple',
          resolution: '1K',
        }),
      ),
    ).rejects.toBeInstanceOf(SubmissionRejected);

    const adapter5xx = createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      fetch: async () => jsonResponse({ code: 503, message: 'Upstream busy' }, 503),
    });
    await expect(
      adapter5xx.submit(
        makeContext('atlascloud-undisclosed/bfl-flux-3-image', 'text-to-image', {
          prompt: 'A red apple',
          resolution: '1K',
        }),
      ),
    ).rejects.toBeInstanceOf(SubmissionUnknown);

    const adapterMod = createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      fetch: async () =>
        jsonResponse({
          code: 200,
          data: { id: 'pred-mod', status: 'failed', error_code: 1039, error: 'Safety filter' },
        }),
    });
    const modPoll = await adapterMod.poll({
      ...makeContext('atlascloud-undisclosed/bfl-flux-3-image', 'text-to-image', {
        prompt: 'Test',
        resolution: '1K',
      }),
      upstreamId: 'pred-mod',
    });
    expect(modPoll).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      billedCostMicros: null,
    });

    const adapterPending = createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      fetch: async () =>
        jsonResponse({ code: 200, data: { id: 'pred-run', status: 'processing' } }),
    });
    const pendingPoll = await adapterPending.poll({
      ...makeContext('atlascloud-undisclosed/bfl-flux-3-image', 'text-to-image', {
        prompt: 'Test',
        resolution: '1K',
      }),
      upstreamId: 'pred-run',
    });
    expect(pendingPoll.status).toBe('running');
  });
});
