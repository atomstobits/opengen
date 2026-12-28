import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  atlasCloudSeedanceTokenRateNano,
  boundedManagedRouteQuote,
  catalog,
  getRoutePrivacyDisclosure,
  planGeneration,
  resolveAtlasCloudGptImage25DeveloperTier,
  resolveAtlasCloudGptImageSize,
  validateCatalog,
  validateManagedBillingCoverage,
} from '@media-router/catalog';
import type { GenerateInput, Operation, Route } from '@media-router/contracts';
import {
  generationRequestDefaults,
  getGenerationDefinition,
  parseGenerationRequest,
  validateRouteInput,
} from '@media-router/contracts/generation';
import {
  createEngine,
  inspectAudioDurationSeconds,
  type EngineCommercialHooks,
} from '@media-router/engine';
import {
  SubmissionRejected,
  SubmissionUnknown,
  type AdapterContext,
} from '../packages/engine/src/adapters.js';
import {
  connectionEnvironment,
  snapshotCredentialEnvironment,
} from '../packages/engine/src/attempt-credentials.js';
import {
  createAtlasCloudAdapter,
  parseAtlasCloudPriceMicros,
} from '../packages/engine/src/atlascloud.js';
import {
  isOpaqueBillingRoute,
  listedPriceFallbackQuote,
  opaquePublishedTariffQuote,
  publishedTariffQuote,
} from '../packages/engine/src/opaque-tariff.js';
import { createDefaultAdapters } from '../packages/engine/src/providers.js';
import { isolatedEngineDatabase, workUntilJob } from './helpers/isolated-engine.js';
import {
  privateInputBytesFixture,
  privateReadyInputFixture,
  privateStorageFixture,
} from './helpers/private-storage.js';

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

import { isAudioTask, audioTaskExample } from '@media-router/contracts';
import { keepOpen } from './helpers/keep-open';

keepOpen();

