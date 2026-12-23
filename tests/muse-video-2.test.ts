import { describe, expect, it } from 'vitest';
import {
  boundedManagedRouteQuote,
  catalog,
  estimateGenerationPricing,
  getCollection,
  getModel,
  getRoute,
  getSeries,
  planGeneration,
  searchCatalog,
  withRoutePrivacyDisclosure,
} from '@media-router/catalog';
import {
  auditCatalogPricing,
  extractMetaPricing,
  extractPikaCatalogPricing,
} from '../packages/catalog/src/maintenance/pricing-audit';
import type { GenerateInput, Operation } from '@media-router/contracts';
import {
  GenerationValidationError,
  getGenerationSchema,
  parseGenerationRequest,
  validateRouteInput,
} from '@media-router/contracts/generation';
import {
  createFalAdapter,
  createMetaAdapter,
  createPikaAdapter,
  Engine,
  isListedPriceFallbackRoute,
  isOpaqueBillingRoute,
  listedPriceFallbackQuote,
  loadCoreMigrations,
  opaquePublishedTariffQuote,
  publishedTariffQuote,
  type AdapterContext,
  type EngineCommercialHooks,
} from '@media-router/engine';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { privateStorageFixture } from './helpers/private-storage.js';
import {
  computeControlRouteCompatibility,
  getReferencePromptTags,
} from '../apps/web/app/playground-fields';

const MODEL_ID = 'meta/muse-video-2';
const ROUTE_META = 'meta-undisclosed/meta-muse-video-2';
const ROUTE_FAL = 'fal-undisclosed/meta-muse-video-2';
const ROUTE_PIKA = 'pika-undisclosed/meta-muse-video-2';

const IMG_1 = { url: 'https://assets.example.com/character.png' } as const;
const IMG_2 = { url: 'https://assets.example.com/location.png' } as const;
const VID_1 = { url: 'https://assets.example.com/source.mp4' } as const;
const VID_2 = { url: 'https://assets.example.com/motion.mp4' } as const;
const AUD_1 = { url: 'https://assets.example.com/voice.wav' } as const;

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const minimalMp4 = (() => {
  const ftyp = Buffer.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
    0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32,
  ]);
  const mdat = Buffer.from([
    0x00, 0x00, 0x00, 0x10, 0x6d, 0x64, 0x61, 0x74, 1, 2, 3, 4, 5, 6, 7, 8,
  ]);
  return Buffer.concat([ftyp, mdat]);
})();

function makeContext(
  routeId: string,
  operation: Operation,
  inputArgs: GenerateInput['input'],
  extra: Partial<AdapterContext> = {},
): AdapterContext {
  const route = getRoute(routeId)!;
  const deployment = catalog.deployments.find((d) => d.id === route.deploymentId)!;
  return {
    jobId: '00000000-0000-4000-8000-000000000777',
    workspaceId: 'ws-muse-test',
    attempt: 1,
    route,
    deployment,
    input: {
      modelId: MODEL_ID,
      operation,
      routeId: route.id,
      billing: 'managed',
      input: inputArgs,
    },
    ...extra,
  };
}