function minimalInputFor(route: Route, operation: Operation): GenerateInput['input'] {
  if (isAudioTask(operation)) {
    const example = audioTaskExample(operation);
    return {
      ...example,
      references: example.references?.map((r) => ({
        ...r,
        asset: { url: 'https://example.com/ref.' + (r.type === 'audio' ? 'mp3' : 'png') },
      })),
    };
  }
  const def = getGenerationDefinition(route.modelId, operation)!;
  const input: GenerateInput['input'] = {
    ...generationRequestDefaults(def),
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
  if (route.operationCapabilities?.[operation]?.durations !== undefined && routeDurs.length === 0) {
    delete input.duration;
  } else if (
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

    const LIVE_VERIFIED_ATLAS_ROUTE_IDS = new Set([
      'atlascloud-undisclosed/bytedance-seedream-5.0-flash',
      'atlascloud-developer-undisclosed/google-nano-banana-2.1',
      'atlascloud-ultra-undisclosed/google-nano-banana-pro',
      'atlascloud-undisclosed/xai-grok-tts',
      'atlascloud-undisclosed/bytedance-seed-audio-1.5',
      'atlascloud-developer-undisclosed/xai-grok-imagine-video-1.5-lite',
      'atlascloud-us/bytedance-seedance-2.0',
    ]);
    expect(atlasRoutes.filter((r) => r.status === 'live-verified')).toHaveLength(7);
    expect(atlasRoutes.filter((r) => r.status === 'documented')).toHaveLength(60);

    for (const route of atlasRoutes) {
      if (LIVE_VERIFIED_ATLAS_ROUTE_IDS.has(route.id)) {
        expect(route.status).toBe('live-verified');
        expect(route.liveVerification?.checkedAt).toBe('2026-12-17');
      } else {
        expect(route.status).toBe('documented');
        expect(route.liveVerification).toBeUndefined();
      }
      expect(route.fidelity).toBe('unknown');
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
        expect(disclosure.endpointRegion).toEqual({ value: null, evidence: null });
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

        const atlasSeedanceTokenOnly =
          route.modelId.startsWith('bytedance/seedance-2.') &&
          (typeof parsed.input.duration !== 'number' ||
            operation === 'video-edit' ||
            Boolean(parsed.input.draftJobId));
        const requiresMeasuredMedia =
          route.modelId === 'bytedance/seed-audio-1.5' ||
          operation === 'video-edit' ||
          operation === 'video-extend' ||
          (input.references as Array<{ type: string }> | undefined)?.some(
            (r) => r.type === 'video',
          ) === true;
        const fallback = listedPriceFallbackQuote(
          route,
          parsed,
          deployment,
          requiresMeasuredMedia
            ? {
                inputMedia: {
                  sourceVideoDurationSeconds: 5,
                  sourceVideoDimensions: { width: 1280, height: 720 },
                  referenceVideoDurationsSeconds: [5],
                  deliveredOutputDurationSeconds: 10,
                  deliveredOutputVideoDimensions: { width: 1280, height: 720 },
                },
              }
            : undefined,
        );
        if (atlasSeedanceTokenOnly) {
          expect(
            fallback,
            `Atlas Seedance token-only fallback must fail closed for ${route.id} ${operation}`,
          ).toBeNull();
        } else {
          expect(
            fallback?.amountMicros,
            `fallback quote for ${route.id} ${operation}`,
          ).toBeGreaterThan(0);
        }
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

    // 2. Seedance 2.5 draft-complete finalization (text-only draft -> $14.345/1M)
    const completeCtx = makeContext(
      'atlascloud-undisclosed/bytedance-seedance-2.5',
      'text-to-video',
      { draftJobId: '00000000-0000-4000-8000-000000000001', resolution: '1080p' },
      { previousUpstreamId: 'pred-draft-1', draftHasVideoInput: false },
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

    // 2b. Seedance 2.5 draft-complete finalizing a video-input draft uses $7.80/1M (7,800 nano/token),
    // and fails closed to billedCostMicros: null when draftHasVideoInput is omitted.
    const videoDraftCompleteCtx = makeContext(
      'atlascloud-undisclosed/bytedance-seedance-2.5',
      'reference-to-video',
      { draftJobId: '00000000-0000-4000-8000-000000000002', resolution: '1080p' },
      {
        previousUpstreamId: 'pred-draft-vid-1',
        draftHasVideoInput: true,
        costEvidenceScope: {
          workspaceId: 'ws-1',
          jobId: 'job-final-vid',
          attemptId: 'att-final-vid',
          providerId: 'atlascloud',
          deploymentId: 'atlascloud-undisclosed',
          routeId: 'atlascloud-undisclosed/bytedance-seedance-2.5',
          credentialIdentity: 'managed:atlascloud',
          upstreamReference: 'pred-final-1',
        },
      },
    );
    const videoFinalPoll = await adapter.poll({
      ...videoDraftCompleteCtx,
      upstreamId: 'pred-final-1',
    });
    expect(videoFinalPoll.status).toBe('succeeded');
    expect(videoFinalPoll.billedCostMicros).toBe(Number((600_000n * 8_580n + 999n) / 1_000n));
    expect(videoFinalPoll.costEvidence?.evidence.lines).toEqual([
      { quantity: 600_000, unitRateMicros: 8_580, ratePerUnits: 1_000 },
    ]);

    const unknownDraftPoll = await adapter.poll({
      ...makeContext(
        'atlascloud-undisclosed/bytedance-seedance-2.5',
        'reference-to-video',
        { draftJobId: '00000000-0000-4000-8000-000000000002', resolution: '1080p' },
        { previousUpstreamId: 'pred-draft-vid-1' },
      ),
      upstreamId: 'pred-final-1',
    });
    expect(unknownDraftPoll.status).toBe('succeeded');
    expect(unknownDraftPoll.billedCostMicros).toBeNull();
    expect(unknownDraftPoll.costEvidence).toBeUndefined();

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
      // A black and white mask of two pixels, which is sent as it is.
      readAsset: async () => ({
        bytes: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAAAAADRSSBWAAAAC0lEQVR42mNg+A8AAQIBANEay48AAAAASUVORK5CYII=',
          'base64',
        ),
        mediaType: 'image/png',
      }),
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
        grounding: true,
        references: [{ type: 'image', asset: { url: TEST_IMAGE_URL } }],
      }),
    );
    expect(captured.at(-1)!.url).toBe('https://api.atlascloud.ai/api/v1/model/generateImage');
    expect(captured.at(-1)!.body).toMatchObject({
      model: 'google/nano-banana-3/edit',
      resolution: '2k',
      mask_image: TEST_MASK_URL,
      enable_web_search: true,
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

    // ElevenLabs v4 gets the current name of a voice & ElevenLabs v3 its current ID
    await adapter.submit(
      makeContext('atlascloud-undisclosed/elevenlabs-eleven-v4', 'text-to-speech', {
        prompt: 'Clear studio narration.',
        voice: 'george',
      }),
    );
    expect(captured.at(-1)!.body).toMatchObject({
      model: 'elevenlabs/v4/text-to-speech',
      voice: 'Eldrin',
    });

    await adapter.submit(
      makeContext('atlascloud-undisclosed/elevenlabs-eleven-v3', 'text-to-speech', {
        prompt: 'Clear studio narration.',
        voice: 'Sarah',
      }),
    );
    expect(captured.at(-1)!.body).toMatchObject({
      model: 'elevenlabs/v3/text-to-speech',
      voice: 'OZ0L6eISlOejga3XjDFt',
    });

    // Rejects unknown non-preset voice on ElevenLabs Atlas Cloud routes
    expect(
      adapter.preflight!(
        makeContext('atlascloud-undisclosed/elevenlabs-eleven-v4', 'text-to-speech', {
          prompt: 'Test',
          voice: 'custom-cloned-voice-xyz',
        }),
      ),
    ).toMatch(/does not have the voice custom-cloned-voice-xyz/);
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
      billedCostMicros: 0,
      supplierCostMicros: 0,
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

  it('aligns GPT Image 2.5 Developer reservation and settlement with resolved output pixels (2K 4:3/3:4 -> $0.08, auto -> $0.08 ceiling)', () => {
    for (const modelId of [
      'openai/gpt-image-2.5-sunburst',
      'openai/gpt-image-2.5-flare',
    ] as const) {
      const route = findRoute(`atlascloud-developer-undisclosed/${modelId.replace('/', '-')}`);

      // 2K 4:3 (2880x2160 = 6.22 MP > 5 MP) and 3:4 (2160x2880) reserve and settle at $0.08 (4K tier)
      for (const ratio of ['4:3', '3:4'] as const) {
        const parsed = parseGenerationRequest({
          modelId,
          operation: 'text-to-image',
          routeId: route.id,
          billing: 'managed',
          input: { prompt: 'Studio ceramic', resolution: '2K', aspectRatio: ratio },
        });
        const plan = planGeneration(parsed, { executableRouteIds: [route.id] });
        expect(plan.candidates[0]?.estimatedCostMicros, `${modelId} 2K ${ratio} estimate`).toBe(
          80_000,
        );
        expect(plan.reservationMicros, `${modelId} 2K ${ratio} reserve`).toBe(80_000);
        expect(publishedTariffQuote(route, parsed)?.amountMicros).toBe(80_000);
        expect(opaquePublishedTariffQuote(route, parsed)?.amountMicros).toBe(80_000);
      }

      // 2K 16:9 (2048x1152 = 2.36 MP <= 5 MP) stays in the $0.05 2K tier
      const parsed169 = parseGenerationRequest({
        modelId,
        operation: 'text-to-image',
        routeId: route.id,
        billing: 'managed',
        input: { prompt: 'Studio ceramic', resolution: '2K', aspectRatio: '16:9' },
      });
      expect(
        planGeneration(parsed169, { executableRouteIds: [route.id] }).candidates[0]
          ?.estimatedCostMicros,
      ).toBe(50_000);
      expect(publishedTariffQuote(route, parsed169)?.amountMicros).toBe(50_000);

      // Defense-in-depth: dynamic aspectRatio ('auto'/'source') classifies as 4K ceiling (dynamic: true)
      expect(
        resolveAtlasCloudGptImage25DeveloperTier({ resolution: '1K', aspectRatio: 'auto' }),
      ).toEqual({ tier: '4K', dynamic: true });
      const rawAuto: GenerateInput = {
        modelId,
        operation: 'text-to-image',
        routeId: route.id,
        billing: 'managed',
        input: { prompt: 'Studio ceramic', resolution: '1K', aspectRatio: 'auto' },
      };
      expect(publishedTariffQuote(route, rawAuto)).toBeNull();
      expect(opaquePublishedTariffQuote(route, rawAuto)).toBeNull();

      // Explicit size 2880x2160 reserves and settles at $0.08
      const parsedExplicit = parseGenerationRequest({
        modelId,
        operation: 'image-edit',
        routeId: route.id,
        billing: 'managed',
        input: {
          prompt: 'Relight ceramic',
          references: [{ type: 'image', asset: { url: TEST_IMAGE_URL } }],
          size: { width: 2880, height: 2160 },
        },
      });
      expect(
        planGeneration(parsedExplicit, { executableRouteIds: [route.id] }).candidates[0]
          ?.estimatedCostMicros,
      ).toBe(80_000);
      expect(opaquePublishedTariffQuote(route, parsedExplicit)?.amountMicros).toBe(80_000);
    }
  });

  it('honors MiniMax H3 Image aspect ratios, adaptive auto sizing, pixel surcharges, and explicit rejections', async () => {
    const captured: Array<Record<string, unknown>> = [];
    const adapter = createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      fetch: async (_input, init) => {
        captured.push(JSON.parse(String(init?.body)));
        return jsonResponse({ code: 200, data: { id: `mm-${captured.length}` } });
      },
    });

    // 2K 16:9 -> 2720*1536, 2K 4:3 -> 2368*1760, 4K 16:9 -> 5472*3072
    await adapter.submit(
      makeContext('atlascloud-undisclosed/minimax-h3-image', 'text-to-image', {
        prompt: 'Wide landscape',
        resolution: '2K',
        aspectRatio: '16:9',
      }),
    );
    expect(captured[0]).toMatchObject({ size: '2720*1536' });

    await adapter.submit(
      makeContext('atlascloud-undisclosed/minimax-h3-image-highspeed', 'text-to-image', {
        prompt: 'Classic portrait',
        resolution: '2K',
        aspectRatio: '4:3',
      }),
    );
    expect(captured[1]).toMatchObject({ size: '2368*1760' });

    await adapter.submit(
      makeContext('atlascloud-developer-undisclosed/minimax-h3-image', 'text-to-image', {
        prompt: 'Ultra wide',
        resolution: '4K',
        aspectRatio: '16:9',
      }),
    );
    expect(captured[2]).toMatchObject({ size: '5472*3072' });

    // Edit with aspectRatio 'source' at 4K preserves adaptive framing via size: 'auto'
    await adapter.submit(
      makeContext('atlascloud-undisclosed/minimax-h3-image', 'image-edit', {
        prompt: 'Add dramatic sunset light',
        references: [{ type: 'image', asset: { url: TEST_IMAGE_URL } }],
        resolution: '4K',
        aspectRatio: 'source',
      }),
    );
    expect(captured[3]).toMatchObject({ size: 'auto' });

    // Managed quote for 2K 21:9 (3136*1344 = 4,214,784 px > 2048*2048) includes extra-MP surcharge,
    // and edit with 4K aspectRatio: 'source' reserves conservatively up to the 20 MP 'auto' ceiling.
    const stdRoute = findRoute('atlascloud-undisclosed/minimax-h3-image');
    const qSquare2k = planGeneration(
      parseGenerationRequest({
        modelId: 'minimax/h3-image',
        operation: 'text-to-image',
        routeId: stdRoute.id,
        billing: 'managed',
        input: { prompt: 'Test', resolution: '2K', aspectRatio: '1:1' },
      }),
      { executableRouteIds: [stdRoute.id] },
    );
    const qUltraWide2k = planGeneration(
      parseGenerationRequest({
        modelId: 'minimax/h3-image',
        operation: 'text-to-image',
        routeId: stdRoute.id,
        billing: 'managed',
        input: { prompt: 'Test', resolution: '2K', aspectRatio: '21:9' },
      }),
      { executableRouteIds: [stdRoute.id] },
    );
    expect(qUltraWide2k.reservationMicros!).toBeGreaterThan(qSquare2k.reservationMicros!);

    const qAutoEdit = planGeneration(
      parseGenerationRequest({
        modelId: 'minimax/h3-image',
        operation: 'image-edit',
        routeId: stdRoute.id,
        billing: 'managed',
        input: {
          prompt: 'Test',
          references: [{ type: 'image', asset: { url: TEST_IMAGE_URL } }],
          resolution: '4K',
          aspectRatio: 'source',
        },
      }),
      { executableRouteIds: [stdRoute.id] },
    );
    expect(qAutoEdit.reservationMicros!).toBeGreaterThan(
      qAutoEdit.candidates[0]!.estimatedCostMicros!,
    );

    // Explicit rejections for unsupported auto/resolution/developer combinations
    expect(
      validateRouteInput(
        {
          modelId: 'minimax/h3-image',
          operation: 'text-to-image',
          input: { prompt: 'Test', resolution: '2K', aspectRatio: 'auto' },
        },
        stdRoute,
      ),
    ).toContainEqual(
      expect.objectContaining({ code: 'incompatible_combination', field: 'input.aspectRatio' }),
    );

    const devRoute = findRoute('atlascloud-developer-undisclosed/minimax-h3-image');
    expect(
      validateRouteInput(
        {
          modelId: 'minimax/h3-image',
          operation: 'text-to-image',
          input: { prompt: 'Test', aspectRatio: 'auto' },
        },
        devRoute,
      ),
    ).toContainEqual(
      expect.objectContaining({ code: 'unsupported_aspect_ratio', field: 'input.aspectRatio' }),
    );
    expect(
      validateRouteInput(
        {
          modelId: 'minimax/h3-image',
          operation: 'text-to-image',
          input: { prompt: 'Test', size: { width: 1000, height: 1000 } },
        },
        devRoute,
      ),
    ).toContainEqual(expect.objectContaining({ code: 'invalid_value', field: 'input.size' }));

    // Omitted outputFormat defaults to JPEG on Atlas Cloud MiniMax H3 Image, so outputCompression
    // without outputFormat must retain managed-billing parity while explicit png+outputCompression is rejected.
    for (const route of [
      stdRoute,
      findRoute('atlascloud-undisclosed/minimax-h3-image-highspeed'),
      devRoute,
    ]) {
      const compressedDefaultReq = parseGenerationRequest({
        modelId: route.modelId,
        operation: 'text-to-image',
        routeId: route.id,
        billing: 'managed',
        input: { prompt: 'Studio ceramic cup', outputCompression: 80 },
      });
      expect(validateRouteInput(compressedDefaultReq, route)).toEqual([]);
      const compressedPlan = planGeneration(compressedDefaultReq, {
        executableRouteIds: [route.id],
      });
      expect(compressedPlan.selectedRouteId).toBe(route.id);
      expect(compressedPlan.reservationMicros).toBeGreaterThan(0);
      await adapter.submit(
        makeContext(route.id, 'text-to-image', {
          prompt: 'Studio ceramic cup',
          outputCompression: 80,
        }),
      );
      expect(captured.at(-1)).toMatchObject({
        output_format: 'jpeg',
        output_compression: 80,
      });

      const pngCompressedReq = parseGenerationRequest({
        modelId: route.modelId,
        operation: 'text-to-image',
        routeId: route.id,
        billing: 'managed',
        input: { prompt: 'Studio ceramic cup', outputFormat: 'png', outputCompression: 80 },
      });
      expect(validateRouteInput(pngCompressedReq, route)).toContainEqual(
        expect.objectContaining({
          code: 'incompatible_combination',
          field: 'input.outputCompression',
        }),
      );
      expect(boundedManagedRouteQuote(route, pngCompressedReq)).toBeNull();
    }
  });

  it('settles Seed Audio 1.5 against delivered duration across Atlas Cloud, BytePlus, and fal (never 6-minute ceiling)', () => {
    for (const [routeId, expectedCeiling, expected10s] of [
      ['atlascloud-undisclosed/bytedance-seed-audio-1.5', 1_152_000, 32_000],
      ['byteplus-modelark-ap-southeast-1/bytedance-seed-audio-1.5', 900_000, 25_000],
      ['fal-undisclosed/bytedance-seed-audio-1.5', 900_000, 25_000],
    ] as const) {
      const route = findRoute(routeId);
      const deployment = deploymentsById.get(route.deploymentId)!;
      const req = parseGenerationRequest({
        modelId: 'bytedance/seed-audio-1.5',
        operation: 'text-to-speech',
        routeId: route.id,
        billing: 'managed',
        input: { prompt: 'Short studio voiceover line.' },
      });
      // Admission still reserves the conservative 6-minute ceiling
      expect(planGeneration(req, { executableRouteIds: [route.id] }).reservationMicros).toBe(
        expectedCeiling,
      );
      // Without delivered audio duration, neither fee-bearing nor non-fee fallback settles at the ceiling
      expect(opaquePublishedTariffQuote(route, req)).toBeNull();
      expect(listedPriceFallbackQuote(route, req, deployment)).toBeNull();
      // With verified 10-second delivered audio duration, opaque routes (Atlas Cloud, fal) settle via
      // opaquePublishedTariffQuote and all three routes (including BytePlus) settle via listedPriceFallbackQuote
      const delivered = { inputMedia: { deliveredOutputDurationSeconds: 10 } };
      if (isOpaqueBillingRoute(route)) {
        expect(opaquePublishedTariffQuote(route, req, delivered)).toMatchObject({
          amountMicros: expected10s,
          quantity: 10,
        });
      } else {
        expect(opaquePublishedTariffQuote(route, req, delivered)).toBeNull();
      }
      expect(listedPriceFallbackQuote(route, req, deployment, delivered)).toMatchObject({
        kind: 'published-tariff',
        amountMicros: expected10s,
      });
    }
  });

  it('derives Gemini Omni video-edit pricing from source dimensions, rejects resolution overrides, and keeps duration padding out of settlement', () => {
    for (const [routeId, modelId, rate4k, rate720, sourceRate] of [
      [
        'atlascloud-undisclosed/google-gemini-omni-1.1-flash',
        'google/gemini-omni-1.1-flash',
        279_000,
        99_000,
        7_830,
      ],
      [
        'atlascloud-undisclosed/google-gemini-omni-1.2-flash',
        'google/gemini-omni-1.2-flash',
        170_842,
        59_635,
        6_960,
      ],
    ] as const) {
      const route = findRoute(routeId);
      const deployment = deploymentsById.get(route.deploymentId)!;
      // Omitting resolution works cleanly (no default 720p injected on video-edit)
      const omitted = parseGenerationRequest({
        modelId,
        operation: 'video-edit',
        routeId: route.id,
        billing: 'managed',
        input: { prompt: 'Add snow', sourceVideo: { url: TEST_VIDEO_URL } },
      });
      expect(omitted.input.resolution).toBeUndefined();
      expect(validateRouteInput(omitted, route)).toEqual([]);
      // 4K source clip (5s) -> reservation reserves 4K with +1s headroom (6s), settlement uses unpadded 5s
      const hints4k = {
        inputMedia: {
          sourceVideoDimensions: { width: 3840, height: 2160 },
          sourceVideoDurationSeconds: 5,
        },
      };
      expect(boundedManagedRouteQuote(route, omitted, hints4k)?.estimatedCostMicros).toBe(
        6 * (rate4k + sourceRate),
      );
      expect(listedPriceFallbackQuote(route, omitted, deployment, hints4k)?.amountMicros).toBe(
        5 * (rate4k + sourceRate),
      );
      // 720p source clip settles at unpadded 5s * 720p rate; unmeasured source fails closed at settlement
      const hints720 = {
        inputMedia: {
          sourceVideoDimensions: { width: 1280, height: 720 },
          sourceVideoDurationSeconds: 5,
        },
      };
      expect(listedPriceFallbackQuote(route, omitted, deployment, hints720)?.amountMicros).toBe(
        5 * (rate720 + sourceRate),
      );
      expect(listedPriceFallbackQuote(route, omitted, deployment)).toBeNull();
      // Explicit resolution override is rejected by contract, adapter preflight, and managed pricing
      const explicit720: GenerateInput = {
        ...omitted,
        input: { ...omitted.input, resolution: '720p' },
      };
      expect(validateRouteInput(explicit720, route)).toContainEqual(
        expect.objectContaining({ code: 'unsupported_resolution', field: 'input.resolution' }),
      );
      expect(boundedManagedRouteQuote(route, explicit720, hints4k)).toBeNull();
      const adapter = createAtlasCloudAdapter({
        env: { ATLASCLOUD_API_KEY: 'ac-key' },
        fetch: async () => jsonResponse({ code: 200, data: { id: 'never' } }),
      });
      expect(adapter.preflight!(makeContext(routeId, 'video-edit', explicit720.input))).toMatch(
        /resolution/i,
      );
    }

    // FLUX 3 Video Edit: 5s measured source reserves 6s ($0.198), settles unpadded 5s ($0.165), and fails closed if unmeasured
    const fluxRoute = findRoute('atlascloud-undisclosed/bfl-flux-3-video');
    const fluxDep = deploymentsById.get(fluxRoute.deploymentId)!;
    const fluxEdit = parseGenerationRequest({
      modelId: 'bfl/flux-3-video',
      operation: 'video-edit',
      routeId: fluxRoute.id,
      billing: 'managed',
      input: { prompt: 'Warm sunset light', sourceVideo: { url: TEST_VIDEO_URL } },
    });
    expect(
      boundedManagedRouteQuote(fluxRoute, fluxEdit, {
        inputMedia: { sourceVideoDurationSeconds: 5 },
      })?.estimatedCostMicros,
    ).toBe(198_000);
    expect(
      listedPriceFallbackQuote(fluxRoute, fluxEdit, fluxDep, {
        inputMedia: { sourceVideoDurationSeconds: 5 },
      })?.amountMicros,
    ).toBe(165_000);
    expect(listedPriceFallbackQuote(fluxRoute, fluxEdit, fluxDep)).toBeNull();

    // Grok Imagine Video Extend: 5s output + 5s measured source reserves 6s input ($0.451), settles 5s input ($0.44)
    const grokExtRoute = findRoute('atlascloud-undisclosed/xai-grok-imagine-video');
    const grokExtDep = deploymentsById.get(grokExtRoute.deploymentId)!;
    const grokExt = parseGenerationRequest({
      modelId: 'xai/grok-imagine-video',
      operation: 'video-extend',
      routeId: grokExtRoute.id,
      billing: 'managed',
      input: { prompt: 'Continue shot', sourceVideo: { url: TEST_VIDEO_URL }, duration: 5 },
    });
    expect(
      boundedManagedRouteQuote(grokExtRoute, grokExt, {
        inputMedia: { sourceVideoDurationSeconds: 5 },
      })?.estimatedCostMicros,
    ).toBe(451_000);
    expect(
      listedPriceFallbackQuote(grokExtRoute, grokExt, grokExtDep, {
        inputMedia: { sourceVideoDurationSeconds: 5 },
      })?.amountMicros,
    ).toBe(440_000);
    expect(listedPriceFallbackQuote(grokExtRoute, grokExt, grokExtDep)).toBeNull();
  });

  it('aligns standard GPT Image 2.5 Flare 2K 4:3 token ceilings with explicit 2880x2160 and rejects Seedance draft finalization overrides', () => {
    // 1. GPT Image 2.5 Flare standard: 2K 4:3 sends 2880x2160 -> identical 4K token ceiling as explicit size: 2880x2160
    const flareRoute = findRoute('atlascloud-undisclosed/openai-gpt-image-2.5-flare');
    const shorthand2k43 = planGeneration(
      parseGenerationRequest({
        modelId: 'openai/gpt-image-2.5-flare',
        operation: 'text-to-image',
        routeId: flareRoute.id,
        billing: 'managed',
        input: { prompt: 'Ceramic vase', resolution: '2K', aspectRatio: '4:3', quality: 'medium' },
      }),
      { executableRouteIds: [flareRoute.id] },
    );
    const explicit2880 = planGeneration(
      parseGenerationRequest({
        modelId: 'openai/gpt-image-2.5-flare',
        operation: 'text-to-image',
        routeId: flareRoute.id,
        billing: 'managed',
        input: {
          prompt: 'Ceramic vase',
          size: { width: 2880, height: 2160 },
          quality: 'medium',
        },
      }),
      { executableRouteIds: [flareRoute.id] },
    );
    const shorthand2k169 = planGeneration(
      parseGenerationRequest({
        modelId: 'openai/gpt-image-2.5-flare',
        operation: 'text-to-image',
        routeId: flareRoute.id,
        billing: 'managed',
        input: { prompt: 'Ceramic vase', resolution: '2K', aspectRatio: '16:9', quality: 'medium' },
      }),
      { executableRouteIds: [flareRoute.id] },
    );
    expect(shorthand2k43.reservationMicros).toBe(explicit2880.reservationMicros);
    expect(shorthand2k43.reservationMicros!).toBeGreaterThan(shorthand2k169.reservationMicros!);

    // 1b. Standard GPT Image 2.5 Flare & GPT Image 2: 1K 4:3 resolves to exact 1024x768 (same 1K
    // token ceiling as explicit 1024x768), while unsupported ratio/tier combinations (1K 16:9,
    // 1K 9:16, 2K 3:2, 2K 2:3) are rejected instead of silently changing framing.
    const shorthand1k43 = planGeneration(
      parseGenerationRequest({
        modelId: 'openai/gpt-image-2.5-flare',
        operation: 'text-to-image',
        routeId: flareRoute.id,
        billing: 'managed',
        input: { prompt: 'Ceramic vase', resolution: '1K', aspectRatio: '4:3', quality: 'medium' },
      }),
      { executableRouteIds: [flareRoute.id] },
    );
    const explicit1024x768 = planGeneration(
      parseGenerationRequest({
        modelId: 'openai/gpt-image-2.5-flare',
        operation: 'text-to-image',
        routeId: flareRoute.id,
        billing: 'managed',
        input: {
          prompt: 'Ceramic vase',
          size: { width: 1024, height: 768 },
          quality: 'medium',
        },
      }),
      { executableRouteIds: [flareRoute.id] },
    );
    expect(shorthand1k43.reservationMicros).toBe(explicit1024x768.reservationMicros);

    const gpt2Route = findRoute('atlascloud-undisclosed/openai-gpt-image-2');
    const gpt2Shorthand1k43 = planGeneration(
      parseGenerationRequest({
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        routeId: gpt2Route.id,
        billing: 'managed',
        input: { prompt: 'Ceramic vase', resolution: '1K', aspectRatio: '4:3', quality: 'medium' },
      }),
      { executableRouteIds: [gpt2Route.id] },
    );
    const gpt2Explicit1024x768 = planGeneration(
      parseGenerationRequest({
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        routeId: gpt2Route.id,
        billing: 'managed',
        input: { prompt: 'Ceramic vase', size: { width: 1024, height: 768 }, quality: 'medium' },
      }),
      { executableRouteIds: [gpt2Route.id] },
    );
    expect(gpt2Shorthand1k43.reservationMicros).toBe(gpt2Explicit1024x768.reservationMicros);

    // Unsupported tier+aspectRatio pairs (would substitute 3:2 <-> 16:9 framing) fail closed.
    for (const [resolution, aspectRatio] of [
      ['1K', '16:9'],
      ['1K', '9:16'],
      ['2K', '3:2'],
      ['2K', '2:3'],
    ] as const) {
      expect(
        resolveAtlasCloudGptImageSize({ prompt: 'Test', resolution, aspectRatio }, false),
      ).toBeNull();
      expect(
        resolveAtlasCloudGptImageSize({ prompt: 'Test', resolution, aspectRatio }, true),
      ).toBeNull();
    }
    expect(
      validateRouteInput(
        {
          modelId: 'openai/gpt-image-2.5-flare',
          operation: 'text-to-image',
          input: { prompt: 'Test', resolution: '1K', aspectRatio: '16:9' },
        },
        flareRoute,
      ),
    ).toContainEqual(
      expect.objectContaining({ code: 'incompatible_combination', field: 'input.aspectRatio' }),
    );

    // 1b2. GPT Image 2.5 Sunburst fallback settlement includes the $6.50/1M x 8,192 reasoning component
    //      per image (53,248 micros/image) while remaining <= reservationMicros.
    const sunburstRoute = findRoute('atlascloud-undisclosed/openai-gpt-image-2.5-sunburst');
    const sunburstDep = deploymentsById.get(sunburstRoute.deploymentId)!;
    const sunburst1Req = parseGenerationRequest({
      modelId: 'openai/gpt-image-2.5-sunburst',
      operation: 'text-to-image',
      routeId: sunburstRoute.id,
      billing: 'managed',
      input: { prompt: 'Ceramic cup', resolution: '1K', quality: 'low' },
    });
    const sunburst1Plan = planGeneration(sunburst1Req, { executableRouteIds: [sunburstRoute.id] });
    const sunburst1Fallback = listedPriceFallbackQuote(sunburstRoute, sunburst1Req, sunburstDep);
    expect(sunburst1Fallback?.amountMicros).toBeGreaterThan(53_248);
    expect(sunburst1Fallback?.amountMicros).toBeLessThanOrEqual(sunburst1Plan.reservationMicros!);
    const sunburst2Req = parseGenerationRequest({
      modelId: 'openai/gpt-image-2.5-sunburst',
      operation: 'text-to-image',
      routeId: sunburstRoute.id,
      billing: 'managed',
      input: { prompt: 'Ceramic cup', resolution: '1K', quality: 'low', count: 2 },
    });
    const sunburst2Plan = planGeneration(sunburst2Req, { executableRouteIds: [sunburstRoute.id] });
    const sunburst2Fallback = listedPriceFallbackQuote(sunburstRoute, sunburst2Req, sunburstDep);
    expect(sunburst2Fallback?.amountMicros).toBeGreaterThan(2 * 53_248);
    expect(sunburst2Fallback?.amountMicros).toBeLessThanOrEqual(sunburst2Plan.reservationMicros!);

    // 1b3. Seedance 2.5 video-edit exposes durations: [] on all 3 routes (standard, US, Flash),
    //      rejects explicit duration on video-edit, and fails closed on listedPriceFallbackQuote
    //      for auto-duration / video-edit / draftJobId.
    for (const seedanceId of [
      'atlascloud-undisclosed/bytedance-seedance-2.5',
      'atlascloud-us/bytedance-seedance-2.5',
      'atlascloud-undisclosed/bytedance-seedance-2.5-flash',
    ]) {
      const sdRoute = findRoute(seedanceId);
      expect(sdRoute.operationCapabilities?.['video-edit']?.durations).toEqual([]);
      expect(
        validateRouteInput(
          {
            modelId: sdRoute.modelId,
            operation: 'video-edit',
            input: { prompt: 'Color grade', sourceVideo: { url: TEST_VIDEO_URL }, duration: 5 },
          },
          sdRoute,
        ),
      ).toContainEqual(
        expect.objectContaining({ code: 'unsupported_duration', field: 'input.duration' }),
      );
      const sdDep = deploymentsById.get(sdRoute.deploymentId)!;
      expect(
        listedPriceFallbackQuote(
          sdRoute,
          {
            modelId: sdRoute.modelId,
            operation: 'text-to-video',
            billing: 'managed',
            input: { prompt: 'Auto duration clip', resolution: '720p', duration: 'auto' },
          },
          sdDep,
        ),
      ).toBeNull();
    }

    // 2. Seedance 2.5 draftJobId finalization rejects audio/prompt/duration/references overrides while allowing ID-only and ordinary audio:false
    const seedanceRoute = findRoute('atlascloud-undisclosed/bytedance-seedance-2.5');
    const adapter = createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      fetch: async () => jsonResponse({ code: 200, data: { id: 'ok' } }),
    });
    const draftId = randomUUID();
    expect(
      adapter.preflight!(
        makeContext(seedanceRoute.id, 'text-to-video', { draftJobId: draftId, audio: false }),
      ),
    ).toMatch(/draft finalization/i);
    expect(
      adapter.preflight!(
        makeContext(seedanceRoute.id, 'text-to-video', { draftJobId: draftId, prompt: 'override' }),
      ),
    ).toMatch(/draft finalization/i);
    expect(
      validateRouteInput(
        {
          modelId: 'bytedance/seedance-2.5',
          operation: 'text-to-video',
          input: { draftJobId: draftId, prompt: 'override', audio: false },
        },
        seedanceRoute,
      ),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'incompatible_combination', field: 'input.prompt' }),
        expect.objectContaining({ code: 'incompatible_combination', field: 'input.audio' }),
      ]),
    );
    expect(
      adapter.preflight!(
        makeContext(seedanceRoute.id, 'text-to-video', {
          draftJobId: draftId,
          resolution: '1080p',
        }),
      ),
    ).toBeNull();
    expect(
      adapter.preflight!(
        makeContext(seedanceRoute.id, 'text-to-video', {
          prompt: 'Silent ocean waves',
          resolution: '720p',
          duration: 5,
          audio: false,
        }),
      ),
    ).toBeNull();
  });

  it('resolves owned-input image mediaType without signed URLs and preserves completed Seedance usage on missing output URLs', async () => {
    // 1. Owned-input BRIA background-remove polling (stored assetKey, no signed URL) resolves image/png, not video/mp4
    const briaAdapter = createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      fetch: async () =>
        jsonResponse({
          code: 200,
          data: {
            id: 'pred-bria-1',
            status: 'completed',
            outputs: ['https://cdn.atlascloud.ai/cutout-result-without-ext'],
          },
        }),
    });
    const briaPoll = await briaAdapter.poll({
      ...makeContext('atlascloud-undisclosed/bria-remove-background', 'background-remove', {
        references: [{ type: 'image', asset: { assetKey: 'inputs/ws-1/photo.png' } }],
      }),
      upstreamId: 'pred-bria-1',
    });
    expect(briaPoll.status).toBe('succeeded');
    expect(briaPoll.outputs?.[0]?.mediaType).toBe('image/png');

    // 1b. MiniMax H3 Image (std, highspeed, developer) defaults to JPEG in BOTH submission and polling (even for extensionless URLs)
    for (const routeId of [
      'atlascloud-undisclosed/minimax-h3-image',
      'atlascloud-undisclosed/minimax-h3-image-highspeed',
      'atlascloud-developer-undisclosed/minimax-h3-image',
    ]) {
      const mmPoll = await briaAdapter.poll({
        ...makeContext(routeId, 'text-to-image', { prompt: 'Minimal stoneware bowl' }),
        upstreamId: 'pred-mm-1',
      });
      expect(mmPoll.status).toBe('succeeded');
      expect(mmPoll.outputs?.[0]?.mediaType).toBe('image/jpeg');
    }

    // 1c. Grok Imagine Video 1.5 Lite serializes accepted Lite-specific 21:9 aspect ratio, and GPT Image 2 maps exact 1K/2K/4K sizes
    const wireBodies: Record<string, unknown>[] = [];
    const wireAdapter = createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      fetch: async (_url, init) => {
        wireBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return jsonResponse({ code: 200, data: { id: `pred-${wireBodies.length}` } });
      },
    });
    await wireAdapter.submit(
      makeContext('atlascloud-undisclosed/xai-grok-imagine-video-1.5-lite', 'text-to-video', {
        prompt: 'Wide cinema pan',
        resolution: '720p',
        duration: 5,
        aspectRatio: '21:9',
      }),
    );
    expect(wireBodies[0]).toMatchObject({ aspect_ratio: '21:9' });

    await wireAdapter.submit(
      makeContext('atlascloud-undisclosed/openai-gpt-image-2', 'text-to-image', {
        prompt: 'Landscape 1K',
        resolution: '1K',
        aspectRatio: '4:3',
      }),
    );
    await wireAdapter.submit(
      makeContext('atlascloud-undisclosed/openai-gpt-image-2', 'text-to-image', {
        prompt: 'Landscape 2K',
        resolution: '2K',
        aspectRatio: '16:9',
      }),
    );
    await wireAdapter.submit(
      makeContext('atlascloud-undisclosed/openai-gpt-image-2', 'text-to-image', {
        prompt: 'Landscape 4K',
        resolution: '4K',
        aspectRatio: '16:9',
      }),
    );
    expect(wireBodies[1]).toMatchObject({ size: '1024x768' });
    expect(wireBodies[2]).toMatchObject({ size: '2048x1152' });
    expect(wireBodies[3]).toMatchObject({ size: '3840x2160' });
    expect(
      wireAdapter.preflight!(
        makeContext('atlascloud-undisclosed/openai-gpt-image-2', 'text-to-image', {
          prompt: 'Mismatched 1K 16:9',
          resolution: '1K',
          aspectRatio: '16:9',
        }),
      ),
    ).toMatch(/resolution 1K with aspectRatio 16:9/i);
    expect(
      wireAdapter.preflight!(
        makeContext('atlascloud-undisclosed/openai-gpt-image-2.5-flare', 'text-to-image', {
          prompt: 'Mismatched 2K 3:2',
          resolution: '2K',
          aspectRatio: '3:2',
        }),
      ),
    ).toMatch(/resolution 2K with aspectRatio 3:2/i);

    // Seedream 4.0 1K presets stay >= 1024 on every edge (matching live schema minimum: 1024, maximum: 4096)
    for (const [ratio, expectedSize] of [
      ['16:9', '1920*1080'],
      ['9:16', '1080*1920'],
      ['4:3', '1376*1032'],
      ['3:4', '1032*1376'],
      ['3:2', '1536*1024'],
      ['2:3', '1024*1536'],
    ] as const) {
      await wireAdapter.submit(
        makeContext('atlascloud-undisclosed/bytedance-seedream-4.0', 'text-to-image', {
          prompt: `Seedream 1K ${ratio}`,
          resolution: '1K',
          aspectRatio: ratio,
        }),
      );
      expect(wireBodies.at(-1)).toMatchObject({ size: expectedSize });
    }

    // Seedance 2.5 video-edit and video-extend reject extra video references beyond sourceVideo
    for (const op of ['video-edit', 'video-extend'] as const) {
      expect(
        wireAdapter.preflight!(
          makeContext('atlascloud-undisclosed/bytedance-seedance-2.5', op, {
            prompt: 'Edit with extra ref video',
            resolution: '720p',
            ...(op === 'video-extend' ? { duration: 5 } : {}),
            sourceVideo: { url: TEST_VIDEO_URL },
            references: [{ type: 'video', asset: { url: TEST_VIDEO_URL } }],
          }),
        ),
      ).toMatch(/accepts exactly one video/i);
      expect(
        wireAdapter.preflight!(
          makeContext('atlascloud-undisclosed/bytedance-seedance-2.5', op, {
            prompt: 'Edit with style image reference',
            resolution: '720p',
            ...(op === 'video-extend' ? { duration: 5 } : {}),
            sourceVideo: { url: TEST_VIDEO_URL },
            references: [{ type: 'image', asset: { url: TEST_IMAGE_URL } }],
          }),
        ),
      ).toBeNull();
    }

    // 1c2. Qwen Image 3.0 Pro preserves aspectRatio across T2I (up to 2048) and Edit (up to 1440), rejecting unsupported ratios/sizes
    const qwenStartIdx = wireBodies.length;
    await wireAdapter.submit(
      makeContext('atlascloud-undisclosed/alibaba-qwen-image-3.0-pro', 'text-to-image', {
        prompt: 'Wide poster',
        resolution: '1K',
        aspectRatio: '16:9',
      }),
    );
    await wireAdapter.submit(
      makeContext('atlascloud-undisclosed/alibaba-qwen-image-3.0-pro', 'text-to-image', {
        prompt: 'Wide 2K poster',
        resolution: '2K',
        aspectRatio: '16:9',
      }),
    );
    await wireAdapter.submit(
      makeContext('atlascloud-undisclosed/alibaba-qwen-image-3.0-pro', 'image-edit', {
        prompt: 'Wide 2K edit',
        resolution: '2K',
        aspectRatio: '16:9',
        references: [{ type: 'image', asset: { url: TEST_IMAGE_URL } }],
      }),
    );
    await wireAdapter.submit(
      makeContext('atlascloud-undisclosed/alibaba-qwen-image-3.0-pro', 'text-to-image', {
        prompt: 'Default 1K square',
      }),
    );
    expect(wireBodies[qwenStartIdx]).toMatchObject({ size: '1280*720' });
    expect(wireBodies[qwenStartIdx + 1]).toMatchObject({ size: '2048*1152' });
    expect(wireBodies[qwenStartIdx + 2]).toMatchObject({ size: '1440*810' });
    expect(wireBodies[qwenStartIdx + 3]).toMatchObject({ size: '1024*1024' });
    expect(
      wireAdapter.preflight!(
        makeContext('atlascloud-undisclosed/alibaba-qwen-image-3.0-pro', 'text-to-image', {
          prompt: 'Unsupported ratio',
          resolution: '1K',
          aspectRatio: '21:9',
        }),
      ),
    ).toMatch(/aspectRatio/i);
    expect(
      wireAdapter.preflight!(
        makeContext('atlascloud-undisclosed/alibaba-qwen-image-3.0-pro', 'image-edit', {
          prompt: 'Oversized edit',
          size: { width: 2048, height: 2048 },
          references: [{ type: 'image', asset: { url: TEST_IMAGE_URL } }],
        }),
      ),
    ).toMatch(/1440\*1440/);

    // 1c3. Source-preserving Atlas Cloud video endpoints reject explicit aspectRatio overrides (never silently dropping them)
    for (const [routeId, op, extra] of [
      [
        'atlascloud-undisclosed/alibaba-wan-3.0',
        'image-to-video',
        { firstFrame: { url: TEST_IMAGE_URL }, resolution: '720p', duration: 5 },
      ],
      [
        'atlascloud-undisclosed/alibaba-wan-3.0-prime',
        'image-to-video',
        { firstFrame: { url: TEST_IMAGE_URL }, resolution: '720p', duration: 5 },
      ],
      [
        'atlascloud-undisclosed/kling-kling-4.0',
        'image-to-video',
        { firstFrame: { url: TEST_IMAGE_URL }, resolution: '720p', duration: 5 },
      ],
      [
        'atlascloud-undisclosed/kling-kling-4.0',
        'video-edit',
        { sourceVideo: { url: TEST_VIDEO_URL }, resolution: '720p' },
      ],
      [
        'atlascloud-undisclosed/alibaba-happy-horse-1.1',
        'image-to-video',
        { firstFrame: { url: TEST_IMAGE_URL }, resolution: '720p', duration: 5 },
      ],
      [
        'atlascloud-undisclosed/alibaba-happy-wan',
        'video-edit',
        { sourceVideo: { url: TEST_VIDEO_URL }, resolution: '720p' },
      ],
      [
        'atlascloud-undisclosed/alibaba-happy-wan',
        'video-extend',
        { sourceVideo: { url: TEST_VIDEO_URL }, resolution: '720p', duration: 5 },
      ],
      [
        'atlascloud-undisclosed/minimax-h3',
        'image-to-video',
        { firstFrame: { url: TEST_IMAGE_URL }, resolution: '768p', duration: 5 },
      ],
      [
        'atlascloud-undisclosed/google-gemini-omni-1.2-flash',
        'video-extend',
        { sourceVideo: { url: TEST_VIDEO_URL }, resolution: '720p', duration: 5 },
      ],
      [
        'atlascloud-undisclosed/xai-grok-imagine-video',
        'video-edit',
        { sourceVideo: { url: TEST_VIDEO_URL }, resolution: '720p' },
      ],
      [
        'atlascloud-undisclosed/xai-grok-imagine-video',
        'video-extend',
        { sourceVideo: { url: TEST_VIDEO_URL }, resolution: '720p', duration: 5 },
      ],
    ] as const) {
      expect(
        wireAdapter.preflight!(
          makeContext(routeId, op, { prompt: 'Preserve framing', aspectRatio: '16:9', ...extra }),
        ),
        `${routeId} ${op} should reject explicit 16:9`,
      ).toMatch(/aspectRatio/i);
      expect(
        wireAdapter.preflight!(
          makeContext(routeId, op, { prompt: 'Preserve framing', aspectRatio: 'source', ...extra }),
        ),
        `${routeId} ${op} should allow source`,
      ).toBeNull();
    }
    expect(
      wireAdapter.preflight!(
        makeContext('atlascloud-undisclosed/xai-grok-imagine-video', 'video-extend', {
          prompt: 'Unsupported resolution',
          resolution: '1080p',
          duration: 5,
          sourceVideo: { url: TEST_VIDEO_URL },
        }),
      ),
    ).toMatch(/720p/i);
    expect(
      wireAdapter.preflight!(
        makeContext('atlascloud-undisclosed/kling-kling-image-4.0', 'text-to-image', {
          prompt: 'Invalid ratio',
          resolution: '2K',
          aspectRatio: '4:1',
        }),
      ),
    ).toMatch(/Kling Image 4.0/);

    // 1c4. opaquePublishedTariffQuote settles composite Atlas Cloud tariffs (reference surcharges,
    //      grounding, prompt expansion, measured video inputs/edits, and fractional Seed Audio) with
    //      valid integer unitRateMicros * quantity === amountMicros, and fails closed when unmeasured.
    const nb3Route = findRoute('atlascloud-undisclosed/google-nano-banana-3');
    const nb3EditTariff = opaquePublishedTariffQuote(nb3Route, {
      modelId: 'google/nano-banana-3',
      operation: 'image-edit',
      billing: 'managed',
      input: {
        prompt: 'Blend both objects on desk',
        resolution: '1K',
        grounding: true,
        references: [
          { type: 'image', asset: { url: TEST_IMAGE_URL } },
          { type: 'image', asset: { url: TEST_IMAGE_URL } },
        ],
      },
    });
    expect(nb3EditTariff).toMatchObject({
      routeId: nb3Route.id,
      operation: 'image-edit',
      unit: 'image',
      quantity: 1,
      unitRateMicros: 49_778,
      amountMicros: 49_778,
    });
    const klingRoute = findRoute('atlascloud-undisclosed/kling-kling-4.0');
    const klingEditTariff = opaquePublishedTariffQuote(
      klingRoute,
      {
        modelId: 'kling/kling-4.0',
        operation: 'video-edit',
        billing: 'managed',
        input: {
          prompt: 'Warm sunset grade',
          resolution: '720p',
          duration: 5,
          sourceVideo: { url: TEST_VIDEO_URL },
        },
      },
      { inputMedia: { sourceVideoDurationSeconds: 4 } },
    );
    expect(klingEditTariff).toMatchObject({
      unit: 'output-second',
      quantity: 1,
      unitRateMicros: 708_760,
      amountMicros: 708_760,
    });
    // Missing source video duration fails closed (never charges hold ceiling on fee-bearing settlement)
    expect(
      opaquePublishedTariffQuote(klingRoute, {
        modelId: 'kling/kling-4.0',
        operation: 'video-edit',
        billing: 'managed',
        input: {
          prompt: 'Warm sunset grade',
          resolution: '720p',
          duration: 5,
          sourceVideo: { url: TEST_VIDEO_URL },
        },
      }),
    ).toBeNull();
    // Fractional Seed Audio duration yields integer quantity=1 and exact unitRateMicros === amountMicros
    const seedAudioRoute = findRoute('atlascloud-undisclosed/bytedance-seed-audio-1.5');
    expect(
      opaquePublishedTariffQuote(
        seedAudioRoute,
        {
          modelId: 'bytedance/seed-audio-1.5',
          operation: 'text-to-speech',
          billing: 'managed',
          input: { prompt: 'Fractional audio clip', outputFormat: 'wav' },
        },
        { inputMedia: { deliveredOutputDurationSeconds: 4.25 } },
      ),
    ).toMatchObject({
      unit: 'output-second',
      quantity: 1,
      unitRateMicros: 13_600,
      amountMicros: 13_600,
    });
    // Exhaustive invariant: every opaque Atlas Cloud route x operation (all 60 non-Seedance-2.x routes,
    // including token-billed GPT Image 2/2.5/2.6 and hybrid MiniMax H3 Image/Highspeed) produces a
    // valid fee-bearing opaquePublishedTariffQuote <= reservationMicros when media is measured.
    const measuredMedia = {
      sourceVideoDurationSeconds: 5,
      sourceVideoDimensions: { width: 1280, height: 720 },
      referenceVideoDurationsSeconds: [5],
      elementVideoDurationsSeconds: [5],
      deliveredOutputDurationSeconds: 5,
      deliveredOutputVideoDimensions: { width: 1280, height: 720 },
      deliveredOutputCount: 1,
    };
    for (const route of catalog.routes.filter((r) => r.adapter === 'atlascloud')) {
      if (!isOpaqueBillingRoute(route)) continue;
      for (const operation of route.operations) {
        const req: GenerateInput = {
          modelId: route.modelId,
          operation,
          routeId: route.id,
          routing: { fallback: false },
          billing: 'managed',
          input: minimalInputFor(route, operation),
        };
        const plan = planGeneration(req, {
          executableRouteIds: [route.id],
          inputMedia: measuredMedia,
        });
        expect(plan.reservationMicros, `${route.id} ${operation} reservation`).toBeTypeOf('number');
        const tariff = opaquePublishedTariffQuote(route, req, { inputMedia: measuredMedia });
        expect(tariff, `${route.id} ${operation} opaque tariff`).not.toBeNull();
        expect(Number.isSafeInteger(tariff!.unitRateMicros) && tariff!.unitRateMicros >= 0).toBe(
          true,
        );
        expect(Number.isSafeInteger(tariff!.quantity) && tariff!.quantity >= 1).toBe(true);
        if (tariff!.unit !== 'character-1k') {
          expect(BigInt(tariff!.unitRateMicros) * BigInt(tariff!.quantity)).toBe(
            BigInt(tariff!.amountMicros),
          );
        }
        expect(tariff!.amountMicros).toBeLessThanOrEqual(plan.reservationMicros!);
      }
    }

    // 1d. WAV & MP3 duration probes fail closed on malformed headers/format/padding/trailing bytes
    const validWav = Buffer.alloc(44 + 16_000);
    validWav.write('RIFF', 0, 'ascii');
    validWav.writeUInt32LE(validWav.length - 8, 4);
    validWav.write('WAVE', 8, 'ascii');
    validWav.write('fmt ', 12, 'ascii');
    validWav.writeUInt32LE(16, 16);
    validWav.writeUInt16LE(1, 20);
    validWav.writeUInt16LE(1, 22);
    validWav.writeUInt32LE(8_000, 24);
    validWav.writeUInt32LE(16_000, 28);
    validWav.writeUInt16LE(2, 32);
    validWav.writeUInt16LE(16, 34);
    validWav.write('data', 36, 'ascii');
    validWav.writeUInt32LE(16_000, 40);
    expect(inspectAudioDurationSeconds(validWav, 'audio/wav')).toBe(1);
    const oversizedRiff = Buffer.from(validWav);
    oversizedRiff.writeUInt32LE(validWav.length + 100, 4);
    expect(inspectAudioDurationSeconds(oversizedRiff, 'audio/wav')).toBeNull();
    const trailingTruncatedHeader = Buffer.concat([validWav, Buffer.from('LIST', 'ascii')]);
    trailingTruncatedHeader.writeUInt32LE(trailingTruncatedHeader.length - 8, 4);
    expect(inspectAudioDurationSeconds(trailingTruncatedHeader, 'audio/wav')).toBeNull();
    // Non-PCM/float audioFormat (A-law = 6), mismatched blockAlign, mismatched avgByteRate, and missing odd-chunk pad byte
    const alawWav = Buffer.from(validWav);
    alawWav.writeUInt16LE(6, 20);
    expect(inspectAudioDurationSeconds(alawWav, 'audio/wav')).toBeNull();
    const badBlockAlignWav = Buffer.from(validWav);
    badBlockAlignWav.writeUInt16LE(4, 32);
    expect(inspectAudioDurationSeconds(badBlockAlignWav, 'audio/wav')).toBeNull();
    const badByteRateWav = Buffer.from(validWav);
    badByteRateWav.writeUInt32LE(32_000, 28);
    expect(inspectAudioDurationSeconds(badByteRateWav, 'audio/wav')).toBeNull();
    const oddUnpaddedWav = Buffer.alloc(44 + 3);
    validWav.copy(oddUnpaddedWav, 0, 0, 36);
    oddUnpaddedWav.writeUInt32LE(oddUnpaddedWav.length - 8, 4);
    oddUnpaddedWav.write('data', 36, 'ascii');
    oddUnpaddedWav.writeUInt32LE(3, 40);
    expect(inspectAudioDurationSeconds(oddUnpaddedWav, 'audio/wav')).toBeNull();

    // MPEG-1 Layer I 32 kbps @ 44.1 kHz (padding=0): floor(12*32000/44100)*4 = 8*4 = 32 bytes/frame
    const layer1Frame = Buffer.alloc(32);
    layer1Frame[0] = 0xff;
    layer1Frame[1] = 0xfe; // sync(11) + MPEG-1(11) + Layer I(11) + no-CRC(0 -> bit 0 = 0)
    layer1Frame[2] = 0x10; // bitrate index 1 (32kbps) + sampleRate index 0 (44100Hz) + padding 0
    layer1Frame[3] = 0x00;
    const twoLayer1Frames = Buffer.concat([layer1Frame, layer1Frame]);
    expect(inspectAudioDurationSeconds(twoLayer1Frames, 'audio/mpeg')).toBeCloseTo(
      (2 * 384) / 44_100,
      6,
    );
    // Trailing incomplete MPEG header bytes fail closed
    expect(
      inspectAudioDurationSeconds(
        Buffer.concat([twoLayer1Frames, Buffer.from([0xff, 0xfe])]),
        'audio/mpeg',
      ),
    ).toBeNull();
    // Valid trailing 32-byte APEv2 footer is stripped cleanly
    const apeFooter = Buffer.alloc(32);
    apeFooter.write('APETAGEX', 0, 'ascii');
    apeFooter.writeUInt32LE(2000, 8);
    apeFooter.writeUInt32LE(32, 12); // tag size including footer, no header flag
    expect(
      inspectAudioDurationSeconds(Buffer.concat([twoLayer1Frames, apeFooter]), 'audio/mpeg'),
    ).toBeCloseTo((2 * 384) / 44_100, 6);

    // 2. Completed Seedance prediction with completion_tokens and missing/unsafe URL stays succeeded with preserved usage
    const seedanceNoUrlAdapter = createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      fetch: async () =>
        jsonResponse({
          code: 200,
          data: {
            id: 'pred-sd-nourl',
            status: 'completed',
            outputs: ['http://169.254.169.254/unsafe.mp4'],
            usage: { completion_tokens: 100_000 },
          },
        }),
    });
    const seedanceNoUrlPoll = await seedanceNoUrlAdapter.poll({
      ...makeContext('atlascloud-undisclosed/bytedance-seedance-2.5', 'text-to-video', {
        prompt: 'Sunset waves',
        resolution: '720p',
        duration: 5,
      }),
      upstreamId: 'pred-sd-nourl',
      costEvidenceScope: {
        workspaceId: 'ws-1',
        jobId: 'job-1',
        attemptId: 'att-1',
        providerId: 'atlascloud',
        deploymentId: 'atlascloud-undisclosed',
        routeId: 'atlascloud-undisclosed/bytedance-seedance-2.5',
        upstreamReference: 'pred-sd-nourl',
        credentialIdentity: 'env:ATLASCLOUD_API_KEY',
      },
    });
    expect(seedanceNoUrlPoll.status).toBe('succeeded');
    expect(seedanceNoUrlPoll.outputs).toEqual([]);
    expect(seedanceNoUrlPoll.billedCostMicros).toBe(1_304_100);
    expect(seedanceNoUrlPoll.costEvidence?.evidence.basis).toBe('qualified-actual-usage');

    // 3. Confirmed failed/timeout release hold with verifiedZeroBill + structuredError (while cancelled stays unresolved, and failed with usage stays fail-closed)
    for (const [remoteStatus, expectedCost, expectedVerifiedZero] of [
      ['failed', 0, true],
      ['timeout', 0, true],
      ['cancelled', null, undefined],
    ] as const) {
      const statusAdapter = createAtlasCloudAdapter({
        env: { ATLASCLOUD_API_KEY: 'ac-key' },
        fetch: async () =>
          jsonResponse({ code: 200, data: { id: `pred-${remoteStatus}`, status: remoteStatus } }),
      });
      const polled = await statusAdapter.poll({
        ...makeContext('atlascloud-undisclosed/bfl-flux-3-image', 'text-to-image', {
          prompt: 'Apple',
          resolution: '1K',
        }),
        upstreamId: `pred-${remoteStatus}`,
      });
      expect(polled.billedCostMicros).toBe(expectedCost);
      expect(polled.verifiedZeroBill).toBe(expectedVerifiedZero);
      if (remoteStatus !== 'cancelled') {
        expect(polled.structuredError).toBeDefined();
      }
    }
    // Failed response with non-zero usage stays fail-closed (never claims verifiedZeroBill)
    const failedWithUsageAdapter = createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      fetch: async () =>
        jsonResponse({
          code: 200,
          data: {
            id: 'pred-failed-usage',
            status: 'failed',
            usage: { completion_tokens: 1_000 },
          },
        }),
    });
    const failedWithUsagePoll = await failedWithUsageAdapter.poll({
      ...makeContext('atlascloud-undisclosed/bytedance-seedance-2.5', 'text-to-video', {
        prompt: 'Sunset',
        resolution: '720p',
        duration: 5,
      }),
      upstreamId: 'pred-failed-usage',
    });
    expect(failedWithUsagePoll.billedCostMicros).toBeNull();
    expect(failedWithUsagePoll.verifiedZeroBill).toBeUndefined();
  });

  it('parses authoritative Atlas Cloud USD prices with exact BigInt micro-USD ceiling', () => {
    expect(parseAtlasCloudPriceMicros('0.5114844')).toBe(511_485);
    expect(parseAtlasCloudPriceMicros('0.0096')).toBe(9_600);
    expect(parseAtlasCloudPriceMicros('0.028')).toBe(28_000);
    expect(parseAtlasCloudPriceMicros('0.000528')).toBe(528);
    expect(parseAtlasCloudPriceMicros('0.15')).toBe(150_000);
    expect(parseAtlasCloudPriceMicros('0')).toBe(0);
    expect(parseAtlasCloudPriceMicros('0.0000001')).toBe(1);
    expect(parseAtlasCloudPriceMicros(0.0198)).toBe(19_800);
    expect(parseAtlasCloudPriceMicros('5.28e-4')).toBe(528);
    expect(parseAtlasCloudPriceMicros('-0.01')).toBeNull();
    expect(parseAtlasCloudPriceMicros('NaN')).toBeNull();
    expect(parseAtlasCloudPriceMicros('')).toBeNull();
    expect(parseAtlasCloudPriceMicros(null)).toBeNull();
    expect(parseAtlasCloudPriceMicros(Number.POSITIVE_INFINITY)).toBeNull();
  });

  it('sends language: "auto" on xai/grok-tts and restricts voices to universal multilingual presets', async () => {
    const submittedBodies: Record<string, unknown>[] = [];
    const adapter = createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      fetch: async (_input, init) => {
        submittedBodies.push(JSON.parse(String(init?.body ?? '{}')));
        return jsonResponse({ code: 200, data: { id: 'pred-xai-tts-1', status: 'processing' } });
      },
    });
    const ctx = makeContext('atlascloud-undisclosed/xai-grok-tts', 'text-to-speech', {
      prompt: 'OpenGen live check.',
      voice: 'eve',
      outputFormat: 'mp3',
    });
    expect(adapter.preflight!(ctx)).toBeNull();
    const submitted = await adapter.submit(ctx);
    expect(submitted.upstreamId).toBe('pred-xai-tts-1');
    expect(submittedBodies[0]).toEqual({
      model: 'xai/tts-v1',
      text: 'OpenGen live check.',
      voice_id: 'eve',
      language: 'auto',
      codec: 'mp3',
    });

    const customVoiceCtx = makeContext('atlascloud-undisclosed/xai-grok-tts', 'text-to-speech', {
      prompt: 'Custom voice.',
      voice: 'custom-voice-de',
    });
    expect(adapter.preflight!(customVoiceCtx)).toMatch(/universal multilingual preset voices/i);
  });

  it('re-reads pending charge_status once on managed worker polls and settles authoritative provider-billed-usd', async () => {
    let pollCalls = 0;
    const adapter = createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      billingSettleDelayMs: 0,
      fetch: async () => {
        pollCalls += 1;
        if (pollCalls === 1) {
          return jsonResponse({
            code: 200,
            data: {
              id: 'pred-seed-audio-1',
              status: 'completed',
              outputs: ['https://cdn.atlascloud.ai/audio/out.wav'],
              charge_status: 'pending',
              duration: 2.08,
            },
          });
        }
        return jsonResponse({
          code: 200,
          data: {
            id: 'pred-seed-audio-1',
            status: 'completed',
            outputs: ['https://cdn.atlascloud.ai/audio/out.wav'],
            charge_status: 'charged',
            price: '0.0096',
            duration: 2.08,
            billed_duration: 3,
          },
        });
      },
    });
    const ctx = makeContext('atlascloud-undisclosed/bytedance-seed-audio-1.5', 'text-to-speech', {
      prompt: 'OpenGen check.',
      outputFormat: 'wav',
    });
    const result = await adapter.poll({
      ...ctx,
      upstreamId: 'pred-seed-audio-1',
      costEvidenceScope: {
        attemptId: 'att-1',
        providerId: 'atlascloud',
        deploymentId: 'atlascloud-undisclosed',
        upstreamReference: 'pred-seed-audio-1',
        workspaceId: 'ws-1',
        jobId: ctx.jobId,
        routeId: ctx.route.id,
        credentialIdentity: 'managed:atlascloud',
      },
    });
    expect(pollCalls).toBe(2);
    expect(result.status).toBe('succeeded');
    expect(result.billedCostMicros).toBe(9_600);
    expect(result.costEvidence?.evidence).toMatchObject({
      basis: 'provider-billed-usd',
      currency: 'USD',
      amountMicros: 9_600,
      reference: 'atlascloud-billing:pred-seed-audio-1',
    });

    // Managed worker poll WITHOUT costEvidenceScope (non-fee managed job) must ALSO re-read
    // pending charge_status and settle the authoritative provider price.
    let nonFeePollCalls = 0;
    const nonFeeAdapter = createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      billingSettleDelayMs: 0,
      fetch: async () => {
        nonFeePollCalls += 1;
        if (nonFeePollCalls === 1) {
          return jsonResponse({
            code: 200,
            data: {
              id: 'pred-seed-audio-nonfee',
              status: 'completed',
              outputs: ['https://cdn.atlascloud.ai/audio/out.wav'],
              charge_status: 'pending',
              duration: 2.08,
            },
          });
        }
        return jsonResponse({
          code: 200,
          data: {
            id: 'pred-seed-audio-nonfee',
            status: 'completed',
            outputs: ['https://cdn.atlascloud.ai/audio/out.wav'],
            charge_status: 'charged',
            price: '0.0096',
            duration: 2.08,
            billed_duration: 3,
          },
        });
      },
    });
    const nonFeeResult = await nonFeeAdapter.poll({
      ...ctx,
      upstreamId: 'pred-seed-audio-nonfee',
      pollPurpose: 'worker',
    });
    expect(nonFeePollCalls).toBe(2);
    expect(nonFeeResult.status).toBe('succeeded');
    expect(nonFeeResult.billedCostMicros).toBe(9_600);
    expect(nonFeeResult.costEvidence).toBeUndefined();
    expect(nonFeeResult.retryAfterMs).toBeUndefined();

    // When charge_status stays pending past the bounded re-read on a managed worker poll,
    // emit retryAfterMs so the engine schedules pollBilling() instead of immediately falling
    // back to trimmed-audio listed price.
    let stillPendingCalls = 0;
    const stillPendingAdapter = createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      billingSettleDelayMs: 0,
      fetch: async () => {
        stillPendingCalls += 1;
        return jsonResponse({
          code: 200,
          data: {
            id: 'pred-seed-audio-still-pending',
            status: 'completed',
            outputs: ['https://cdn.atlascloud.ai/audio/out.wav'],
            charge_status: 'pending',
          },
        });
      },
    });
    const stillPendingResult = await stillPendingAdapter.poll({
      ...ctx,
      upstreamId: 'pred-seed-audio-still-pending',
      pollPurpose: 'worker',
    });
    expect(stillPendingCalls).toBe(2);
    expect(stillPendingResult.status).toBe('succeeded');
    expect(stillPendingResult.billedCostMicros).toBeNull();
    expect(stillPendingResult.retryAfterMs).toBe(15_000);

    // Output refreshes and BYOK worker polls skip the billing re-read and do not request retries.
    let refreshPollCalls = 0;
    const refreshAdapter = createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      billingSettleDelayMs: 0,
      fetch: async () => {
        refreshPollCalls += 1;
        return jsonResponse({
          code: 200,
          data: {
            id: 'pred-seed-audio-refresh',
            status: 'completed',
            outputs: ['https://cdn.atlascloud.ai/audio/out.wav'],
            charge_status: 'pending',
          },
        });
      },
    });
    const refreshResult = await refreshAdapter.poll({
      ...ctx,
      upstreamId: 'pred-seed-audio-refresh',
      pollPurpose: 'refresh',
    });
    expect(refreshPollCalls).toBe(1);
    expect(refreshResult.status).toBe('succeeded');
    expect(refreshResult.billedCostMicros).toBeNull();
    expect(refreshResult.retryAfterMs).toBeUndefined();

    let byokPollCalls = 0;
    const byokAdapter = createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      billingSettleDelayMs: 0,
      fetch: async () => {
        byokPollCalls += 1;
        return jsonResponse({
          code: 200,
          data: {
            id: 'pred-seed-audio-byok',
            status: 'completed',
            outputs: ['https://cdn.atlascloud.ai/audio/out.wav'],
            charge_status: 'pending',
          },
        });
      },
    });
    const byokResult = await byokAdapter.poll({
      ...ctx,
      input: { ...ctx.input, billing: 'byok' },
      upstreamId: 'pred-seed-audio-byok',
      pollPurpose: 'worker',
    });
    expect(byokPollCalls).toBe(1);
    expect(byokResult.status).toBe('succeeded');
    expect(byokResult.billedCostMicros).toBeNull();
    expect(byokResult.retryAfterMs).toBeUndefined();
  });

  it('supports pollBilling, preserves raw supplier cost in costEvidence, avoids verifiedZeroBill on charged failures, and avoids over-flooring partial image delivery', async () => {
    const imgCtx = makeContext(
      'atlascloud-undisclosed/bytedance-seedream-5.0-flash',
      'text-to-image',
      {
        prompt: 'Mug',
        resolution: '2K',
        aspectRatio: '1:1',
      },
    );
    const imgScope = {
      attemptId: 'att-img',
      providerId: 'atlascloud',
      deploymentId: 'atlascloud-undisclosed',
      upstreamReference: 'pred-img',
      workspaceId: 'ws-1',
      jobId: imgCtx.jobId,
      routeId: imgCtx.route.id,
      credentialIdentity: 'managed:atlascloud',
    };

    // Discounted succeeded charge floors non-fee customer billing at the public tariff (19,800)
    // while preserving the raw supplier charge (15,000) in supplierCostMicros and costEvidence.
    const discountedSuccessAdapter = createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      fetch: async () =>
        jsonResponse({
          code: 200,
          data: {
            id: 'pred-discounted',
            status: 'completed',
            outputs: ['https://cdn.atlascloud.ai/img/mug.jpg'],
            charge_status: 'charged',
            price: '0.015',
          },
        }),
    });
    const discountedRes = await discountedSuccessAdapter.poll({
      ...imgCtx,
      upstreamId: 'pred-discounted',
      costEvidenceScope: { ...imgScope, upstreamReference: 'pred-discounted' },
    });
    expect(discountedRes.status).toBe('succeeded');
    expect(discountedRes.billedCostMicros).toBe(19_800);
    expect(discountedRes.supplierCostMicros).toBe(15_000);
    expect(discountedRes.costEvidence?.evidence).toMatchObject({
      basis: 'provider-billed-usd',
      currency: 'USD',
      amountMicros: 15_000,
    });

    // Charged failure preserves exact raw supplier charge without flooring to succeeded tariff or claiming verifiedZeroBill.
    const failedChargedAdapter = createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      fetch: async () =>
        jsonResponse({
          code: 200,
          data: {
            id: 'pred-fail-charged',
            status: 'failed',
            error: 'Upstream render terminated late.',
            charge_status: 'charged',
            price: '0.015',
          },
        }),
    });
    const failedRes = await failedChargedAdapter.poll({
      ...imgCtx,
      upstreamId: 'pred-fail-charged',
      costEvidenceScope: { ...imgScope, upstreamReference: 'pred-fail-charged' },
    });
    expect(failedRes.status).toBe('failed');
    expect(failedRes.verifiedZeroBill).toBeUndefined();
    expect(failedRes.billedCostMicros).toBe(15_000);
    expect(failedRes.supplierCostMicros).toBeUndefined();
    expect(failedRes.costEvidence?.evidence).toMatchObject({
      basis: 'provider-billed-usd',
      currency: 'USD',
      amountMicros: 15_000,
    });

    const partialAdapter = createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      fetch: async () =>
        jsonResponse({
          code: 200,
          data: {
            id: 'pred-partial-img',
            status: 'completed',
            outputs: ['https://cdn.atlascloud.ai/img/1.png'],
            charge_status: 'charged',
            price: '0.0315',
          },
        }),
    });
    const partialCtx = makeContext(
      'atlascloud-undisclosed/xai-grok-imagine-image-2.0',
      'text-to-image',
      {
        prompt: 'Mugs',
        resolution: '1K',
        count: 3,
      },
    );
    const partialRes = await partialAdapter.poll({
      ...partialCtx,
      upstreamId: 'pred-partial-img',
    });
    expect(partialRes.status).toBe('succeeded');
    expect(partialRes.billedCostMicros).toBe(31_500);

    const pollBillingAdapter = createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      fetch: async () =>
        jsonResponse({
          code: 200,
          data: {
            id: 'pred-us-sd',
            status: 'completed',
            outputs: ['https://cdn.atlascloud.ai/video/out.mp4'],
            completion_tokens: 40_594,
            charge_status: 'charged',
            price: '0.5114844',
          },
        }),
    });
    const sdCtx = makeContext('atlascloud-us/bytedance-seedance-2.0', 'text-to-video', {
      prompt: 'Ocean ripples',
      resolution: '480p',
      duration: 4,
      aspectRatio: '16:9',
      audio: false,
    });
    const billed = await pollBillingAdapter.pollBilling!({
      ...sdCtx,
      upstreamId: 'pred-us-sd',
      terminalStatus: 'succeeded',
    });
    expect(billed.billedCostMicros).toBe(511_485);
  });
});

function makePcmWav(durationSeconds: number, sampleRate = 8_000): Buffer {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const dataBytes = Math.round(durationSeconds * byteRate);
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(byteRate, 28);
  buf.writeUInt16LE(numChannels * (bitsPerSample / 8), 32);
  buf.writeUInt16LE(bitsPerSample, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  return buf;
}

const databaseUrl = process.env.TEST_DATABASE_URL;

describe.runIf(Boolean(databaseUrl))(
  'Atlas Cloud engine settlement integration (Seedance 2.5 video-input draft inheritance & GPT 2.5 Developer 2K 4:3)',
  () => {
    it('carries inherited draftHasVideoInput from owned Seedance 2.5 draft into draft-complete settlement and reserves/settles GPT 2.5 Dev 2K 4:3 at $0.08', async () => {
      const isolated = await isolatedEngineDatabase(databaseUrl!, 'atlascloud_engine_settle');
      const storage = privateStorageFixture();
      const validMp4 = privateInputBytesFixture('video/mp4').bytes;
      const validPng = privateInputBytesFixture('image/png').bytes;
      const atlasAdapter = createAtlasCloudAdapter({
        env: { ATLASCLOUD_API_KEY: 'ac-engine-key' },
        fetch: async (input, init) => {
          const url =
            typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          const method = init?.method ?? 'GET';
          if (method === 'POST') {
            const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
            if (body.model === 'bytedance/seedance-2.5/reference-to-video') {
              return jsonResponse({ code: 200, data: { id: 'ac-draft-vid-1', status: 'created' } });
            }
            if (body.model === 'bytedance/seedance-2.5/draft-complete') {
              return jsonResponse({ code: 200, data: { id: 'ac-final-vid-1', status: 'created' } });
            }
            if (body.model === 'openai/gpt-image-2.5-sunburst-developer/text-to-image') {
              expect(body.size).toBe('2880x2160');
              return jsonResponse({ code: 200, data: { id: 'ac-gpt-dev-1', status: 'created' } });
            }
          }
          if (url.endsWith('/prediction/ac-draft-vid-1')) {
            return jsonResponse({
              code: 200,
              data: {
                id: 'ac-draft-vid-1',
                status: 'completed',
                outputs: ['https://cdn.atlascloud.ai/draft-vid.mp4'],
                usage: { completion_tokens: 50_000 },
              },
            });
          }
          if (url.endsWith('/prediction/ac-final-vid-1')) {
            return jsonResponse({
              code: 200,
              data: {
                id: 'ac-final-vid-1',
                status: 'completed',
                outputs: ['https://cdn.atlascloud.ai/final-vid.mp4'],
                usage: { completion_tokens: 250_000 },
              },
            });
          }
          if (url.endsWith('/prediction/ac-gpt-dev-1')) {
            return jsonResponse({
              code: 200,
              data: {
                id: 'ac-gpt-dev-1',
                status: 'completed',
                outputs: ['https://cdn.atlascloud.ai/gpt-dev.png'],
              },
            });
          }
          return jsonResponse({ code: 404, message: 'not found' }, 404);
        },
      });
      const engine = isolated.bind(
        createEngine({
          databaseUrl: isolated.databaseUrl,
          storage,
          pollIntervalMs: 0,
          providerEnv: { ATLASCLOUD_API_KEY: 'ac-engine-key' },
          delivery: {
            maxAttempts: 1,
            download: async (source) => (source.url.endsWith('.png') ? validPng : validMp4),
          },
          adapters: [atlasAdapter],
        }),
      );
      try {
        await engine.initialize();
        const ws = `ac-engine-ws-${randomUUID()}`;
        await engine.ensureWorkspace(ws, 100_000_000);
        // Atlas takes reference clips of 2 to 30 seconds. The shared clip has 0.2, so slow it down.
        const twoSecondMp4 = privateInputBytesFixture('video/mp4').bytes;
        twoSecondMp4.writeUInt32BE(100, twoSecondMp4.indexOf('mvhd') + 16);
        twoSecondMp4.writeUInt32BE(1_024, twoSecondMp4.indexOf('mdhd') + 16);
        // The shared clip says 16x16, and Seedance takes at least 480p.
        const size = twoSecondMp4.indexOf('tkhd') + 80;
        const coded = twoSecondMp4.indexOf('avc1', twoSecondMp4.indexOf('stsd')) + 28;
        for (const offset of [size, size + 4, coded, coded + 2])
          twoSecondMp4.writeUInt16BE(720, offset);
        const readyVideo = await engine.ownedAssets!.uploadDirect(ws, twoSecondMp4, {
          mediaType: 'video/mp4',
        });

        // 1. Seedance 2.5 draft with video reference -> settles at $7.80/1M (50,000 * 7,800n / 1000 = 390,000)
        const draftJob = await engine.submit({
          workspaceId: ws,
          idempotencyKey: `ac-draft-${randomUUID()}`,
          input: {
            modelId: 'bytedance/seedance-2.5',
            operation: 'reference-to-video',
            routeId: 'atlascloud-undisclosed/bytedance-seedance-2.5',
            routing: { fallback: false },
            billing: 'managed',
            input: {
              prompt: 'Continue the motion from @Video1',
              references: [{ type: 'video', asset: { assetKey: readyVideo.assetKey } }],
              resolution: '480p',
              duration: 5,
              draft: true,
            },
          },
        });
        const settledDraft = await workUntilJob(
          engine,
          ws,
          draftJob.id,
          (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
        );
        expect(settledDraft.settledMicros).toBe(390_000);

        // 2. Finalize draft via draftJobId only (no references re-sent) -> inherits video-input rate ($7.80/1M = 1,950,000, NOT $14.345/1M = 3,586,250)
        const finalJob = await engine.submit({
          workspaceId: ws,
          idempotencyKey: `ac-final-${randomUUID()}`,
          input: {
            modelId: 'bytedance/seedance-2.5',
            operation: 'reference-to-video',
            routeId: 'atlascloud-undisclosed/bytedance-seedance-2.5',
            routing: { fallback: false },
            billing: 'managed',
            input: {
              draftJobId: draftJob.id,
              resolution: '1080p',
            },
          },
        });
        const settledFinal = await workUntilJob(
          engine,
          ws,
          finalJob.id,
          (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
        );
        expect(settledFinal.settledMicros).toBe(2_145_000);

        // 3. GPT Image 2.5 Developer 2K 4:3 (2880x2160 = 6.22 MP) reserves $0.08 (80,000) and settles $0.08 (80,000)
        const gptDevJob = await engine.submit({
          workspaceId: ws,
          idempotencyKey: `ac-gpt-dev-${randomUUID()}`,
          input: {
            modelId: 'openai/gpt-image-2.5-sunburst',
            operation: 'text-to-image',
            routeId: 'atlascloud-developer-undisclosed/openai-gpt-image-2.5-sunburst',
            routing: { fallback: false },
            billing: 'managed',
            input: {
              prompt: 'Warm studio ceramics',
              resolution: '2K',
              aspectRatio: '4:3',
            },
          },
        });
        expect(gptDevJob.reservedMicros).toBe(80_000);
        const settledGptDev = await workUntilJob(
          engine,
          ws,
          gptDevJob.id,
          (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
        );
        expect(settledGptDev.settledMicros).toBe(80_000);

        // 4. Seed Audio 1.5 reserves 6-minute ceiling ($1.152) and settles against delivered 10s WAV ($0.032), releasing $1.120
        const wav10s = makePcmWav(10);
        expect(inspectAudioDurationSeconds(wav10s, 'audio/wav')).toBe(10);
        const seedAudioEngine = isolated.bind(
          createEngine({
            databaseUrl: isolated.databaseUrl,
            storage,
            pollIntervalMs: 0,
            providerEnv: { ATLASCLOUD_API_KEY: 'ac-engine-key' },
            delivery: {
              maxAttempts: 1,
              download: async (source) => (source.url.endsWith('.png') ? validPng : wav10s),
            },
            adapters: [
              createAtlasCloudAdapter({
                env: { ATLASCLOUD_API_KEY: 'ac-engine-key' },
                fetch: async (input, init) => {
                  const url =
                    typeof input === 'string'
                      ? input
                      : input instanceof URL
                        ? input.href
                        : input.url;
                  if ((init?.method ?? 'GET') === 'POST') {
                    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
                    if (body.model === 'bytedance/seed-audio-1.5/text-to-audio') {
                      return jsonResponse({ code: 200, data: { id: 'ac-seed-audio-1' } });
                    }
                    if (body.model === 'bytedance/seedream-v5.0-lite/sequential') {
                      return jsonResponse({ code: 200, data: { id: 'ac-seedream-seq-1' } });
                    }
                    return jsonResponse({ code: 200, data: { id: 'ac-fail-1' } });
                  }
                  if (url.endsWith('/prediction/ac-seed-audio-1')) {
                    return jsonResponse({
                      code: 200,
                      data: {
                        id: 'ac-seed-audio-1',
                        status: 'completed',
                        outputs: ['https://cdn.atlascloud.ai/speech.wav'],
                      },
                    });
                  }
                  if (url.endsWith('/prediction/ac-seedream-seq-1')) {
                    return jsonResponse({
                      code: 200,
                      data: {
                        id: 'ac-seedream-seq-1',
                        status: 'completed',
                        // Requested max_images: 3, provider returned only 1 image
                        outputs: ['https://cdn.atlascloud.ai/seq-1.png'],
                      },
                    });
                  }
                  return jsonResponse({
                    code: 200,
                    data: { id: 'ac-fail-1', status: 'failed', error: 'Upstream failure' },
                  });
                },
              }),
            ],
          }),
        );
        try {
          await seedAudioEngine.initialize();
          const audioWs = `ac-audio-ws-${randomUUID()}`;
          await seedAudioEngine.ensureWorkspace(audioWs, 5_000_000);
          const audioJob = await seedAudioEngine.submit({
            workspaceId: audioWs,
            idempotencyKey: `ac-audio-${randomUUID()}`,
            input: {
              modelId: 'bytedance/seed-audio-1.5',
              operation: 'text-to-speech',
              routeId: 'atlascloud-undisclosed/bytedance-seed-audio-1.5',
              routing: { fallback: false },
              billing: 'managed',
              input: { prompt: 'Ten second delivered audio clip.', outputFormat: 'wav' },
            },
          });
          expect(audioJob.reservedMicros).toBe(1_152_000);
          const settledAudio = await workUntilJob(
            seedAudioEngine,
            audioWs,
            audioJob.id,
            (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
          );
          expect(settledAudio.settledMicros).toBe(32_000);
          expect(await seedAudioEngine.getBalance(audioWs)).toEqual({
            availableMicros: 5_000_000 - 32_000,
            reservedMicros: 0,
            currency: 'USD',
          });

          // 5. Provider-confirmed failed prediction releases the workspace reservation completely
          const failJob = await seedAudioEngine.submit({
            workspaceId: audioWs,
            idempotencyKey: `ac-fail-${randomUUID()}`,
            input: {
              modelId: 'bfl/flux-3-image',
              operation: 'text-to-image',
              routeId: 'atlascloud-undisclosed/bfl-flux-3-image',
              routing: { fallback: false },
              billing: 'managed',
              input: { prompt: 'Trigger failure', resolution: '1K' },
            },
          });
          const failedDone = await workUntilJob(
            seedAudioEngine,
            audioWs,
            failJob.id,
            (j) => j.status === 'failed',
          );
          expect(failedDone.settledMicros).toBe(0);
          expect(await seedAudioEngine.getBalance(audioWs)).toEqual({
            availableMicros: 5_000_000 - 32_000,
            reservedMicros: 0,
            currency: 'USD',
          });

          // 6. Sequential Seedream (max_images: 3) reserves 3x ($0.0945) but settles 1x ($0.0315) when 1 image is returned,
          //    and both fee-bearing (opaquePublishedTariffQuote) and non-fee fallback fail closed without deliveredOutputCount
          for (const [routeId, modelId, unitRate] of [
            [
              'atlascloud-undisclosed/bytedance-seedream-5.0-lite',
              'bytedance/seedream-5.0-lite',
              31_500,
            ],
            ['atlascloud-undisclosed/bytedance-seedream-4.5', 'bytedance/seedream-4.5', 36_000],
            ['atlascloud-undisclosed/bytedance-seedream-4.0', 'bytedance/seedream-4.0', 27_000],
          ] as const) {
            const seqRoute = findRoute(routeId);
            const seqDep = deploymentsById.get(seqRoute.deploymentId)!;
            const seqReq = parseGenerationRequest({
              modelId,
              operation: 'text-to-image',
              routeId: seqRoute.id,
              billing: 'managed',
              input: { prompt: 'Three-panel storyboard', resolution: '2K', count: 3 },
            });
            expect(
              planGeneration(seqReq, { executableRouteIds: [seqRoute.id] }).reservationMicros,
            ).toBe(unitRate * 3);
            expect(opaquePublishedTariffQuote(seqRoute, seqReq)).toBeNull();
            expect(listedPriceFallbackQuote(seqRoute, seqReq, seqDep)).toBeNull();
            expect(
              opaquePublishedTariffQuote(seqRoute, seqReq, {
                inputMedia: { deliveredOutputCount: 1 },
              }),
            ).toMatchObject({ quantity: 1, unitRateMicros: unitRate, amountMicros: unitRate });
            expect(
              listedPriceFallbackQuote(seqRoute, seqReq, seqDep, {
                inputMedia: { deliveredOutputCount: 2 },
              }),
            ).toMatchObject({ kind: 'published-tariff', amountMicros: unitRate * 2 });
          }

          const seqJob = await seedAudioEngine.submit({
            workspaceId: audioWs,
            idempotencyKey: `ac-seq-${randomUUID()}`,
            input: {
              modelId: 'bytedance/seedream-5.0-lite',
              operation: 'text-to-image',
              routeId: 'atlascloud-undisclosed/bytedance-seedream-5.0-lite',
              routing: { fallback: false },
              billing: 'managed',
              input: { prompt: 'Three-panel storyboard', resolution: '2K', count: 3 },
            },
          });
          expect(seqJob.reservedMicros).toBe(94_500);
          const settledSeq = await workUntilJob(
            seedAudioEngine,
            audioWs,
            seqJob.id,
            (j) => j.status === 'succeeded' && j.settledMicros !== null,
          );
          expect(settledSeq.deliveryStatus).toBe('partial');
          expect(settledSeq.outputs).toHaveLength(1);
          expect(settledSeq.settledMicros).toBe(31_500);
          expect(await seedAudioEngine.getBalance(audioWs)).toEqual({
            availableMicros: 5_000_000 - 32_000 - 31_500,
            reservedMicros: 0,
            currency: 'USD',
          });

          // 7. Managed Atlas Cloud input-video-billed routes reject unmeasurable fragmented MP4 at admission (422)
          //    before spending paid funds or holding workspace balance (both pinned and unpinned when Atlas is sole route).
          const mp4Box = (type: string, payload: Buffer) => {
            const header = Buffer.alloc(8);
            header.writeUInt32BE(8 + payload.length, 0);
            header.write(type, 4, 4, 'ascii');
            return Buffer.concat([header, payload]);
          };
          const fragmentedMp4 = Buffer.concat([
            mp4Box('ftyp', Buffer.from('isom\x00\x00\x02\x00isom')),
            mp4Box(
              'moov',
              Buffer.concat([
                mp4Box(
                  'trak',
                  Buffer.concat([
                    mp4Box(
                      'tkhd',
                      (() => {
                        const b = Buffer.alloc(84);
                        b.writeUInt32BE(1280 << 16, 76);
                        b.writeUInt32BE(720 << 16, 80);
                        return b;
                      })(),
                    ),
                    mp4Box(
                      'mdia',
                      mp4Box(
                        'hdlr',
                        (() => {
                          const b = Buffer.alloc(16);
                          b.write('vide', 8, 4, 'ascii');
                          return b;
                        })(),
                      ),
                    ),
                  ]),
                ),
                mp4Box('mvex', Buffer.alloc(8)),
              ]),
            ),
            mp4Box('mdat', Buffer.from([1, 2, 3, 4])),
          ]);
          const unmeasuredUpload = await seedAudioEngine.ownedAssets!.uploadDirect(
            audioWs,
            fragmentedMp4,
            { mediaType: 'video/mp4' },
          );
          for (const modelId of [
            'xai/grok-imagine-video',
            'google/gemini-omni-1.1-flash',
            'google/gemini-omni-1.2-flash',
          ]) {
            await expect(
              seedAudioEngine.submit({
                workspaceId: audioWs,
                idempotencyKey: `ac-unmeasured-pinned-${randomUUID()}`,
                input: {
                  modelId,
                  operation: 'video-extend',
                  routeId: `atlascloud-undisclosed/${modelId.replace('/', '-')}`,
                  routing: { fallback: false },
                  billing: 'managed',
                  input: {
                    prompt: 'Extend fragmented clip',
                    duration: 5,
                    sourceVideo: { assetKey: unmeasuredUpload.assetKey },
                  },
                },
              }),
              modelId,
            ).rejects.toMatchObject({ code: 'unmeasurable_input_video', statusCode: 422 });
          }
          await expect(
            seedAudioEngine.submit({
              workspaceId: audioWs,
              idempotencyKey: `ac-unmeasured-unpinned-${randomUUID()}`,
              input: {
                modelId: 'kling/kling-4.0',
                operation: 'video-edit',
                billing: 'managed',
                input: {
                  prompt: 'Edit fragmented clip',
                  resolution: '720p',
                  sourceVideo: { assetKey: unmeasuredUpload.assetKey },
                },
              },
            }),
          ).rejects.toMatchObject({ code: 'unmeasurable_input_video', statusCode: 422 });
          expect(await seedAudioEngine.getBalance(audioWs)).toEqual({
            availableMicros: 5_000_000 - 32_000 - 31_500,
            reservedMicros: 0,
            currency: 'USD',
          });
        } finally {
          await seedAudioEngine.close();
        }

        // 8. Fee-bearing managed settlement (5% policy) settles composite Atlas Cloud Nano Banana 3
        //    image-edit (2 ref images + grounding) and fractional 4.25s Seed Audio 1.5 WAV without stranding holds.
        const wav425 = makePcmWav(4.25);
        expect(inspectAudioDurationSeconds(wav425, 'audio/wav')).toBe(4.25);
        const policyId = 'atlas-fee-policy';
        const policyVersion = 1;
        const basisPoints = 500;
        const feeHooks: EngineCommercialHooks = {
          hasActiveBillingHold: async () => false,
          applyPlanFee(input, options, basePlan) {
            const plan = basePlan(input, options);
            if (plan.reservationMicros === null || (input.billing ?? 'managed') !== 'managed') {
              return { plan, snapshot: null };
            }
            const feeOf = (m: number) => Number((BigInt(m) * BigInt(basisPoints) + 9999n) / 10000n);
            const grossMicros = plan.reservationMicros + feeOf(plan.reservationMicros);
            return {
              plan: {
                ...plan,
                reservationMicros: grossMicros,
                candidates: plan.candidates.map((c) => {
                  const base =
                    plan.candidateReservationMicros?.[c.routeId] ?? c.estimatedCostMicros;
                  return base === null
                    ? c
                    : {
                        ...c,
                        billing: {
                          providerEstimateMicros: base,
                          nominalFeeEstimateMicros: feeOf(base),
                          customerEstimateMicros: base + feeOf(base),
                        },
                      };
                }),
              },
              snapshot: {
                policy: { id: policyId, version: policyVersion },
                service: 'direct',
                appliedBasisPoints: basisPoints,
              },
            };
          },
          feePolicy: {
            id: policyId,
            version: policyVersion,
            settleVerifiedCost(
              snapshot,
              { reservedMicros, customerCeilingMicros, evidence, expected },
            ) {
              for (const key of [
                'attemptId',
                'providerId',
                'deploymentId',
                'upstreamReference',
              ] as const) {
                if (evidence[key] !== expected[key]) return { status: 'pending' };
              }
              let amt: number;
              if (evidence.basis === 'provider-billed-usd') {
                if (evidence.currency !== 'USD') return { status: 'pending' };
                amt = Number(evidence.amountMicros);
                if (!Number.isSafeInteger(amt) || amt < 0) return { status: 'pending' };
              } else if (
                evidence.basis === 'verified-delivery-published-tariff' &&
                evidence.deliveryVerified === true &&
                evidence.currency === 'USD' &&
                (evidence.unit === 'image' || evidence.unit === 'output-second')
              ) {
                const unitRate = Number(evidence.unitRateMicros);
                const qty = Number(evidence.quantity);
                amt = Number(evidence.amountMicros);
                if (
                  !Number.isSafeInteger(unitRate) ||
                  !Number.isSafeInteger(qty) ||
                  qty < 1 ||
                  BigInt(unitRate) * BigInt(qty) !== BigInt(amt)
                ) {
                  return { status: 'pending' };
                }
              } else {
                return { status: 'pending' };
              }
              const ceiling = Math.min(reservedMicros, customerCeilingMicros);
              const nominalFeeMicros = Number(
                (BigInt(amt) * BigInt(snapshot.appliedBasisPoints) + 9999n) / 10000n,
              );
              const customerProviderDebitMicros = Math.min(amt, ceiling);
              const collectedFeeMicros = Math.min(
                nominalFeeMicros,
                Math.max(0, ceiling - customerProviderDebitMicros),
              );
              return {
                status: 'settled',
                statement: {
                  providerCostMicros: amt,
                  customerProviderDebitMicros,
                  nominalFeeMicros,
                  collectedFeeMicros,
                  waivedFeeMicros: nominalFeeMicros - collectedFeeMicros,
                  operatorOverrunMicros: Math.max(0, amt - customerProviderDebitMicros),
                  customerTotalMicros: customerProviderDebitMicros + collectedFeeMicros,
                  basis: evidence.basis,
                  evidence,
                },
              };
            },
          },
        };
        let failNextOwnedAudioRead = false;
        const flakyFeeStorage = Object.assign(Object.create(storage), {
          readOwnedOutput: async (jobId: string, storageKey: string) => {
            if (failNextOwnedAudioRead) {
              failNextOwnedAudioRead = false;
              throw new Error('Transient object storage read timeout');
            }
            return storage.readOwnedOutput(jobId, storageKey);
          },
        });
        let audioPredCount = 0;
        const alawWav = Buffer.from(wav425);
        alawWav.writeUInt16LE(6, 20); // A-law: valid RIFF/WAVE header, unsupported for PCM/float duration probe
        const feeEngine = isolated.bind(
          createEngine({
            databaseUrl: isolated.databaseUrl,
            storage: flakyFeeStorage,
            pollIntervalMs: 0,
            providerEnv: { ATLASCLOUD_API_KEY: 'ac-fee-key' },
            commercialHooks: feeHooks,
            delivery: {
              maxAttempts: 1,
              download: async (source) =>
                source.url.endsWith('corrupt.wav')
                  ? alawWav
                  : source.url.endsWith('.wav')
                    ? wav425
                    : validPng,
            },
            adapters: [
              createAtlasCloudAdapter({
                env: { ATLASCLOUD_API_KEY: 'ac-fee-key' },
                fetch: async (input, init) => {
                  const url =
                    typeof input === 'string'
                      ? input
                      : input instanceof URL
                        ? input.href
                        : input.url;
                  if ((init?.method ?? 'GET') === 'POST') {
                    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
                    if (body.model === 'google/nano-banana-3/edit') {
                      return jsonResponse({ code: 200, data: { id: 'ac-fee-nb3-edit-1' } });
                    }
                    if (body.model === 'openai/gpt-image-2.5-sunburst/text-to-image') {
                      return jsonResponse({ code: 200, data: { id: 'ac-fee-gpt25-1' } });
                    }
                    if (body.model === 'minimax/h3-image/text-to-image') {
                      return jsonResponse({ code: 200, data: { id: 'ac-fee-mm-img-1' } });
                    }
                    if (body.text === 'Corrupt container clip.') {
                      return jsonResponse({ code: 200, data: { id: 'ac-fee-audio-corrupt' } });
                    }
                    audioPredCount += 1;
                    return jsonResponse({
                      code: 200,
                      data: { id: `ac-fee-audio-${audioPredCount}` },
                    });
                  }
                  if (url.endsWith('/prediction/ac-fee-nb3-edit-1')) {
                    return jsonResponse({
                      code: 200,
                      data: {
                        id: 'ac-fee-nb3-edit-1',
                        status: 'completed',
                        outputs: ['https://cdn.atlascloud.ai/nb3-edit.png'],
                      },
                    });
                  }
                  if (url.endsWith('/prediction/ac-fee-gpt25-1')) {
                    return jsonResponse({
                      code: 200,
                      data: {
                        id: 'ac-fee-gpt25-1',
                        status: 'completed',
                        outputs: ['https://cdn.atlascloud.ai/gpt25.png'],
                      },
                    });
                  }
                  if (url.endsWith('/prediction/ac-fee-mm-img-1')) {
                    return jsonResponse({
                      code: 200,
                      data: {
                        id: 'ac-fee-mm-img-1',
                        status: 'completed',
                        outputs: ['https://cdn.atlascloud.ai/mm-img.png'],
                      },
                    });
                  }
                  if (url.endsWith('/prediction/ac-fee-audio-corrupt')) {
                    return jsonResponse({
                      code: 200,
                      data: {
                        id: 'ac-fee-audio-corrupt',
                        status: 'completed',
                        outputs: ['https://cdn.atlascloud.ai/corrupt.wav'],
                      },
                    });
                  }
                  const predId = url.split('/').pop()!;
                  return jsonResponse({
                    code: 200,
                    data: {
                      id: predId,
                      status: 'completed',
                      outputs: ['https://cdn.atlascloud.ai/speech-425.wav'],
                    },
                  });
                },
              }),
            ],
          }),
        );
        try {
          await feeEngine.pool.query(
            'ALTER TABLE mr_jobs ADD COLUMN IF NOT EXISTS fee_admission jsonb, ADD COLUMN IF NOT EXISTS fee_settlement jsonb, ADD COLUMN IF NOT EXISTS fee_cost_evidence jsonb;',
          );
          await feeEngine.initialize();
          const feeWs = `ac-fee-ws-${randomUUID()}`;
          await feeEngine.ensureWorkspace(feeWs, 5_000_000);
          const refImg1 = await privateReadyInputFixture(feeEngine, feeWs, 'image/png');
          const refImg2 = await privateReadyInputFixture(feeEngine, feeWs, 'image/png');
          const nb3FeeJob = await feeEngine.submit({
            workspaceId: feeWs,
            idempotencyKey: `ac-fee-nb3-${randomUUID()}`,
            input: {
              modelId: 'google/nano-banana-3',
              operation: 'image-edit',
              routeId: 'atlascloud-undisclosed/google-nano-banana-3',
              routing: { fallback: false },
              billing: 'managed',
              feeAcceptance: { policyId, policyVersion },
              input: {
                prompt: 'Compose both studio objects with grounding',
                resolution: '1K',
                grounding: true,
                references: [
                  { type: 'image', asset: { assetKey: refImg1.assetKey } },
                  { type: 'image', asset: { assetKey: refImg2.assetKey } },
                ],
              },
            },
          });
          // The hold has at most one token per byte of the prompt, the bill has a typical number.
          expect(nb3FeeJob.reservedMicros).toBe(52_385);
          const settledNb3Fee = await workUntilJob(
            feeEngine,
            feeWs,
            nb3FeeJob.id,
            (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
          );
          expect(settledNb3Fee.settledMicros).toBe(52_273);
          expect(settledNb3Fee.billing).toMatchObject({
            costStatus: 'published-tariff',
            providerCostMicros: 49_783,
            collectedFeeMicros: 2_490,
          });

          const audioFeeJob = await feeEngine.submit({
            workspaceId: feeWs,
            idempotencyKey: `ac-fee-audio-${randomUUID()}`,
            input: {
              modelId: 'bytedance/seed-audio-1.5',
              operation: 'text-to-speech',
              routeId: 'atlascloud-undisclosed/bytedance-seed-audio-1.5',
              routing: { fallback: false },
              billing: 'managed',
              feeAcceptance: { policyId, policyVersion },
              input: {
                prompt: 'Fractional four point two five second voice clip.',
                outputFormat: 'wav',
              },
            },
          });
          const settledAudioFee = await workUntilJob(
            feeEngine,
            feeWs,
            audioFeeJob.id,
            (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
          );
          expect(settledAudioFee.settledMicros).toBe(14_280);
          expect(settledAudioFee.billing).toMatchObject({
            costStatus: 'published-tariff',
            providerCostMicros: 13_600,
            collectedFeeMicros: 680,
          });

          // Token-priced GPT Image 2.5 Sunburst and hybrid MiniMax H3 Image also auto-settle
          // under fee-bearing policies and release unused reservation headroom.
          const gpt25FeeJob = await feeEngine.submit({
            workspaceId: feeWs,
            idempotencyKey: `ac-fee-gpt25-${randomUUID()}`,
            input: {
              modelId: 'openai/gpt-image-2.5-sunburst',
              operation: 'text-to-image',
              routeId: 'atlascloud-undisclosed/openai-gpt-image-2.5-sunburst',
              routing: { fallback: false },
              billing: 'managed',
              feeAcceptance: { policyId, policyVersion },
              input: {
                prompt: 'Minimal ceramic teacup on linen',
                resolution: '1K',
                quality: 'medium',
                outputFormat: 'png',
              },
            },
          });
          const settledGpt25Fee = await workUntilJob(
            feeEngine,
            feeWs,
            gpt25FeeJob.id,
            (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
          );
          expect(settledGpt25Fee.settledMicros).toBeGreaterThan(0);
          expect(settledGpt25Fee.settledMicros).toBeLessThan(gpt25FeeJob.reservedMicros!);
          expect(settledGpt25Fee.billing?.costStatus).toBe('published-tariff');

          const mmImgFeeJob = await feeEngine.submit({
            workspaceId: feeWs,
            idempotencyKey: `ac-fee-mm-img-${randomUUID()}`,
            input: {
              modelId: 'minimax/h3-image',
              operation: 'text-to-image',
              routeId: 'atlascloud-undisclosed/minimax-h3-image',
              routing: { fallback: false },
              billing: 'managed',
              feeAcceptance: { policyId, policyVersion },
              input: {
                prompt: 'Sunlit mountain cabin in winter',
                resolution: '1K',
                outputFormat: 'png',
              },
            },
          });
          const settledMmImgFee = await workUntilJob(
            feeEngine,
            feeWs,
            mmImgFeeJob.id,
            (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
          );
          expect(settledMmImgFee.settledMicros).toBeGreaterThan(0);
          expect(settledMmImgFee.settledMicros).toBeLessThanOrEqual(mmImgFeeJob.reservedMicros!);
          expect(settledMmImgFee.billing?.costStatus).toBe('published-tariff');

          // Transient storage read failure on a fee-bearing Seed Audio 1.5 job without cached receipt
          // container duration keeps billing_poll_pending = true and settles cleanly once storage recovers.
          const flakyAudioJob = await feeEngine.submit({
            workspaceId: feeWs,
            idempotencyKey: `ac-fee-audio-retry-${randomUUID()}`,
            input: {
              modelId: 'bytedance/seed-audio-1.5',
              operation: 'text-to-speech',
              routeId: 'atlascloud-undisclosed/bytedance-seed-audio-1.5',
              routing: { fallback: false },
              billing: 'managed',
              feeAcceptance: { policyId, policyVersion },
              input: {
                prompt: 'Transient read retry clip.',
                outputFormat: 'wav',
              },
            },
          });
          // Let the real submit phase run first (creates attempt_count=1 & freezes credentials),
          // then simulate a delivered Seed Audio job whose receipt lacks cached container duration
          // and awaits deferred billing settlement via storage.readOwnedOutput.
          expect(await feeEngine.workOnce()).toBe(true);
          const deliveredWav = await storage.putOutput({
            jobId: flakyAudioJob.id,
            bytes: wav425,
            mediaType: 'audio/wav',
          });
          await feeEngine.pool.query(
            `UPDATE mr_jobs
               SET status = 'succeeded',
                   delivery_status = 'available',
                   outputs = $2::jsonb,
                   output_evidence = '[]'::jsonb,
                   billing_poll_pending = true,
                   next_poll_at = now() - interval '1 second',
                   settled_micros = NULL
             WHERE id = $1`,
            [flakyAudioJob.id, JSON.stringify([deliveredWav])],
          );
          failNextOwnedAudioRead = true;
          await feeEngine.workOnce();
          const pendingRow = await feeEngine.pool.query<{
            billing_poll_pending: boolean;
            settled_micros: number | null;
          }>('SELECT billing_poll_pending, settled_micros FROM mr_jobs WHERE id = $1', [
            flakyAudioJob.id,
          ]);
          expect(pendingRow.rows[0]?.settled_micros).toBeNull();
          expect(pendingRow.rows[0]?.billing_poll_pending).toBe(true);
          // Make the retry immediately eligible and run the worker again; storage now succeeds.
          await feeEngine.pool.query(
            "UPDATE mr_jobs SET next_poll_at = now() - interval '1 second' WHERE id = $1",
            [flakyAudioJob.id],
          );
          const retriedAudio = await workUntilJob(
            feeEngine,
            feeWs,
            flakyAudioJob.id,
            (j) => j.settledMicros !== null,
          );
          expect(retriedAudio.settledMicros).toBe(14_280);
          expect(retriedAudio.billing).toMatchObject({
            costStatus: 'published-tariff',
            providerCostMicros: 13_600,
            collectedFeeMicros: 680,
          });
          const clearedRetryRow = await feeEngine.pool.query<{ billing_poll_pending: boolean }>(
            'SELECT billing_poll_pending FROM mr_jobs WHERE id = $1',
            [flakyAudioJob.id],
          );
          expect(clearedRetryRow.rows[0]?.billing_poll_pending).toBe(false);

          // Permanently unreadable/corrupt audio bytes must NOT spin billing_poll_pending forever.
          const corruptAudioJob = await feeEngine.submit({
            workspaceId: feeWs,
            idempotencyKey: `ac-fee-audio-corrupt-${randomUUID()}`,
            input: {
              modelId: 'bytedance/seed-audio-1.5',
              operation: 'text-to-speech',
              routeId: 'atlascloud-undisclosed/bytedance-seed-audio-1.5',
              routing: { fallback: false },
              billing: 'managed',
              feeAcceptance: { policyId, policyVersion },
              input: {
                prompt: 'Corrupt container clip.',
                outputFormat: 'wav',
              },
            },
          });
          const corruptAudioDone = await workUntilJob(
            feeEngine,
            feeWs,
            corruptAudioJob.id,
            (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
          );
          expect(corruptAudioDone.settledMicros).toBeNull();
          const corruptRow = await feeEngine.pool.query<{ billing_poll_pending: boolean }>(
            'SELECT billing_poll_pending FROM mr_jobs WHERE id = $1',
            [corruptAudioJob.id],
          );
          expect(corruptRow.rows[0]?.billing_poll_pending).toBe(false);

          expect(await feeEngine.getBalance(feeWs)).toEqual({
            availableMicros:
              5_000_000 -
              52_273 -
              14_280 -
              settledGpt25Fee.settledMicros! -
              settledMmImgFee.settledMicros! -
              14_280 -
              corruptAudioJob.reservedMicros!,
            reservedMicros: corruptAudioJob.reservedMicros!,
            currency: 'USD',
          });
        } finally {
          await feeEngine.close();
        }

        // Default (non-injected) adapters with fee_admission: verify provider-billed-usd settles
        // automatically for Seed Audio 1.5 (pending -> charged re-read), US Seedance 2.0, and
        // fixed-tariff Seedream 5.0 Flash without leaving holds stuck.
        let defaultSubmitCount = 0;
        let defaultAudioPolls = 0;
        const defaultSubmitById = new Map<string, string>();
        const defaultFeeEngine = isolated.bind(
          createEngine({
            databaseUrl: isolated.databaseUrl,
            storage,
            pollIntervalMs: 0,
            vaultKey: '0'.repeat(64),
            providerEnv: { ATLASCLOUD_API_KEY: 'ac-default-key' },
            delivery: {
              maxAttempts: 1,
              download: async (source) => {
                if (source.mediaType === 'audio/wav') return makePcmWav(2.06);
                if (source.mediaType === 'video/mp4') return validMp4;
                return validPng;
              },
            },
            commercialHooks: feeHooks,
            providerFetch: async (url, init) => {
              const href = String(url);
              if (init?.method === 'POST') {
                const body = JSON.parse(String(init.body ?? '{}')) as { model?: string };
                const id = `pred-default-${++defaultSubmitCount}`;
                defaultSubmitById.set(id, body.model ?? '');
                return jsonResponse({ code: 200, data: { id, status: 'processing' } });
              }
              const predId = decodeURIComponent(href.split('/prediction/')[1] ?? '');
              const model = defaultSubmitById.get(predId) ?? '';
              if (model === 'bytedance/seed-audio-1.5/text-to-audio') {
                defaultAudioPolls += 1;
                if (defaultAudioPolls === 1) {
                  return jsonResponse({
                    code: 200,
                    data: {
                      id: predId,
                      status: 'completed',
                      outputs: ['https://cdn.atlascloud.ai/default/audio.wav'],
                      charge_status: 'pending',
                      duration: 2.06,
                    },
                  });
                }
                return jsonResponse({
                  code: 200,
                  data: {
                    id: predId,
                    status: 'completed',
                    outputs: ['https://cdn.atlascloud.ai/default/audio.wav'],
                    charge_status: 'charged',
                    price: '0.0096',
                    duration: 2.06,
                    billed_duration: 3,
                  },
                });
              }
              if (model === 'bytedance/seedance-2.0-us/text-to-video') {
                return jsonResponse({
                  code: 200,
                  data: {
                    id: predId,
                    status: 'completed',
                    outputs: ['https://cdn.atlascloud.ai/default/us-seedance.mp4'],
                    completion_tokens: 40_594,
                    charge_status: 'charged',
                    price: '0.5114844',
                  },
                });
              }
              return jsonResponse({
                code: 200,
                data: {
                  id: predId,
                  status: 'completed',
                  outputs: ['https://cdn.atlascloud.ai/default/mug.png'],
                  charge_status: 'charged',
                  price: '0.0198',
                },
              });
            },
          }),
        );
        try {
          await defaultFeeEngine.initialize();
          const defaultWs = `ac-default-fee-ws-${randomUUID()}`;
          await defaultFeeEngine.ensureWorkspace(defaultWs, 5_000_000);

          const defAudio = await defaultFeeEngine.submit({
            workspaceId: defaultWs,
            idempotencyKey: `ac-def-audio-${randomUUID()}`,
            input: {
              modelId: 'bytedance/seed-audio-1.5',
              operation: 'text-to-speech',
              routeId: 'atlascloud-undisclosed/bytedance-seed-audio-1.5',
              routing: { fallback: false },
              billing: 'managed',
              feeAcceptance: { policyId, policyVersion },
              input: { prompt: 'OpenGen live check.', outputFormat: 'wav' },
            },
          });
          const defAudioDone = await workUntilJob(
            defaultFeeEngine,
            defaultWs,
            defAudio.id,
            (j) => j.status === 'succeeded' && j.settledMicros !== null,
          );
          expect(defaultAudioPolls).toBeGreaterThanOrEqual(2);
          expect(defAudioDone).toMatchObject({
            settledMicros: 10_080, // 9,600 + 5% (480)
            billing: {
              costStatus: 'verified',
              providerCostMicros: 9_600,
              collectedFeeMicros: 480,
            },
          });

          const defSeedance = await defaultFeeEngine.submit({
            workspaceId: defaultWs,
            idempotencyKey: `ac-def-sd-${randomUUID()}`,
            input: {
              modelId: 'bytedance/seedance-2.0',
              operation: 'text-to-video',
              routeId: 'atlascloud-us/bytedance-seedance-2.0',
              routing: { fallback: false },
              billing: 'managed',
              feeAcceptance: { policyId, policyVersion },
              input: {
                prompt: 'Ocean ripples',
                resolution: '480p',
                duration: 4,
                aspectRatio: '16:9',
                audio: false,
              },
            },
          });
          const defSeedanceDone = await workUntilJob(
            defaultFeeEngine,
            defaultWs,
            defSeedance.id,
            (j) => j.status === 'succeeded' && j.settledMicros !== null,
          );
          expect(defSeedanceDone).toMatchObject({
            settledMicros: 537_060, // 511,485 + 5% (25,575)
            billing: {
              costStatus: 'verified',
              providerCostMicros: 511_485,
              collectedFeeMicros: 25_575,
            },
          });

          const defImg = await defaultFeeEngine.submit({
            workspaceId: defaultWs,
            idempotencyKey: `ac-def-img-${randomUUID()}`,
            input: {
              modelId: 'bytedance/seedream-5.0-flash',
              operation: 'text-to-image',
              routeId: 'atlascloud-undisclosed/bytedance-seedream-5.0-flash',
              routing: { fallback: false },
              billing: 'managed',
              feeAcceptance: { policyId, policyVersion },
              input: { prompt: 'Red ceramic mug', resolution: '2K', aspectRatio: '1:1' },
            },
          });
          const defImgDone = await workUntilJob(
            defaultFeeEngine,
            defaultWs,
            defImg.id,
            (j) => j.status === 'succeeded' && j.settledMicros !== null,
          );
          expect(defImgDone).toMatchObject({
            settledMicros: 20_790, // 19,800 + 5% (990)
            billing: {
              costStatus: 'verified',
              providerCostMicros: 19_800,
              collectedFeeMicros: 990,
            },
          });

          expect(await defaultFeeEngine.getBalance(defaultWs)).toEqual({
            availableMicros: 5_000_000 - 10_080 - 537_060 - 20_790,
            reservedMicros: 0,
            currency: 'USD',
          });
          const upstreamRows = (
            await defaultFeeEngine.pool.query<{ id: string; upstream_cost_micros: string }>(
              'SELECT id, upstream_cost_micros FROM mr_jobs WHERE id = ANY($1::uuid[])',
              [[defAudio.id, defSeedance.id, defImg.id]],
            )
          ).rows;
          const upstreamById = new Map(
            upstreamRows.map((r) => [r.id, Number(r.upstream_cost_micros)]),
          );
          expect(upstreamById.get(defAudio.id)).toBe(9_600);
          expect(upstreamById.get(defSeedance.id)).toBe(511_485);
          expect(upstreamById.get(defImg.id)).toBe(19_800);
        } finally {
          await defaultFeeEngine.close();
        }

        // Default (non-injected) adapters WITHOUT fee_admission: verify delayed Atlas Cloud
        // charges settle at authoritative provider price (both via the single bounded re-read
        // and via deferred pollBilling when charge_status stays pending past the re-read)
        // instead of falling back to trimmed audio duration with null upstream_cost_micros.
        let nonFeeSubmitCount = 0;
        const nonFeePollsById = new Map<string, number>();
        const defaultNonFeeEngine = isolated.bind(
          createEngine({
            databaseUrl: isolated.databaseUrl,
            storage,
            pollIntervalMs: 0,
            vaultKey: '0'.repeat(64),
            providerEnv: { ATLASCLOUD_API_KEY: 'ac-default-nonfee-key' },
            delivery: {
              maxAttempts: 1,
              download: async () => makePcmWav(2.06),
            },
            providerFetch: async (url, init) => {
              const href = String(url);
              if (init?.method === 'POST') {
                const id = `pred-nonfee-${++nonFeeSubmitCount}`;
                return jsonResponse({ code: 200, data: { id, status: 'processing' } });
              }
              const predId = decodeURIComponent(href.split('/prediction/')[1] ?? '');
              const count = (nonFeePollsById.get(predId) ?? 0) + 1;
              nonFeePollsById.set(predId, count);
              // pred-nonfee-1 resolves on the bounded 2nd read inside poll() (plus 1 refresh read
              // during output capture = 3 total). pred-nonfee-2 stays pending through both poll()
              // reads AND the single output-refresh read (verifying refresh does not re-read),
              // then resolves on the 4th read via deferred pollBilling().
              const pendingThreshold = predId === 'pred-nonfee-1' ? 1 : 3;
              if (count <= pendingThreshold) {
                return jsonResponse({
                  code: 200,
                  data: {
                    id: predId,
                    status: 'completed',
                    outputs: [`https://cdn.atlascloud.ai/default/${predId}.wav`],
                    charge_status: 'pending',
                    duration: 2.06,
                  },
                });
              }
              return jsonResponse({
                code: 200,
                data: {
                  id: predId,
                  status: 'completed',
                  outputs: [`https://cdn.atlascloud.ai/default/${predId}.wav`],
                  charge_status: 'charged',
                  price: '0.0096',
                  duration: 2.06,
                  billed_duration: 3,
                },
              });
            },
          }),
        );
        try {
          await defaultNonFeeEngine.initialize();
          const nonFeeWs = `ac-default-nonfee-ws-${randomUUID()}`;
          await defaultNonFeeEngine.ensureWorkspace(nonFeeWs, 5_000_000);

          const quickAudio = await defaultNonFeeEngine.submit({
            workspaceId: nonFeeWs,
            idempotencyKey: `ac-nonfee-quick-${randomUUID()}`,
            input: {
              modelId: 'bytedance/seed-audio-1.5',
              operation: 'text-to-speech',
              routeId: 'atlascloud-undisclosed/bytedance-seed-audio-1.5',
              routing: { fallback: false },
              billing: 'managed',
              input: { prompt: 'Quick pending charge.', outputFormat: 'wav' },
            },
          });
          const quickDone = await workUntilJob(
            defaultNonFeeEngine,
            nonFeeWs,
            quickAudio.id,
            (j) =>
              j.status === 'succeeded' &&
              j.deliveryStatus === 'available' &&
              j.settledMicros !== null,
          );
          expect(nonFeePollsById.get('pred-nonfee-1')).toBe(3);
          expect(quickDone.deliveryStatus).toBe('available');
          expect(quickDone.settledMicros).toBe(9_600);

          const delayedAudio = await defaultNonFeeEngine.submit({
            workspaceId: nonFeeWs,
            idempotencyKey: `ac-nonfee-delayed-${randomUUID()}`,
            input: {
              modelId: 'bytedance/seed-audio-1.5',
              operation: 'text-to-speech',
              routeId: 'atlascloud-undisclosed/bytedance-seed-audio-1.5',
              routing: { fallback: false },
              billing: 'managed',
              input: { prompt: 'Delayed pending charge.', outputFormat: 'wav' },
            },
          });
          const delayedDelivered = await workUntilJob(
            defaultNonFeeEngine,
            nonFeeWs,
            delayedAudio.id,
            (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
          );
          expect(nonFeePollsById.get('pred-nonfee-2')).toBe(3);
          expect(delayedDelivered.settledMicros).toBeNull();
          const pendingDbRow = (
            await defaultNonFeeEngine.pool.query<{
              billing_poll_pending: boolean;
              upstream_cost_micros: string | null;
            }>('SELECT billing_poll_pending, upstream_cost_micros FROM mr_jobs WHERE id = $1', [
              delayedAudio.id,
            ])
          ).rows[0]!;
          expect(pendingDbRow.billing_poll_pending).toBe(true);
          expect(pendingDbRow.upstream_cost_micros).toBeNull();

          await defaultNonFeeEngine.pool.query(
            "UPDATE mr_jobs SET next_poll_at = now() - interval '1 second' WHERE id = $1",
            [delayedAudio.id],
          );
          const delayedSettled = await workUntilJob(
            defaultNonFeeEngine,
            nonFeeWs,
            delayedAudio.id,
            (j) => j.settledMicros !== null,
          );
          expect(nonFeePollsById.get('pred-nonfee-2')).toBe(4);
          expect(delayedSettled.settledMicros).toBe(9_600);

          expect(await defaultNonFeeEngine.getBalance(nonFeeWs)).toEqual({
            availableMicros: 5_000_000 - 9_600 - 9_600,
            reservedMicros: 0,
            currency: 'USD',
          });
          const nonFeeRows = (
            await defaultNonFeeEngine.pool.query<{
              id: string;
              upstream_cost_micros: string | null;
              billing_poll_pending: boolean;
            }>(
              'SELECT id, upstream_cost_micros, billing_poll_pending FROM mr_jobs WHERE id = ANY($1::uuid[])',
              [[quickAudio.id, delayedAudio.id]],
            )
          ).rows;
          const nonFeeById = new Map(nonFeeRows.map((r) => [r.id, r]));
          expect(Number(nonFeeById.get(quickAudio.id)?.upstream_cost_micros)).toBe(9_600);
          expect(nonFeeById.get(quickAudio.id)?.billing_poll_pending).toBe(false);
          expect(Number(nonFeeById.get(delayedAudio.id)?.upstream_cost_micros)).toBe(9_600);
          expect(nonFeeById.get(delayedAudio.id)?.billing_poll_pending).toBe(false);
        } finally {
          await defaultNonFeeEngine.close();
        }
      } finally {
        await engine.close();
        await isolated.close();
      }
    });
  },
);