describe('Meta Muse Video 2 catalog, contracts, adapters, billing, and pricing audit', () => {
  it('registers Meta provider, meta-undisclosed deployment, series, aliases, privacy, collections, and official-first route ordering', () => {
    const provider = catalog.providers.find((p) => p.id === 'meta');
    expect(provider).toEqual({
      id: 'meta',
      name: 'Meta',
      website: 'https://dev.meta.ai/',
    });
    const deployment = catalog.deployments.find((d) => d.id === 'meta-undisclosed');
    expect(deployment).toMatchObject({
      id: 'meta-undisclosed',
      providerId: 'meta',
      endpointRegion: 'undisclosed',
      scope: 'undisclosed',
      endpointTemplate: 'https://api.meta.ai/v1',
      credentialEnv: 'META_API_KEY',
    });

    const model = getModel(MODEL_ID);
    expect(model).toBeDefined();
    expect(model?.creator).toBe('Meta');
    expect(model?.authorProviderIds).toEqual(['meta']);
    expect(model?.aliases).toEqual(['muse-video-2', 'muse-video-2.0', 'meta/muse-video-2.0']);
    expect(getSeries('meta/muse-video-2')?.modelIds).toEqual([MODEL_ID]);

    const routes = catalog.routes.filter((r) => r.modelId === MODEL_ID);
    expect(routes.map((r) => r.id)).toEqual([ROUTE_META, ROUTE_FAL, ROUTE_PIKA]);
    expect(routes[0]?.status).toBe('live-verified');
    expect(routes[1]?.status).toBe('live-verified');
    expect(routes[2]?.status).toBe('documented');
    for (const r of routes.slice(0, 2)) {
      expect(r.liveVerification).toEqual({
        checkedAt: '2026-12-16',
        operation: 'text-to-video',
        resolution: '720p',
        duration: 4,
      });
    }
    expect(routes[2]?.liveVerification).toBeUndefined();
    expect(routes[0]?.upstreamModelId).toBe('muse-video-2.0');
    expect(routes[1]?.upstreamEndpoints).toEqual({
      'text-to-video': 'meta/muse-video-2/text-to-video',
      'image-to-video': 'meta/muse-video-2/image-to-video',
      'reference-to-video': 'meta/muse-video-2/reference-to-video',
      'video-edit': 'meta/muse-video-2/video-to-video',
      'video-extend': 'meta/muse-video-2/continue-video',
    });
    expect(routes[2]?.upstreamEndpoints).toEqual({
      'text-to-video': 'meta/muse-video-2.0/text-to-video',
      'image-to-video': 'meta/muse-video-2.0/image-to-video',
      'reference-to-video': 'meta/muse-video-2.0/reference-to-video',
      'video-edit': 'meta/muse-video-2.0/video-to-video',
      'video-extend': 'meta/muse-video-2.0/video-extension',
    });

    // Aliases resolve cleanly to canonical unified fal and Pika routes
    expect(getRoute('fal-undisclosed/meta/muse-video-2/text-to-video')?.id).toBe(ROUTE_FAL);
    expect(getRoute('fal-undisclosed/meta/muse-video-2/video-to-video')?.id).toBe(ROUTE_FAL);
    expect(getRoute('fal-undisclosed/meta/muse-video-2/continue-video')?.id).toBe(ROUTE_FAL);
    expect(getRoute('pika-undisclosed/meta/muse-video-2.0/text-to-video')?.id).toBe(ROUTE_PIKA);
    expect(getRoute('pika-undisclosed/meta/muse-video-2.0/video-to-video')?.id).toBe(ROUTE_PIKA);
    expect(getRoute('pika-undisclosed/meta/muse-video-2.0/video-extension')?.id).toBe(ROUTE_PIKA);

    // Search and curated collections include Muse Video 2
    expect(searchCatalog('muse video').some((m) => m.id === MODEL_ID)).toBe(true);
    expect(searchCatalog('muse-video-2.0').some((m) => m.id === MODEL_ID)).toBe(true);
    for (const slug of [
      'text-to-video',
      'image-to-video',
      'audio-enabled-video',
      'reference-consistent-video',
    ]) {
      expect(getCollection(slug)?.modelIds).toContain(MODEL_ID);
    }

    // Privacy disclosure honestly notes Standard mode, no ZDR, and 30-day retention while keeping unverified facts null
    const disclosed = withRoutePrivacyDisclosure(routes[0]!);
    expect(disclosed.privacyDisclosure.zeroDataRetention.value).toBeNull();
    expect(disclosed.privacyDisclosure.processingRegions.value).toBeNull();
    expect(disclosed.privacyDisclosure.notes.join(' ')).toContain('Standard mode');
    expect(disclosed.privacyDisclosure.notes.join(' ')).toContain('30 days');
  });

  it('enforces Muse Video 2 canonical schemas and route-specific contract restrictions', () => {
    const ajv = new Ajv2020({ strict: false, allErrors: true });
    addFormats(ajv);

    for (const op of [
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
    ] as const) {
      const schema = getGenerationSchema(MODEL_ID, op);
      expect(schema).toBeDefined();
      const validate = ajv.compile(schema!);
      expect(typeof validate).toBe('function');
    }

    // Rejects unsupported resolution, duration out of bounds, auto duration, seed, audio=false, lastFrame, previousJobId
    expect(() =>
      parseGenerationRequest({
        modelId: MODEL_ID,
        operation: 'text-to-video',
        input: { prompt: 'Test clip', resolution: '1080p', duration: 5 },
      }),
    ).toThrow(GenerationValidationError);
    expect(() =>
      parseGenerationRequest({
        modelId: MODEL_ID,
        operation: 'text-to-video',
        input: { prompt: 'Test clip', resolution: '720p', duration: 3 },
      }),
    ).toThrow(GenerationValidationError);
    expect(() =>
      parseGenerationRequest({
        modelId: MODEL_ID,
        operation: 'text-to-video',
        input: { prompt: 'Test clip', resolution: '720p', duration: 'auto' },
      }),
    ).toThrow(GenerationValidationError);
    expect(() =>
      parseGenerationRequest({
        modelId: MODEL_ID,
        operation: 'text-to-video',
        input: { prompt: 'Test clip', resolution: '720p', duration: 5, audio: false },
      }),
    ).toThrow(GenerationValidationError);
    expect(() =>
      parseGenerationRequest({
        modelId: MODEL_ID,
        operation: 'text-to-video',
        input: { prompt: 'Test clip', resolution: '720p', duration: 5, seed: 42 },
      }),
    ).toThrow(GenerationValidationError);
    expect(() =>
      parseGenerationRequest({
        modelId: MODEL_ID,
        operation: 'image-to-video',
        input: {
          prompt: 'Animate',
          firstFrame: IMG_1,
          lastFrame: IMG_2,
          resolution: '720p',
          duration: 5,
        },
      }),
    ).toThrow(GenerationValidationError);
    expect(() =>
      parseGenerationRequest({
        modelId: MODEL_ID,
        operation: 'video-extend',
        previousJobId: '00000000-0000-4000-8000-000000000123',
        input: { prompt: 'Continue', resolution: '720p', duration: 5 },
      }),
    ).toThrow(GenerationValidationError);

    // Route-specific checks: fal prompt caps & video-ref restrictions; Meta source aspect-ratio restrictions
    const metaRoute = getRoute(ROUTE_META)!;
    const falRoute = getRoute(ROUTE_FAL)!;

    expect(
      validateRouteInput(
        {
          modelId: MODEL_ID,
          operation: 'image-to-video',
          input: { prompt: 'a'.repeat(31_965), firstFrame: IMG_1, resolution: '720p', duration: 5 },
        },
        falRoute,
      ).some((i) => i.field === 'input.prompt'),
    ).toBe(true);
    expect(
      validateRouteInput(
        {
          modelId: MODEL_ID,
          operation: 'image-to-video',
          input: { prompt: 'a'.repeat(31_965), firstFrame: IMG_1, resolution: '720p', duration: 5 },
        },
        metaRoute,
      ),
    ).toEqual([]);

    expect(
      validateRouteInput(
        {
          modelId: MODEL_ID,
          operation: 'reference-to-video',
          input: {
            prompt: 'Follow @Video1 motion',
            references: [{ type: 'video', asset: VID_1 }],
            resolution: '720p',
            duration: 6,
          },
        },
        falRoute,
      ).some((i) => i.code === 'unsupported_reference_type'),
    ).toBe(true);
    expect(
      validateRouteInput(
        {
          modelId: MODEL_ID,
          operation: 'reference-to-video',
          input: {
            prompt: 'Follow @Video1 motion',
            references: [{ type: 'video', asset: VID_1 }],
            resolution: '720p',
            duration: 6,
          },
        },
        metaRoute,
      ),
    ).toEqual([]);

    expect(
      validateRouteInput(
        {
          modelId: MODEL_ID,
          operation: 'image-to-video',
          input: {
            prompt: 'Animate @Image1',
            firstFrame: IMG_1,
            aspectRatio: 'source',
            resolution: '720p',
            duration: 5,
          },
        },
        metaRoute,
      ).some((i) => i.field === 'input.aspectRatio'),
    ).toBe(true);
    expect(
      validateRouteInput(
        {
          modelId: MODEL_ID,
          operation: 'image-to-video',
          input: {
            prompt: 'Animate @Image1',
            firstFrame: IMG_1,
            aspectRatio: 'source',
            resolution: '720p',
            duration: 5,
          },
        },
        falRoute,
      ),
    ).toEqual([]);
  });

  it('submits and polls all five operations through the official Meta adapter', async () => {
    const requests: Array<{ url: string; method: string; auth: string | null; body?: unknown }> =
      [];
    let pollStep = 0;
    const adapter = createMetaAdapter({
      env: { META_API_KEY: 'meta-fixture-key' },
      fetch: async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const headers = new Headers(init?.headers);
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        requests.push({ url, method, auth: headers.get('Authorization'), body });
        if (method === 'POST' && url === 'https://api.meta.ai/v1/videos') {
          return jsonResponse({ id: 'video_meta_001', status: 'queued', model: 'muse-video-2.0' });
        }
        if (method === 'GET' && url === 'https://api.meta.ai/v1/videos/video_meta_001') {
          pollStep += 1;
          if (pollStep === 1) return jsonResponse({ id: 'video_meta_001', status: 'queued' });
          if (pollStep === 2) return jsonResponse({ id: 'video_meta_001', status: 'in_progress' });
          return jsonResponse({
            id: 'video_meta_001',
            status: 'completed',
            seconds: '5',
            size: '1280x720',
          });
        }
        if (method === 'GET' && url === 'https://api.meta.ai/v1/videos/video_policy_fail') {
          return jsonResponse({
            id: 'video_policy_fail',
            status: 'failed',
            error: {
              code: 'content_policy_violation',
              message: 'Blocked by safety check',
              retryable: false,
            },
          });
        }
        return jsonResponse({ error: { message: 'Not found' } }, 404);
      },
    });

    const route = getRoute(ROUTE_META)!;
    const deployment = catalog.deployments.find((d) => d.id === route.deploymentId)!;
    expect(adapter.isConfigured(route, deployment)).toBe(true);
    expect(
      createMetaAdapter({ env: { MODEL_API_KEY: 'meta-fallback-key' } }).isConfigured(
        route,
        deployment,
      ),
    ).toBe(true);
    expect(createMetaAdapter({ env: {} }).isConfigured(route, deployment)).toBe(false);

    // 1. text-to-video
    const t2v = await adapter.submit(
      makeContext(ROUTE_META, 'text-to-video', {
        prompt: 'A quiet diner at midnight.',
        duration: 5,
        resolution: '720p',
        aspectRatio: '16:9',
      }),
    );
    expect(t2v.upstreamId).toBe('video_meta_001');
    expect(requests[0]?.auth).toBe('Bearer meta-fixture-key');
    expect(requests[0]?.body).toMatchObject({
      model: 'muse-video-2.0',
      prompt: 'A quiet diner at midnight.',
      duration: 5,
      resolution: '720p',
      ratio: '16:9',
    });
    expect((requests[0]?.body as Record<string, unknown>).safety_identifier).toMatch(
      /^[a-f0-9]{64}$/,
    );

    // 2. image-to-video (auto-prepends @Image1 when omitted; preserves when already referenced)
    await adapter.submit(
      makeContext(ROUTE_META, 'image-to-video', {
        prompt: 'The camera slowly pushes in.',
        firstFrame: IMG_1,
        duration: 6,
        resolution: '720p',
        aspectRatio: '9:16',
      }),
    );
    expect(requests[1]?.body).toMatchObject({
      prompt: 'Open on @Image1 as the first frame. The camera slowly pushes in.',
      reference_images: [{ image_url: IMG_1.url }],
      ratio: '9:16',
      resolution: '720p',
    });

    await adapter.submit(
      makeContext(ROUTE_META, 'image-to-video', {
        prompt: 'Start on @Image1 as rain falls.',
        firstFrame: IMG_1,
        duration: 6,
        resolution: '720p',
        aspectRatio: '16:9',
      }),
    );
    expect((requests[2]?.body as Record<string, unknown>).prompt).toBe(
      'Start on @Image1 as rain falls.',
    );

    // 3. reference-to-video (images + video + audio)
    await adapter.submit(
      makeContext(ROUTE_META, 'reference-to-video', {
        prompt: 'Character from @Image1 moves like @Video1 speaking with @Audio1.',
        references: [
          { type: 'image', asset: IMG_1 },
          { type: 'video', asset: VID_1 },
          { type: 'audio', asset: AUD_1 },
        ],
        duration: 8,
        resolution: '720p',
        aspectRatio: '21:9',
      }),
    );
    expect(requests[3]?.body).toMatchObject({
      reference_images: [{ image_url: IMG_1.url }],
      reference_videos: [{ video_url: VID_1.url }],
      reference_audios: [{ audio_url: AUD_1.url }],
      ratio: '21:9',
      duration: 8,
    });

    // 4. video-edit (single sourceVideo with aspectRatio='source' omits ratio & resolution; multi-video sends [sourceVideo, ...videoRefs])
    await adapter.submit(
      makeContext(ROUTE_META, 'video-edit', {
        prompt: 'Restyle @Video1 as watercolor.',
        sourceVideo: VID_1,
        duration: 5,
        resolution: '720p',
        aspectRatio: 'source',
      }),
    );
    expect(requests[4]?.body).toMatchObject({
      reference_videos: [{ video_url: VID_1.url }],
      duration: 5,
    });
    expect((requests[4]?.body as Record<string, unknown>).ratio).toBeUndefined();
    expect((requests[4]?.body as Record<string, unknown>).resolution).toBeUndefined();

    await adapter.submit(
      makeContext(ROUTE_META, 'video-edit', {
        prompt: 'Restyle @Video1 with motion from @Video2 and person from @Image1.',
        sourceVideo: VID_1,
        references: [
          { type: 'video', asset: VID_2 },
          { type: 'image', asset: IMG_1 },
        ],
        duration: 5,
        resolution: '720p',
        aspectRatio: '16:9',
      }),
    );
    expect(requests[5]?.body).toMatchObject({
      reference_videos: [{ video_url: VID_1.url }, { video_url: VID_2.url }],
      reference_images: [{ image_url: IMG_1.url }],
      ratio: '16:9',
      resolution: '720p',
    });

    // 5. video-extend (maps sourceVideo to previous_video)
    await adapter.submit(
      makeContext(ROUTE_META, 'video-extend', {
        prompt: 'Continue from the previous video with @Image2.',
        sourceVideo: VID_1,
        references: [
          { type: 'image', asset: IMG_2 },
          { type: 'audio', asset: AUD_1 },
        ],
        duration: 10,
        resolution: '720p',
        aspectRatio: 'source',
      }),
    );
    expect(requests[6]?.body).toMatchObject({
      previous_video: { video_url: VID_1.url },
      reference_images: [{ image_url: IMG_2.url }],
      reference_audios: [{ audio_url: AUD_1.url }],
      duration: 10,
    });
    expect((requests[6]?.body as Record<string, unknown>).ratio).toBeUndefined();

    // Poll lifecycle
    const pollCtx = {
      ...makeContext(ROUTE_META, 'text-to-video', { prompt: 'x', duration: 5 }),
      upstreamId: 'video_meta_001',
    };
    expect(await adapter.poll(pollCtx)).toMatchObject({
      status: 'running',
      progress: { providerPhase: 'queued' },
    });
    expect(await adapter.poll(pollCtx)).toMatchObject({
      status: 'running',
      progress: { providerPhase: 'processing' },
    });
    expect(await adapter.poll(pollCtx)).toMatchObject({
      status: 'succeeded',
      billedCostMicros: null,
      outputs: [
        {
          url: 'https://api.meta.ai/v1/videos/video_meta_001/content',
          mediaType: 'video/mp4',
        },
      ],
    });
    expect(await adapter.poll({ ...pollCtx, upstreamId: 'video_policy_fail' })).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      structuredError: {
        code: 'provider_policy_rejected',
        category: 'policy',
        providerCode: 'content_policy_violation',
      },
      billedCostMicros: null,
    });
  });

  it('classifies official Meta preflight, credential, HTTP 4xx, and async poll failures without leaking upstream text', async () => {
    const promptSentinel = 'private-prompt-sentinel';
    const unconfigured = createMetaAdapter({ env: {} });
    await expect(
      unconfigured.submit(makeContext(ROUTE_META, 'text-to-video', { prompt: 'x', duration: 5 })),
    ).rejects.toMatchObject({
      failureCategory: 'technical',
      providerCode: 'authentication_error',
      verifiedZeroBill: true,
    });

    const preflightAdapter = createMetaAdapter({ env: { META_API_KEY: 'meta-key' } });
    await expect(
      preflightAdapter.submit(
        makeContext(ROUTE_META, 'text-to-video', { prompt: 'x', duration: 3 }),
      ),
    ).rejects.toMatchObject({
      failureCategory: 'invalid',
      providerCode: 'unsupported_duration',
      field: 'input.duration',
      verifiedZeroBill: true,
    });

    const httpFailureAdapter = createMetaAdapter({
      env: { META_API_KEY: 'meta-key' },
      fetch: async (input) => {
        const url = String(input);
        if (url.endsWith('/videos')) {
          return jsonResponse(
            {
              error: {
                code: 'invalid_request',
                param: 'previous_video',
                message: `Bad video for ${promptSentinel}`,
              },
            },
            400,
          );
        }
        if (url.includes('video_user_blocked')) {
          return jsonResponse({
            id: 'video_user_blocked',
            status: 'failed',
            error: { code: 'user_blocked', message: `Blocked ${promptSentinel}` },
          });
        }
        if (url.includes('video_overloaded')) {
          return jsonResponse({
            id: 'video_overloaded',
            status: 'failed',
            error: { code: 'service_overloaded', message: `Overloaded ${promptSentinel}` },
          });
        }
        return jsonResponse({
          id: 'video_invalid',
          status: 'failed',
          error: {
            code: 'invalid_request',
            param: 'previous_video',
            message: `Invalid previous_video ${promptSentinel}`,
          },
        });
      },
    });

    let submitErr: unknown;
    try {
      await httpFailureAdapter.submit(
        makeContext(ROUTE_META, 'text-to-video', { prompt: 'x', duration: 5 }),
      );
    } catch (err) {
      submitErr = err;
    }
    expect(submitErr).toMatchObject({
      failureCategory: 'invalid',
      field: 'input.sourceVideo',
      verifiedZeroBill: true,
    });
    expect(JSON.stringify(submitErr)).not.toContain(promptSentinel);

    const pollCtx = makeContext(ROUTE_META, 'text-to-video', { prompt: 'x', duration: 5 });
    const blocked = await httpFailureAdapter.poll({ ...pollCtx, upstreamId: 'video_user_blocked' });
    expect(blocked).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      structuredError: {
        code: 'provider_policy_rejected',
        providerCode: 'content_policy_violation',
      },
      billedCostMicros: null,
    });
    expect(JSON.stringify(blocked)).not.toContain(promptSentinel);

    const overloaded = await httpFailureAdapter.poll({
      ...pollCtx,
      upstreamId: 'video_overloaded',
    });
    expect(overloaded).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      structuredError: {
        code: 'provider_failed',
        providerCode: 'provider_overloaded',
      },
      billedCostMicros: null,
    });
    expect(JSON.stringify(overloaded)).not.toContain(promptSentinel);

    const invalidPoll = await httpFailureAdapter.poll({ ...pollCtx, upstreamId: 'video_invalid' });
    expect(invalidPoll).toMatchObject({
      status: 'failed',
      failureCategory: 'invalid',
      structuredError: {
        code: 'provider_invalid_input',
        field: 'input.sourceVideo',
      },
      billedCostMicros: null,
    });
    expect(JSON.stringify(invalidPoll)).not.toContain(promptSentinel);
  });

  it('submits and polls all five Muse Video 2 operations through the fal adapter', async () => {
    const calls: Array<{ url: string; method: string; body?: unknown }> = [];
    const adapter = createFalAdapter({
      env: { FAL_KEY: 'fal-test-key' },
      fetch: async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ url, method, body });
        if (method === 'POST') return jsonResponse({ request_id: 'fal-muse-req-1' });
        if (url.endsWith('/status')) return jsonResponse({ status: 'COMPLETED' });
        return jsonResponse({
          video: {
            url: 'https://v3.fal.media/files/muse-video-2/output.mp4',
            content_type: 'video/mp4',
          },
        });
      },
    });

    const falRoute = getRoute(ROUTE_FAL)!;
    const falDeployment = catalog.deployments.find((d) => d.id === falRoute.deploymentId)!;
    expect(adapter.isConfigured(falRoute, falDeployment)).toBe(true);

    // 1. text-to-video
    await adapter.submit(
      makeContext(ROUTE_FAL, 'text-to-video', {
        prompt: 'A red apple rolls across a wooden table.',
        duration: 5,
        resolution: '720p',
        aspectRatio: '16:9',
      }),
    );
    expect(calls[0]?.url).toBe('https://queue.fal.run/meta/muse-video-2/text-to-video');
    expect(calls[0]?.body).toEqual({
      prompt: 'A red apple rolls across a wooden table.',
      duration: 5,
      resolution: '720p',
      aspect_ratio: '16:9',
    });

    // 2. image-to-video (omits aspect_ratio when source)
    await adapter.submit(
      makeContext(ROUTE_FAL, 'image-to-video', {
        prompt: 'The subject smiles slowly.',
        firstFrame: IMG_1,
        duration: 6,
        resolution: '720p',
        aspectRatio: 'source',
      }),
    );
    expect(calls[1]?.url).toBe('https://queue.fal.run/meta/muse-video-2/image-to-video');
    expect(calls[1]?.body).toEqual({
      prompt: 'The subject smiles slowly.',
      duration: 6,
      resolution: '720p',
      image_url: IMG_1.url,
    });

    // 3. reference-to-video
    await adapter.submit(
      makeContext(ROUTE_FAL, 'reference-to-video', {
        prompt: 'Person from @Image1 speaks in @Audio1.',
        references: [
          { type: 'image', asset: IMG_1 },
          { type: 'audio', asset: AUD_1 },
        ],
        duration: 7,
        resolution: '720p',
        aspectRatio: '9:16',
      }),
    );
    expect(calls[2]?.url).toBe('https://queue.fal.run/meta/muse-video-2/reference-to-video');
    expect(calls[2]?.body).toEqual({
      prompt: 'Person from @Image1 speaks in @Audio1.',
      duration: 7,
      resolution: '720p',
      aspect_ratio: '9:16',
      reference_image_urls: [IMG_1.url],
      reference_audio_urls: [AUD_1.url],
    });

    // 4. video-edit -> video-to-video
    await adapter.submit(
      makeContext(ROUTE_FAL, 'video-edit', {
        prompt: 'Turn @Video1 into winter snow using @Video2 motion.',
        sourceVideo: VID_1,
        references: [
          { type: 'video', asset: VID_2 },
          { type: 'image', asset: IMG_1 },
          { type: 'audio', asset: AUD_1 },
        ],
        duration: 8,
        resolution: '720p',
        aspectRatio: 'source',
      }),
    );
    expect(calls[3]?.url).toBe('https://queue.fal.run/meta/muse-video-2/video-to-video');
    expect(calls[3]?.body).toEqual({
      prompt: 'Turn @Video1 into winter snow using @Video2 motion.',
      duration: 8,
      resolution: '720p',
      video_urls: [VID_1.url, VID_2.url],
      reference_image_urls: [IMG_1.url],
      reference_audio_urls: [AUD_1.url],
    });

    // 5. video-extend -> continue-video
    await adapter.submit(
      makeContext(ROUTE_FAL, 'video-extend', {
        prompt: 'Continue down the hallway.',
        sourceVideo: VID_1,
        references: [{ type: 'image', asset: IMG_2 }],
        duration: 10,
        resolution: '720p',
        aspectRatio: '4:3',
      }),
    );
    expect(calls[4]?.url).toBe('https://queue.fal.run/meta/muse-video-2/continue-video');
    expect(calls[4]?.body).toEqual({
      prompt: 'Continue down the hallway.',
      duration: 10,
      resolution: '720p',
      aspect_ratio: '4:3',
      video_url: VID_1.url,
      reference_image_urls: [IMG_2.url],
    });

    // Queue poll uses base meta/muse-video-2
    const pollResult = await adapter.poll({
      ...makeContext(ROUTE_FAL, 'text-to-video', { prompt: 'x', duration: 5 }),
      upstreamId: 'fal-muse-req-1',
    });
    expect(pollResult).toMatchObject({
      status: 'succeeded',
      outputs: [
        { url: 'https://v3.fal.media/files/muse-video-2/output.mp4', mediaType: 'video/mp4' },
      ],
    });
    expect(calls[5]?.url).toBe(
      'https://queue.fal.run/meta/muse-video-2/requests/fal-muse-req-1/status',
    );
  });

  it('quotes, reserves, and settles managed billing accurately across all 5 operations on Meta and fal', async () => {
    const metaRoute = getRoute(ROUTE_META)!;
    const falRoute = getRoute(ROUTE_FAL)!;
    const metaDeployment = catalog.deployments.find((d) => d.id === metaRoute.deploymentId)!;

    expect(isOpaqueBillingRoute(metaRoute)).toBe(true);
    expect(isListedPriceFallbackRoute(metaRoute, metaDeployment)).toBe(true);

    // Exact output-only ops: 5s = $0.40 (400,000 micros)
    for (const route of [metaRoute, falRoute]) {
      const t2vInput: GenerateInput = {
        modelId: MODEL_ID,
        operation: 'text-to-video',
        routeId: route.id,
        billing: 'managed',
        input: { prompt: 'Test', duration: 5, resolution: '720p', aspectRatio: '16:9' },
      };
      expect(publishedTariffQuote(route, t2vInput)?.amountMicros).toBe(400_000);
      expect(
        estimateGenerationPricing(t2vInput, { executableRouteIds: [route.id] })
          .lowestEstimatedCostMicros,
      ).toBe(400_000);
      expect(planGeneration(t2vInput, { executableRouteIds: [route.id] }).reservationMicros).toBe(
        400_000,
      );

      // Reference-to-video with image & audio only: unbilled refs -> exact 6s = 480,000 micros
      const r2vInput: GenerateInput = {
        modelId: MODEL_ID,
        operation: 'reference-to-video',
        routeId: route.id,
        billing: 'managed',
        input: {
          prompt: 'Person from @Image1 speaks with @Audio1',
          references: [
            { type: 'image', asset: IMG_1 },
            { type: 'audio', asset: AUD_1 },
          ],
          duration: 6,
          resolution: '720p',
          aspectRatio: '16:9',
        },
      };
      expect(boundedManagedRouteQuote(route, r2vInput)?.estimatedCostMicros).toBe(480_000);
      expect(opaquePublishedTariffQuote(route, r2vInput)?.amountMicros).toBe(480_000);

      // Video-edit unmeasured -> conservative 30s input video ceiling + 5s output = 35s = 2,800,000 micros
      const editInput: GenerateInput = {
        modelId: MODEL_ID,
        operation: 'video-edit',
        routeId: route.id,
        billing: 'managed',
        input: {
          prompt: 'Restyle @Video1',
          sourceVideo: VID_1,
          duration: 5,
          resolution: '720p',
          aspectRatio: '16:9',
        },
      };
      const unmeasuredEdit = boundedManagedRouteQuote(route, editInput);
      expect(unmeasuredEdit?.estimatedCostMicros).toBe(2_800_000);
      expect(opaquePublishedTariffQuote(route, editInput)).toBeNull();

      // Video-edit with verified measured 6.2s source video -> exact estimate (5 + 7)*80k = 960k, hold (5 + 8)*80k = 1,040k
      const measuredEdit = boundedManagedRouteQuote(route, editInput, {
        inputMedia: { sourceVideoDurationSeconds: 6.2 },
      });
      expect(measuredEdit?.estimatedCostMicros).toBe(960_000);
      expect(measuredEdit?.reservationMicros).toBe(1_040_000);
      expect(
        opaquePublishedTariffQuote(route, editInput, {
          inputMedia: { sourceVideoDurationSeconds: 6.2 },
        })?.amountMicros,
      ).toBe(960_000);
      expect(
        listedPriceFallbackQuote(route, editInput, undefined, {
          inputMedia: { sourceVideoDurationSeconds: 6.2 },
        }),
      ).toEqual({ kind: 'listed-quote', amountMicros: 960_000 });
    }

    // End-to-end Core Engine + PGlite settlement test for official Meta route (both fee-free and fee-bearing)
    const makePglitePool = (database: PGlite): Pool => {
      const query = async (
        sqlOrConfig: string | { text: string; values?: unknown[] },
        params?: unknown[],
      ) => {
        const text = typeof sqlOrConfig === 'string' ? sqlOrConfig : sqlOrConfig.text;
        const values = typeof sqlOrConfig === 'string' ? params : sqlOrConfig.values;
        if (!values || values.length === 0) {
          const results = await database.exec(text);
          const last = results.at(-1);
          return {
            rows: last?.rows ?? [],
            rowCount: last?.rows.length || last?.affectedRows || 0,
          };
        }
        const result = await database.query(text, values);
        return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
      };
      return {
        query,
        connect: async () => ({ query, release() {} }),
        end: async () => database.close(),
      } as unknown as Pool;
    };

    const db = new PGlite();
    const pool = makePglitePool(db);
    const storage = privateStorageFixture();

    const metaAdapter = createMetaAdapter({
      env: { META_API_KEY: 'meta-live-fixture' },
      fetch: async (input, init) => {
        const url = String(input);
        if (init?.method === 'POST') {
          return jsonResponse({ id: 'video_e2e_1', status: 'queued' });
        }
        if (url.endsWith('/videos/video_e2e_1')) {
          return jsonResponse({
            id: 'video_e2e_1',
            status: 'completed',
            seconds: '5',
            size: '1280x720',
          });
        }
        return jsonResponse({}, 404);
      },
    });

    const feePolicyId = 'muse-test-smart-fee';
    const feeBps = 500;
    const feeOf = (micros: number) => Number((BigInt(micros) * BigInt(feeBps) + 9999n) / 10000n);
    const commercialHooks: EngineCommercialHooks = {
      hasActiveBillingHold: async () => false,
      applyPlanFee(input, options, basePlan) {
        const plan = basePlan(input, options);
        if (plan.reservationMicros === null || (input.billing ?? 'managed') !== 'managed') {
          return { plan, snapshot: null };
        }
        const feeMicros = feeOf(plan.reservationMicros);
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
          plan: {
            ...plan,
            candidates,
            reservationMicros: plan.reservationMicros + feeMicros,
          },
          snapshot: {
            policy: { id: feePolicyId, version: 1 },
            service: 'smart',
            appliedBasisPoints: feeBps,
          },
        };
      },
      feePolicy: {
        id: feePolicyId,
        version: 1,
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
          if (
            evidence.basis !== 'verified-delivery-published-tariff' ||
            evidence.deliveryVerified !== true ||
            evidence.unit !== 'output-second' ||
            evidence.currency !== 'USD'
          ) {
            return { status: 'pending' };
          }
          const providerCostMicros = Number(evidence.amountMicros);
          const nominalFeeMicros = feeOf(providerCostMicros);
          const customerTotalMicros = Math.min(
            customerCeilingMicros,
            reservedMicros,
            providerCostMicros + nominalFeeMicros,
          );
          const customerProviderDebitMicros = Math.min(providerCostMicros, customerTotalMicros);
          const collectedFeeMicros = Math.max(0, customerTotalMicros - customerProviderDebitMicros);
          return {
            status: 'settled',
            statement: {
              policy: snapshot.policy,
              service: snapshot.service,
              appliedBasisPoints: snapshot.appliedBasisPoints,
              providerCostMicros,
              customerProviderDebitMicros,
              nominalFeeMicros,
              collectedFeeMicros,
              waivedFeeMicros: nominalFeeMicros - collectedFeeMicros,
              operatorOverrunMicros: Math.max(0, providerCostMicros - customerProviderDebitMicros),
              customerTotalMicros,
              evidence,
            },
          };
        },
      },
    };

    const engine = new Engine({
      pool,
      storage,
      adapters: [metaAdapter],
      commercialHooks,
      migrationProvider: async () => [
        ...(await loadCoreMigrations()),
        {
          name: '999-muse-fee-cols.sql',
          sql: 'ALTER TABLE mr_jobs ADD COLUMN IF NOT EXISTS fee_admission jsonb, ADD COLUMN IF NOT EXISTS fee_settlement jsonb, ADD COLUMN IF NOT EXISTS fee_cost_evidence jsonb;',
        },
      ],
      delivery: {
        maxAttempts: 1,
        download: async (source) => {
          expect(source.url).toBe('https://api.meta.ai/v1/videos/video_e2e_1/content');
          return minimalMp4;
        },
      },
      pollIntervalMs: 0,
    });
    await engine.initialize();
    await engine.ensureWorkspace('ws-meta-e2e', 5_000_000);

    const submitted = await engine.submit({
      workspaceId: 'ws-meta-e2e',
      idempotencyKey: 'meta-e2e-t2v-1',
      input: {
        modelId: MODEL_ID,
        operation: 'text-to-video',
        routeId: ROUTE_META,
        billing: 'managed',
        routing: { fallback: false },
        feeAcceptance: {
          policyId: feePolicyId,
          policyVersion: 1,
        },
        input: {
          prompt: 'A sailboat glides across a foggy harbor at sunrise.',
          duration: 5,
          resolution: '720p',
          aspectRatio: '16:9',
        },
      },
    });

    let job = submitted;
    for (let i = 0; i < 10 && job.deliveryStatus !== 'available'; i += 1) {
      await engine.workOnce();
      job = (await engine.getJob('ws-meta-e2e', submitted.id))!;
    }

    // 5s * $0.08/s = 400,000 provider micros + 5% fee (20,000) = 420,000 settled
    expect(job.status).toBe('succeeded');
    expect(job.deliveryStatus).toBe('available');
    expect(job.settledMicros).toBe(420_000);
    await db.close();
  });

  it('parses Meta pricing markdown accurately and fails closed on missing tables', () => {
    const sampleMd = `
### Muse Image
| Model | Usage | Price |
| :---- | :---- | :---- |
| \`muse-image-2.0\` | Generated image | $0.01 per image |

### Muse Video

Model: \`muse-video-2.0\`.

| Usage           | Price            |
| :-------------- | :--------------- |
| Generated video | $0.08 per second |
| Input video     | $0.08 per second |

### Muse Voice Transcribe
`;
    expect(extractMetaPricing(sampleMd)).toEqual({
      'muse-video-2.0': {
        outputRatesMicros: { '720p': 80_000 },
        inputVideoSecondMicros: 80_000,
      },
    });
    expect(extractMetaPricing('# Empty doc')).toEqual({});
  });

  it('wires Playground route compatibility and video-edit reference tag numbering', () => {
    const routes = catalog.routes.filter((r) => r.modelId === MODEL_ID);

    // On video-edit with sourceVideo, extra video refs start at @Video2 consistently across Meta and fal
    const tags = getReferencePromptTags(
      MODEL_ID,
      'video-edit',
      [
        { type: 'image', asset: IMG_1 },
        { type: 'video', asset: VID_2 },
        { type: 'audio', asset: AUD_1 },
      ],
      { hasSourceVideo: true },
    );
    expect(tags.map((t) => t.promptToken)).toEqual(['@Image1', '@Video2', '@Audio1']);

    // Reference-to-video with a video ref is compatible with official Meta only (1 of 2 routes)
    const r2vCompat = computeControlRouteCompatibility({
      modelId: MODEL_ID,
      operation: 'reference-to-video',
      args: {
        prompt: 'Follow @Video1',
        duration: 5,
        resolution: '720p',
        references: [{ type: 'video', asset: VID_1 }],
      },
      routes,
    });
    expect(r2vCompat.byField.references?.supportedRouteIds).toEqual([ROUTE_META]);

    // Image-to-video with aspectRatio='source' is compatible with fal only (1 of 3 routes)
    const i2vCompat = computeControlRouteCompatibility({
      modelId: MODEL_ID,
      operation: 'image-to-video',
      args: {
        prompt: 'Animate smoothly',
        firstFrame: IMG_1,
        duration: 5,
        resolution: '720p',
        aspectRatio: 'source',
      },
      routes,
    });
    expect(i2vCompat.byField.aspectRatio?.supportedRouteIds).toEqual([ROUTE_FAL]);

    // Video-edit with aspectRatio='source' is compatible with Meta and fal, excluding Pika (2 of 3 routes)
    const editSourceCompat = computeControlRouteCompatibility({
      modelId: MODEL_ID,
      operation: 'video-edit',
      args: {
        prompt: 'Restyle @Video1',
        sourceVideo: VID_1,
        duration: 5,
        resolution: '720p',
        aspectRatio: 'source',
      },
      routes,
    });
    expect(editSourceCompat.byField.aspectRatio?.supportedRouteIds).toEqual([
      ROUTE_META,
      ROUTE_FAL,
    ]);
  });

  it('submits, polls, quotes, and audits all five Muse Video 2 operations through Pika', async () => {
    const pikaRoute = getRoute(ROUTE_PIKA)!;
    const pikaDeployment = catalog.deployments.find((d) => d.id === pikaRoute.deploymentId)!;

    // Route-specific contract rules for Pika: no source aspectRatio; no video refs on reference-to-video / video-extend
    expect(
      validateRouteInput(
        {
          modelId: MODEL_ID,
          operation: 'video-edit',
          input: {
            prompt: 'Restyle @Video1',
            sourceVideo: VID_1,
            duration: 5,
            resolution: '720p',
            aspectRatio: 'source',
          },
        },
        pikaRoute,
      ).some((i) => i.field === 'input.aspectRatio'),
    ).toBe(true);
    expect(
      validateRouteInput(
        {
          modelId: MODEL_ID,
          operation: 'reference-to-video',
          input: {
            prompt: 'Follow @Video1',
            references: [{ type: 'video', asset: VID_1 }],
            duration: 5,
            resolution: '720p',
            aspectRatio: '16:9',
          },
        },
        pikaRoute,
      ).some((i) => i.code === 'unsupported_reference_type'),
    ).toBe(true);

    // Managed billing quotes ($0.088/s output + $0.088/s input video)
    const t2vQuote = boundedManagedRouteQuote(pikaRoute, {
      modelId: MODEL_ID,
      operation: 'text-to-video',
      routeId: ROUTE_PIKA,
      billing: 'managed',
      input: { prompt: 'A boat', duration: 5, resolution: '720p', aspectRatio: '16:9' },
    });
    expect(t2vQuote?.estimatedCostMicros).toBe(440_000);

    const editUnmeasured = boundedManagedRouteQuote(pikaRoute, {
      modelId: MODEL_ID,
      operation: 'video-edit',
      routeId: ROUTE_PIKA,
      billing: 'managed',
      input: {
        prompt: 'Restyle @Video1',
        sourceVideo: VID_1,
        duration: 5,
        resolution: '720p',
        aspectRatio: '16:9',
      },
    });
    expect(editUnmeasured?.estimatedCostMicros).toBe(3_080_000);

    const editMeasured = boundedManagedRouteQuote(
      pikaRoute,
      {
        modelId: MODEL_ID,
        operation: 'video-edit',
        routeId: ROUTE_PIKA,
        billing: 'managed',
        input: {
          prompt: 'Restyle @Video1',
          sourceVideo: VID_1,
          duration: 5,
          resolution: '720p',
          aspectRatio: '16:9',
        },
      },
      { inputMedia: { sourceVideoDurationSeconds: 6.2 } },
    );
    // 5s output + ceil(6.2)=7s measured input = 12s * 88,000 = 1,056,000; reservation adds +1s margin -> 1,144,000
    expect(editMeasured?.estimatedCostMicros).toBe(1_056_000);
    expect(editMeasured?.reservationMicros).toBe(1_144_000);

    // Adapter submit + poll across all 5 endpoints
    const calls: Array<{ url: string; method: string; body?: unknown }> = [];
    const adapter = createPikaAdapter({
      env: { PIKA_API_KEY: 'pika-fixture-key' },
      fetch: async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ url, method, body });
        if (method === 'POST') return jsonResponse({ id: 'media_pika_muse_1', status: 'queued' });
        return jsonResponse({
          id: 'media_pika_muse_1',
          status: 'completed',
          output: {
            media_type: 'video',
            video: {
              url: 'https://api.dev.pika.art/v1/files/muse_out.mp4',
              content_type: 'video/mp4',
            },
          },
          billing: { state: 'settled', charge_micro_usd: 440_000 },
        });
      },
    });
    expect(adapter.isConfigured(pikaRoute, pikaDeployment)).toBe(true);

    // 1. text-to-video
    await adapter.submit(
      makeContext(ROUTE_PIKA, 'text-to-video', {
        prompt: 'A glowing paper lantern drifts over a canal.',
        duration: 5,
        resolution: '720p',
        aspectRatio: '16:9',
      }),
    );
    expect(calls[0]?.url).toBe(
      'https://api.dev.pika.art/v1/media/meta/muse-video-2.0/text-to-video',
    );
    expect(calls[0]?.body).toEqual({
      prompt: 'A glowing paper lantern drifts over a canal.',
      duration: 5,
      resolution: '720p',
      aspect_ratio: '16:9',
    });

    // 2. image-to-video
    await adapter.submit(
      makeContext(ROUTE_PIKA, 'image-to-video', {
        prompt: 'Slowly push in on the portrait.',
        firstFrame: IMG_1,
        duration: 6,
        resolution: '720p',
        aspectRatio: '9:16',
      }),
    );
    expect(calls[1]?.url).toBe(
      'https://api.dev.pika.art/v1/media/meta/muse-video-2.0/image-to-video',
    );
    expect(calls[1]?.body).toEqual({
      prompt: 'Slowly push in on the portrait.',
      duration: 6,
      resolution: '720p',
      aspect_ratio: '9:16',
      image_url: IMG_1.url,
    });

    // 3. reference-to-video
    await adapter.submit(
      makeContext(ROUTE_PIKA, 'reference-to-video', {
        prompt: 'Person from @Image1 speaks in @Audio1.',
        references: [
          { type: 'image', asset: IMG_1 },
          { type: 'audio', asset: AUD_1 },
        ],
        duration: 7,
        resolution: '720p',
        aspectRatio: '1:1',
      }),
    );
    expect(calls[2]?.url).toBe(
      'https://api.dev.pika.art/v1/media/meta/muse-video-2.0/reference-to-video',
    );
    expect(calls[2]?.body).toEqual({
      prompt: 'Person from @Image1 speaks in @Audio1.',
      duration: 7,
      resolution: '720p',
      aspect_ratio: '1:1',
      image_urls: [IMG_1.url],
      audio_urls: [AUD_1.url],
    });

    // 4. video-edit (video-to-video)
    await adapter.submit(
      makeContext(ROUTE_PIKA, 'video-edit', {
        prompt: 'Restyle @Video1 with motion from @Video2 and @Image1.',
        sourceVideo: VID_1,
        references: [
          { type: 'video', asset: VID_2 },
          { type: 'image', asset: IMG_1 },
          { type: 'audio', asset: AUD_1 },
        ],
        duration: 5,
        resolution: '720p',
        aspectRatio: '21:9',
      }),
    );
    expect(calls[3]?.url).toBe(
      'https://api.dev.pika.art/v1/media/meta/muse-video-2.0/video-to-video',
    );
    expect(calls[3]?.body).toEqual({
      prompt: 'Restyle @Video1 with motion from @Video2 and @Image1.',
      duration: 5,
      resolution: '720p',
      aspect_ratio: '21:9',
      video_urls: [VID_1.url, VID_2.url],
      image_urls: [IMG_1.url],
      audio_urls: [AUD_1.url],
    });

    // 5. video-extend (video-extension)
    await adapter.submit(
      makeContext(ROUTE_PIKA, 'video-extend', {
        prompt: 'Continue seamlessly with @Image2.',
        sourceVideo: VID_1,
        references: [{ type: 'image', asset: IMG_2 }],
        duration: 8,
        resolution: '720p',
        aspectRatio: '4:3',
      }),
    );
    expect(calls[4]?.url).toBe(
      'https://api.dev.pika.art/v1/media/meta/muse-video-2.0/video-extension',
    );
    expect(calls[4]?.body).toEqual({
      prompt: 'Continue seamlessly with @Image2.',
      duration: 8,
      resolution: '720p',
      aspect_ratio: '4:3',
      video_url: VID_1.url,
      image_urls: [IMG_2.url],
    });

    // Poll settles authoritative charge_micro_usd
    const polled = await adapter.poll({
      ...makeContext(ROUTE_PIKA, 'text-to-video', {
        prompt: 'A glowing paper lantern drifts over a canal.',
        duration: 5,
        resolution: '720p',
        aspectRatio: '16:9',
      }),
      upstreamId: 'media_pika_muse_1',
    });
    expect(polled).toMatchObject({
      status: 'succeeded',
      billedCostMicros: 440_000,
      outputs: [{ url: 'https://api.dev.pika.art/v1/files/muse_out.mp4', mediaType: 'video/mp4' }],
    });

    // Pricing audit extracts Pika video_input_second surcharge and catches drift
    const samplePikaCatalog = [
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-to-video',
      'video-extension',
    ].map((slug) => ({
      api_id: `meta/muse-video-2.0/${slug}`,
      display_pricing: {
        components: [
          {
            role: 'output',
            unit: { type: slug.startsWith('video-') ? 'output_second' : 'second', quantity: 1 },
            price_tiers: [{ spec: {}, micro_usd: 88_000 }],
          },
          ...(slug.startsWith('video-')
            ? [
                {
                  role: 'input',
                  unit: { type: 'video_input_second', quantity: 1 },
                  price_tiers: [
                    { spec: {}, micro_usd: slug === 'video-extension' ? 99_000 : 88_000 },
                  ],
                },
              ]
            : []),
        ],
      },
    }));
    const parsed = extractPikaCatalogPricing(samplePikaCatalog);
    expect(parsed.get('meta/muse-video-2.0/video-to-video')?.inputVideoSurchargeMicros).toBe(
      88_000,
    );
    const driftReport = await auditCatalogPricing({
      catalog: { ...catalog, routes: [pikaRoute] },
      providers: ['pika'],
      fetchImpl: async () => jsonResponse(samplePikaCatalog),
    });
    expect(driftReport.summary.driftedRoutes).toBe(1);
    expect(driftReport.findings).toEqual([
      expect.objectContaining({
        kind: 'rate-drift',
        operation: 'video-extend',
        tier: 'input-video surcharge',
        catalogValue: '$0.088/s',
        liveValue: '$0.099/s',
      }),
    ]);
  });
});
