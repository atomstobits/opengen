import { afterAll, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  boundedManagedRouteQuote,
  boundedTokenEstimate,
  catalog,
  estimateGenerationPricing,
  getModel,
  getSeries,
  planGeneration,
  searchCatalog,
} from '@media-router/catalog';
import {
  routeDurationsForOperation,
  routeResolutionsForOperation,
  type GenerateInput,
  type GenerationArguments,
  type Operation,
} from '@media-router/contracts';
import {
  getGenerationSchema,
  parseGenerationRequest,
  validateRouteInput,
} from '@media-router/contracts/generation';
import {
  createBytePlusAdapter,
  createFalAdapter,
  createPikaAdapter,
  createRunwayAdapter,
  listedPriceFallbackQuote,
  opaquePublishedTariffQuote,
  type AdapterContext,
} from '@media-router/engine';
import { computeControlRouteCompatibility } from '../apps/web/app/playground-fields';

const testDir = dirname(fileURLToPath(import.meta.url));
const ossDir = resolve(testDir, '..');
const requireFromTest = createRequire(import.meta.url);
const nodeModulesDir = dirname(dirname(requireFromTest.resolve('react/package.json')));
const tempBundleDir = await mkdtemp(join(nodeModulesDir, '.seedance-2-6-'));
const webEntry = join(tempBundleDir, 'web.cjs');

await build({
  stdin: {
    contents: `
      export { getPlaygroundExample } from './apps/web/app/playground-example';
      export { computePlaygroundCostSummary } from './apps/web/app/playground-pricing';
    `,
    resolveDir: ossDir,
    loader: 'tsx',
  },
  outfile: webEntry,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'next/link', 'next/navigation'],
  loader: { '.css': 'empty' },
  alias: {
    '@media-router/contracts': resolve(ossDir, 'packages/contracts/src/index.ts'),
    '@media-router/contracts/generation': resolve(ossDir, 'packages/contracts/src/generation.ts'),
    '@media-router/contracts/route-helpers': resolve(
      ossDir,
      'packages/contracts/src/route-helpers.ts',
    ),
    '@media-router/contracts/zod-browser': resolve(ossDir, 'packages/contracts/src/zod-browser.ts'),
    '@media-router/catalog': resolve(ossDir, 'packages/catalog/src/index.ts'),
    '@media-router/catalog/data': resolve(ossDir, 'packages/catalog/src/data.ts'),
    '@media-router/catalog/rate-units': resolve(ossDir, 'packages/catalog/src/rate-units.ts'),
    '@media-router/catalog/displayed-price': resolve(
      ossDir,
      'packages/catalog/src/displayed-price.ts',
    ),
    '@media-router/catalog/route-order': resolve(ossDir, 'packages/catalog/src/route-order.ts'),
    '@media-router/catalog/series-meta': resolve(ossDir, 'packages/catalog/src/series-meta.ts'),
  },
});

const { getPlaygroundExample } = requireFromTest(webEntry) as {
  getPlaygroundExample: typeof import('../apps/web/app/playground-example').getPlaygroundExample;
};

afterAll(async () => {
  await rm(tempBundleDir, { recursive: true, force: true });
});

const MODEL_ID = 'bytedance/seedance-2.6';
const BP_ROUTE = 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.6';
const FAL_ROUTE = 'fal-undisclosed/bytedance-seedance-2.6';
const PIKA_ROUTE = 'pika-undisclosed/bytedance-seedance-2.6';
const RUNWAY_ROUTE = 'runway-undisclosed/bytedance-seedance-2.6';

const ALL_ROUTES = [BP_ROUTE, FAL_ROUTE, PIKA_ROUTE, RUNWAY_ROUTE] as const;
const ALL_OPS: readonly Operation[] = [
  'text-to-video',
  'image-to-video',
  'reference-to-video',
  'video-edit',
  'video-extend',
];

const IMAGE_ASSET = {
  assetKey: 'inputs/ws-s26/00000000-0000-4000-8000-000000000001.png',
} as const;
const VIDEO_ASSET = {
  assetKey: 'inputs/ws-s26/00000000-0000-4000-8000-000000000003.mp4',
} as const;

const IMAGE_URL_1 = { url: 'https://signed.example.com/ws-s26/frame-1.png' } as const;
const IMAGE_URL_2 = { url: 'https://signed.example.com/ws-s26/frame-2.png' } as const;
const VIDEO_URL_1 = { url: 'https://signed.example.com/ws-s26/source-1.mp4' } as const;
const VIDEO_URL_2 = { url: 'https://signed.example.com/ws-s26/ref-2.mp4' } as const;
const AUDIO_URL_1 = { url: 'https://signed.example.com/ws-s26/audio-1.mp3' } as const;

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function getRouteAndDeployment(routeId: string) {
  const route = catalog.routes.find((r) => r.id === routeId);
  if (!route) throw new Error(`Missing route ${routeId}`);
  const deployment = catalog.deployments.find((d) => d.id === route.deploymentId);
  if (!deployment) throw new Error(`Missing deployment ${route.deploymentId}`);
  return { route, deployment };
}

function makeCtx(
  routeId: string,
  operation: Operation,
  args: Partial<GenerationArguments>,
): AdapterContext {
  const { route, deployment } = getRouteAndDeployment(routeId);
  return {
    jobId: '00000000-0000-4000-8000-000000000026',
    workspaceId: 'ws-s26',
    route,
    deployment,
    input: {
      modelId: MODEL_ID,
      routeId,
      operation,
      input: {
        prompt: 'A high-speed train gliding across a snow-dusted suspension bridge at dawn.',
        ...args,
      },
    } satisfies GenerateInput,
  };
}

describe('Seedance 2.6 catalog, series, schema, and route validation', () => {
  it('registers bytedance/seedance-2.6 in its own series with live-verified official BytePlus and 3 documented aggregator routes across all 5 operations', () => {
    const model = getModel(MODEL_ID);
    expect(model?.id).toBe(MODEL_ID);
    expect(model?.modality).toBe('video');
    expect(model?.authorProviderIds).toEqual(['byteplus']);
    expect(getModel('dreamina-seedance-2-6-261215')?.id).toBe(MODEL_ID);
    expect(getModel('seedance2_6')?.id).toBe(MODEL_ID);
    expect(searchCatalog('Seedance 2.6').map((m) => m.id)).toContain(MODEL_ID);

    const series = getSeries('bytedance/seedance-2.6');
    expect(series?.modelIds).toEqual([MODEL_ID]);

    const routes = catalog.routes.filter((r) => r.modelId === MODEL_ID);
    expect(routes.map((r) => r.id).sort()).toEqual([...ALL_ROUTES].sort());
    for (const route of routes) {
      if (route.id === BP_ROUTE) {
        expect(route.status).toBe('live-verified');
        expect(route.liveVerification).toEqual({
          checkedAt: '2026-12-19',
          operation: 'text-to-video',
          resolution: '720p',
          duration: 4,
        });
      } else {
        expect(route.status).toBe('documented');
        expect(route.liveVerification).toBeUndefined();
      }
      expect(route.operations).toEqual(ALL_OPS);
      expect(route.resolutions).toEqual(['720p', '1080p', '4K']);
      expect(route.publishedPricing?.source.checkedAt).toBe('2026-12-22');
      expect(routeDurationsForOperation(route, 'video-edit')).toEqual([]);
      expect(routeDurationsForOperation(route, 'video-extend').length).toBeGreaterThan(0);
      if (route.adapter === 'runway') {
        expect(routeResolutionsForOperation(route, 'video-edit')).toEqual([]);
        expect(routeResolutionsForOperation(route, 'video-extend')).toEqual([]);
      } else {
        expect(routeResolutionsForOperation(route, 'video-edit')).toEqual(['720p', '1080p', '4K']);
        expect(routeResolutionsForOperation(route, 'video-extend')).toEqual([
          '720p',
          '1080p',
          '4K',
        ]);
      }
    }
  });

  it('rejects 480p, draft, and draftJobId in canonical schemas and enforces route-specific controls', () => {
    for (const op of ALL_OPS) {
      const schema = getGenerationSchema(MODEL_ID, op);
      expect(schema).toBeDefined();
      const props = (schema!.properties ?? {}) as Record<string, unknown>;
      expect(props.draft).toBeUndefined();
      expect(props.draftJobId).toBeUndefined();
    }

    // 480p is rejected at canonical schema level
    expect(() =>
      parseGenerationRequest({
        modelId: MODEL_ID,
        operation: 'text-to-video',
        input: { prompt: 'Test', resolution: '480p', duration: 5 },
      }),
    ).toThrow();

    // draft / draftJobId are rejected at canonical schema level
    expect(() =>
      parseGenerationRequest({
        modelId: MODEL_ID,
        operation: 'text-to-video',
        input: { prompt: 'Test', resolution: '720p', duration: 5, draft: true } as never,
      }),
    ).toThrow();

    // video-edit requires sourceVideo and forbids duration
    expect(() =>
      parseGenerationRequest({
        modelId: MODEL_ID,
        operation: 'video-edit',
        input: { prompt: 'Shift to golden hour', sourceVideo: VIDEO_ASSET, duration: 5 } as never,
      }),
    ).toThrow();

    // fal rejects seed on text-to-video and image-to-video, accepts seed on reference-to-video / video-edit / video-extend
    const falRoute = getRouteAndDeployment(FAL_ROUTE).route;
    const falSeedIssues = validateRouteInput(
      parseGenerationRequest({
        modelId: MODEL_ID,
        operation: 'text-to-video',
        input: { prompt: 'Test', resolution: '720p', duration: 5, seed: 42 },
      }),
      falRoute,
    );
    expect(falSeedIssues.map((i) => i.field)).toContain('input.seed');

    const falRefIssues = validateRouteInput(
      parseGenerationRequest({
        modelId: MODEL_ID,
        operation: 'reference-to-video',
        input: {
          prompt: 'Test',
          references: [{ type: 'image', asset: IMAGE_ASSET }],
          resolution: '4K',
          duration: 5,
          seed: 42,
          codec: 'H265',
          bitrateMode: 'high',
        },
      }),
      falRoute,
    );
    expect(falRefIssues).toEqual([]);

    // fal rejects watermark
    expect(
      validateRouteInput(
        parseGenerationRequest({
          modelId: MODEL_ID,
          operation: 'text-to-video',
          input: { prompt: 'Test', resolution: '720p', duration: 5, watermark: true },
        }),
        falRoute,
      ).map((i) => i.field),
    ).toContain('input.watermark');

    // BytePlus rejects codec and bitrateMode
    const bpRoute = getRouteAndDeployment(BP_ROUTE).route;
    expect(
      validateRouteInput(
        parseGenerationRequest({
          modelId: MODEL_ID,
          operation: 'text-to-video',
          input: {
            prompt: 'Test',
            resolution: '4K',
            duration: 5,
            codec: 'H265',
            bitrateMode: 'high',
          },
        }),
        bpRoute,
      ).map((i) => i.field),
    ).toEqual(expect.arrayContaining(['input.codec', 'input.bitrateMode']));

    // Runway rejects codec, bitrateMode, watermark, and explicit resolution on video-edit / video-extend
    const runwayRoute = getRouteAndDeployment(RUNWAY_ROUTE).route;
    expect(
      validateRouteInput(
        parseGenerationRequest({
          modelId: MODEL_ID,
          operation: 'text-to-video',
          input: { prompt: 'Test', resolution: '4K', duration: 5, codec: 'H265' },
        }),
        runwayRoute,
      ).map((i) => i.field),
    ).toContain('input.codec');

    expect(
      validateRouteInput(
        parseGenerationRequest({
          modelId: MODEL_ID,
          operation: 'video-edit',
          input: { prompt: 'Add rain', sourceVideo: VIDEO_ASSET, resolution: '1080p' },
        }),
        runwayRoute,
      ).map((i) => i.field),
    ).toContain('input.resolution');
    expect(
      validateRouteInput(
        parseGenerationRequest({
          modelId: MODEL_ID,
          operation: 'video-extend',
          input: {
            prompt: 'Continue forward',
            sourceVideo: VIDEO_ASSET,
            duration: 5,
            resolution: '4K',
          },
        }),
        runwayRoute,
      ).map((i) => i.field),
    ).toContain('input.resolution');

    // Pika rejects codec and rejects duration: "auto" on video-extend
    const pikaRoute = getRouteAndDeployment(PIKA_ROUTE).route;
    expect(
      validateRouteInput(
        parseGenerationRequest({
          modelId: MODEL_ID,
          operation: 'video-extend',
          input: { prompt: 'Continue', sourceVideo: VIDEO_ASSET, duration: 'auto', codec: 'H265' },
        }),
        pikaRoute,
      ).map((i) => i.field),
    ).toEqual(expect.arrayContaining(['input.codec', 'input.duration']));
  });

  it('wires honest Playground starter examples and field route compatibility', () => {
    const t2vExample = getPlaygroundExample(MODEL_ID, 'text-to-video');
    expect(t2vExample?.result?.src).toBe('/playground-examples/seedance-2-6-sailboat.mp4');
    expect(t2vExample?.result?.kind).toBe('video');
    expect(t2vExample?.badgeLabel).toBe('Verified preview');
    expect(t2vExample?.input.resolution).toBe('720p');
    expect(t2vExample?.input.duration).toBe(4);
    for (const op of [
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
    ] as const) {
      const ex = getPlaygroundExample(MODEL_ID, op);
      expect(ex, `Missing starter example for ${op}`).toBeDefined();
      expect(ex?.result).toBeUndefined();
      expect((ex?.input.prompt ?? '').length).toBeGreaterThan(1_000);
    }
    expect(getPlaygroundExample(MODEL_ID, 'video-edit')?.input.duration).toBeUndefined();
    expect(getPlaygroundExample(MODEL_ID, 'video-edit')?.input.resolution).toBeUndefined();
    expect(getPlaygroundExample(MODEL_ID, 'video-extend')?.input.resolution).toBeUndefined();

    const t2vCompat = computeControlRouteCompatibility({
      modelId: MODEL_ID,
      operation: 'text-to-video',
      routes: catalog.routes.filter((r) => r.modelId === MODEL_ID),
      args: { resolution: '720p', duration: 5, aspectRatio: '16:9' },
    });
    expect(t2vCompat.totalEligible).toBe(4);
    expect(t2vCompat.byField.seed?.supportedRouteIds.sort()).toEqual(
      [BP_ROUTE, PIKA_ROUTE, RUNWAY_ROUTE].sort(),
    );
    expect(t2vCompat.byField.watermark?.supportedRouteIds.sort()).toEqual(
      [BP_ROUTE, PIKA_ROUTE].sort(),
    );
    expect(t2vCompat.byField.codec?.supportedRouteIds).toEqual([FAL_ROUTE]);
    expect(t2vCompat.byField.bitrateMode?.supportedRouteIds.sort()).toEqual(
      [FAL_ROUTE, PIKA_ROUTE].sort(),
    );
  });
});

describe('Seedance 2.6 managed billing quotes & reservations across all 4 providers', () => {
  it('computes exact token and per-second estimates and conservative reservations for every route and operation', () => {
    const bp = getRouteAndDeployment(BP_ROUTE).route;
    const fal = getRouteAndDeployment(FAL_ROUTE).route;
    const pika = getRouteAndDeployment(PIKA_ROUTE).route;
    const runway = getRouteAndDeployment(RUNWAY_ROUTE).route;

    // 5s 16:9 720p (108,000 tokens):
    // Pika $11.30/1M = $1.2204, BytePlus $11.70/1M = $1.2636, Runway 5*32=$1.60, fal $23.40/1M = $2.5272
    const baseReq: GenerateInput = {
      modelId: MODEL_ID,
      operation: 'text-to-video',
      input: { prompt: 'Test', resolution: '720p', duration: 5, aspectRatio: '16:9' },
    };
    expect(boundedTokenEstimate(pika, baseReq)?.estimatedCostMicros).toBe(1_220_400);
    expect(boundedTokenEstimate(bp, baseReq)?.estimatedCostMicros).toBe(1_263_600);
    expect(boundedTokenEstimate(fal, baseReq)?.estimatedCostMicros).toBe(2_527_200);

    // 5s 16:9 4K (3840*2160*24*5/1024 = 972,000 tokens):
    // Pika $5.00/1M = $4.86, BytePlus $5.20/1M = $5.0544, Runway 5*117=$5.85, fal $10.40/1M = $10.1088
    const req4k: GenerateInput = {
      modelId: MODEL_ID,
      operation: 'text-to-video',
      input: { prompt: 'Test', resolution: '4K', duration: 5, aspectRatio: '16:9' },
    };
    expect(boundedTokenEstimate(pika, req4k)?.estimatedCostMicros).toBe(4_860_000);
    expect(boundedTokenEstimate(bp, req4k)?.estimatedCostMicros).toBe(5_054_400);
    expect(boundedTokenEstimate(fal, req4k)?.estimatedCostMicros).toBe(10_108_800);

    // Runway 4s 720p = 4*32 = 128 credits ($1.28) exact minimum (reservationMicros omitted when identical)
    const rw4s720 = boundedManagedRouteQuote(runway, {
      modelId: MODEL_ID,
      operation: 'text-to-video',
      input: { prompt: 'Test', resolution: '720p', duration: 4, aspectRatio: '16:9' },
    })!;
    expect(rw4s720.estimatedCostMicros).toBe(1_280_000);
    expect(rw4s720.reservationMicros ?? rw4s720.estimatedCostMicros).toBe(1_280_000);

    // Runway 5s 4K = 5 * 117 = 585 credits ($5.85)
    const rw5s4k = boundedManagedRouteQuote(runway, req4k)!;
    expect(rw5s4k.estimatedCostMicros).toBe(5_850_000);
    expect(rw5s4k.reservationMicros ?? rw5s4k.estimatedCostMicros).toBe(5_850_000);

    // Runway video-edit with probed 6s 1080p source video (settlement mode: 6*72 + 6*36 = 648 credits = $6.48)
    const rwEditProbed = boundedManagedRouteQuote(
      runway,
      {
        modelId: MODEL_ID,
        operation: 'video-edit',
        input: { prompt: 'Add snowfall', sourceVideo: VIDEO_ASSET },
      },
      {
        mode: 'settlement',
        inputMedia: {
          sourceVideoDurationSeconds: 6,
          sourceVideoDimensions: { width: 1920, height: 1080 },
          deliveredOutputDurationSeconds: 6,
          deliveredOutputVideoDimensions: { width: 1920, height: 1080 },
        },
      },
    )!;
    expect(rwEditProbed.estimatedCostMicros).toBe(6_480_000);

    // Runway video-edit with 2s 720p source video: minDuration 4s output (4*32) + 2s input (2*16) = 160 credits ($1.60)
    const rwEditMin = boundedManagedRouteQuote(
      runway,
      {
        modelId: MODEL_ID,
        operation: 'video-edit',
        input: { prompt: 'Warm sunset', sourceVideo: VIDEO_ASSET },
      },
      {
        mode: 'settlement',
        inputMedia: {
          sourceVideoDurationSeconds: 2,
          sourceVideoDimensions: { width: 1280, height: 720 },
          deliveredOutputDurationSeconds: 2,
          deliveredOutputVideoDimensions: { width: 1280, height: 720 },
        },
      },
    )!;
    expect(rwEditMin.estimatedCostMicros).toBe(1_600_000);

    // Unprobed Runway video-edit reserves conservatively up to 1080p (not 4K — Runway edit/extend cap at 1080p)
    const rwEditUnprobed = boundedManagedRouteQuote(runway, {
      modelId: MODEL_ID,
      operation: 'video-edit',
      input: { prompt: 'Add snowfall', sourceVideo: VIDEO_ASSET },
    })!;
    expect(rwEditUnprobed.reservationMicros ?? rwEditUnprobed.estimatedCostMicros).toBe(
      30 * 720_000 + 30 * 360_000,
    );

    // Pika is selected as cheapest route for standard managed text-to-video
    const plan = planGeneration(baseReq, { executableRouteIds: [...ALL_ROUTES] });
    expect(plan.selectedRouteId).toBe(PIKA_ROUTE);
    expect(
      estimateGenerationPricing(
        { ...baseReq, billing: 'managed' },
        { executableRouteIds: [...ALL_ROUTES] },
      ).selectedRouteId,
    ).toBe(PIKA_ROUTE);

    // Every route x operation produces a positive managed quote via estimateGenerationPricing
    const opInputs: Record<Operation, GenerateInput['input']> = {
      'text-to-video': { prompt: 'Test', resolution: '720p', duration: 5, aspectRatio: '16:9' },
      'image-to-video': {
        prompt: 'Animate',
        firstFrame: IMAGE_ASSET,
        resolution: '720p',
        duration: 5,
      },
      'reference-to-video': {
        prompt: 'Consistent subject',
        references: [{ type: 'image', asset: IMAGE_ASSET }],
        resolution: '720p',
        duration: 5,
        aspectRatio: '16:9',
      },
      'video-edit': { prompt: 'Add warm light', sourceVideo: VIDEO_ASSET },
      'video-extend': { prompt: 'Continue shot', sourceVideo: VIDEO_ASSET, duration: 5 },
      'text-to-image': { prompt: 'unused' },
      'image-edit': { prompt: 'unused' },
      'image-upscale': { prompt: 'unused' },
      'background-remove': { prompt: 'unused' },
      'text-to-speech': { prompt: 'unused' },
    };
    for (const routeId of ALL_ROUTES) {
      for (const op of ALL_OPS) {
        const inputForRoute =
          routeId === RUNWAY_ROUTE && op === 'image-to-video'
            ? { ...opInputs[op], aspectRatio: '16:9' as const }
            : opInputs[op];
        const est = estimateGenerationPricing(
          {
            modelId: MODEL_ID,
            routeId,
            operation: op,
            billing: 'managed',
            input: inputForRoute,
          },
          { executableRouteIds: [...ALL_ROUTES] },
        );
        expect(est.selectedRouteId, `${routeId}/${op}`).toBe(routeId);
        const selected = est.candidates.find((c) => c.routeId === routeId);
        expect(selected?.estimatedCostMicros, `${routeId}/${op}`).toBeGreaterThan(0);
        expect(est.recommendedMaxCostMicros, `${routeId}/${op}`).toBeGreaterThanOrEqual(
          selected!.estimatedCostMicros!,
        );
      }
    }
  });
});

describe('Seedance 2.6 provider adapters (BytePlus, fal, Pika, Runway)', () => {
  it('BytePlus submits video-edit and video-extend with omni_reference_task_type, Assets pre-ingestion, and exact 4K/1080p/720p settlement', async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
    let assetSeq = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      requests.push({ url, body });
      if (url.includes('Action=CreateAsset')) {
        assetSeq += 1;
        return jsonResponse({ Result: { Id: `asset-s26-${assetSeq}` } });
      }
      if (url.includes('Action=GetAsset')) {
        return jsonResponse({ Result: { Id: String(body.Id), Status: 'Active' } });
      }
      if (url.endsWith('/contents/generations/tasks') && init?.method === 'POST') {
        return jsonResponse({ id: 'cgt-s26-001' });
      }
      if (url.endsWith('/contents/generations/tasks/cgt-s26-001')) {
        return jsonResponse({
          id: 'cgt-s26-001',
          status: 'succeeded',
          resolution: '4K',
          usage: { completion_tokens: 1_000_000 },
          content: { video_url: 'https://bp-cdn.example.com/out-4k.mp4' },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const adapter = createBytePlusAdapter({
      fetch: fetchImpl,
      env: {
        BYTEPLUS_API_KEY: 'bp-key-fixture',
        BYTEPLUS_ASSETS_ACCESS_KEY: 'ak-fixture',
        BYTEPLUS_ASSETS_SECRET_KEY: 'sk-fixture',
        BYTEPLUS_ASSETS_GROUP_ID: 'grp-fixture',
      },
    });

    // 1. video-edit: sourceVideo ingested via BytePlus Assets -> asset://..., duration: -1, ratio: adaptive, task_type: edit
    const editCtx = makeCtx(BP_ROUTE, 'video-edit', {
      sourceVideo: VIDEO_URL_1,
      references: [{ type: 'image', asset: IMAGE_URL_1 }],
      resolution: '4K',
      watermark: false,
      seed: 42,
    });
    const editSub = await adapter.submit(editCtx);
    expect(editSub.upstreamId).toBe('cgt-s26-001');
    const createCall = requests.find((r) => r.url.endsWith('/contents/generations/tasks'))!;
    expect(createCall.body).toMatchObject({
      model: 'dreamina-seedance-2-6-261215',
      resolution: '4k',
      ratio: 'adaptive',
      duration: -1,
      omni_reference_task_type: 'edit',
      watermark: false,
      seed: 42,
    });
    const contentItems = createCall.body.content as Array<Record<string, unknown>>;
    expect(contentItems[1]).toMatchObject({
      type: 'video_url',
      role: 'reference_video',
      video_url: { url: expect.stringMatching(/^asset:\/\/asset-s26-\d+$/) },
    });

    // Poll settles 1,000,000 tokens at 4K with-video = $3.20 = 3,200,000 micros
    const editPoll = await adapter.poll({ ...editCtx, upstreamId: 'cgt-s26-001' });
    expect(editPoll.status).toBe('succeeded');
    expect(editPoll.billedCostMicros).toBe(3_200_000);

    // 2. video-extend: omni_reference_task_type: 'extend', explicit duration: 8
    requests.length = 0;
    const extCtx = makeCtx(BP_ROUTE, 'video-extend', {
      sourceVideo: VIDEO_URL_1,
      duration: 8,
      resolution: '1080p',
    });
    await adapter.submit(extCtx);
    const extCall = requests.find((r) => r.url.endsWith('/contents/generations/tasks'))!;
    expect(extCall.body).toMatchObject({
      model: 'dreamina-seedance-2-6-261215',
      resolution: '1080p',
      ratio: 'adaptive',
      duration: 8,
      omni_reference_task_type: 'extend',
    });

    // 3. text-to-video 4K without video input settles at $5.20 / 1M tokens and emits qualified-actual-usage costEvidence when scoped
    const t2vCtx = makeCtx(BP_ROUTE, 'text-to-video', {
      resolution: '4K',
      duration: 5,
      aspectRatio: '16:9',
    });
    const t2vPoll = await adapter.poll({ ...t2vCtx, upstreamId: 'cgt-s26-001' });
    expect(t2vPoll.status).toBe('succeeded');
    expect(t2vPoll.billedCostMicros).toBe(5_200_000);
    expect(t2vPoll.costEvidence).toBeUndefined();

    const scopedPoll = await adapter.poll({
      ...t2vCtx,
      upstreamId: 'cgt-s26-001',
      costEvidenceScope: {
        workspaceId: 'ws-s26',
        jobId: 'job-s26',
        routeId: BP_ROUTE,
        credentialIdentity: 'env:BYTEPLUS_API_KEY',
        attemptId: 'att-s26',
        providerId: 'byteplus',
        deploymentId: 'byteplus-modelark-ap-southeast-1',
        upstreamReference: 'cgt-s26-001',
      },
    });
    expect(scopedPoll.billedCostMicros).toBe(5_200_000);
    expect(scopedPoll.costEvidence).toEqual({
      workspaceId: 'ws-s26',
      jobId: 'job-s26',
      routeId: BP_ROUTE,
      credentialIdentity: 'env:BYTEPLUS_API_KEY',
      evidence: {
        attemptId: 'att-s26',
        providerId: 'byteplus',
        deploymentId: 'byteplus-modelark-ap-southeast-1',
        upstreamReference: 'cgt-s26-001',
        reference: 'byteplus-video:cgt-s26-001',
        basis: 'qualified-actual-usage',
        complete: true,
        currency: 'USD',
        tariffId: BP_ROUTE,
        tariffVersion: 'byteplus-seedance-video-token',
        qualifiedAccountReference: 'env:BYTEPLUS_API_KEY',
        lines: [{ quantity: 1_000_000, unitRateMicros: 5_200_000, ratePerUnits: 1_000_000 }],
      },
    });
  });

  it('fal maps all 5 operations cleanly (including reference/editing/extension tasks, H265 codec, and lowercase 4k)', async () => {
    const submitted: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (init?.method === 'POST') {
        submitted.push({
          url,
          body: JSON.parse(String(init.body)) as Record<string, unknown>,
        });
        return jsonResponse({ request_id: 'fal-req-s26-1' });
      }
      throw new Error(`Unexpected fetch ${url}`);
    };
    const adapter = createFalAdapter({
      fetch: fetchImpl,
      env: { FAL_KEY: 'fal-fixture-key' },
    });

    // text-to-video -> bytedance/seedance-2.6/text-to-video (fal enum: resolution "4k", codec "H265")
    await adapter.submit(
      makeCtx(FAL_ROUTE, 'text-to-video', {
        resolution: '4K',
        duration: 6,
        aspectRatio: '16:9',
        codec: 'H265',
        bitrateMode: 'high',
      }),
    );
    expect(submitted[0]?.url).toContain('/bytedance/seedance-2.6/text-to-video');
    expect(submitted[0]?.body).toMatchObject({
      resolution: '4k',
      duration: '6',
      aspect_ratio: '16:9',
      codec: 'H265',
      bitrate_mode: 'high',
    });

    // video-edit -> bytedance/seedance-2.6/reference-to-video with task: 'editing' and sourceVideo first
    await adapter.submit(
      makeCtx(FAL_ROUTE, 'video-edit', {
        sourceVideo: VIDEO_URL_1,
        references: [
          { type: 'video', asset: VIDEO_URL_2 },
          { type: 'image', asset: IMAGE_URL_1 },
          { type: 'audio', asset: AUDIO_URL_1 },
        ],
        resolution: '1080p',
        seed: 7,
      }),
    );
    expect(submitted[1]?.url).toContain('/bytedance/seedance-2.6/reference-to-video');
    expect(submitted[1]?.body).toMatchObject({
      task: 'editing',
      resolution: '1080p',
      aspect_ratio: 'auto',
      duration: 'auto',
      seed: 7,
      video_urls: [VIDEO_URL_1.url, VIDEO_URL_2.url],
      image_urls: [IMAGE_URL_1.url],
      audio_urls: [AUDIO_URL_1.url],
    });

    // video-extend -> bytedance/seedance-2.6/reference-to-video with task: 'extension'
    await adapter.submit(
      makeCtx(FAL_ROUTE, 'video-extend', {
        sourceVideo: VIDEO_URL_1,
        duration: 10,
        resolution: '720p',
      }),
    );
    expect(submitted[2]?.url).toContain('/bytedance/seedance-2.6/reference-to-video');
    expect(submitted[2]?.body).toMatchObject({
      task: 'extension',
      resolution: '720p',
      duration: '10',
      aspect_ratio: 'auto',
      video_urls: [VIDEO_URL_1.url],
    });
  });

  it('Pika submits all 5 Seedance 2.6 operations and settles exact billing.charge_micro_usd', async () => {
    const submitted: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (init?.method === 'POST') {
        submitted.push({
          url,
          body: JSON.parse(String(init.body)) as Record<string, unknown>,
        });
        return jsonResponse({ id: 'pika-job-s26-1', status: 'queued' });
      }
      if (url.endsWith('/pika-job-s26-1')) {
        return jsonResponse({
          id: 'pika-job-s26-1',
          status: 'completed',
          output: {
            media_type: 'video',
            video: {
              url: 'https://api.dev.pika.art/v1/files/s26.mp4',
              content_type: 'video/mp4',
            },
          },
          billing: { state: 'settled', charge_micro_usd: 4_860_000 },
        });
      }
      throw new Error(`Unexpected Pika URL ${url}`);
    };
    const adapter = createPikaAdapter({
      fetch: fetchImpl,
      env: { PIKA_API_KEY: 'pika-fixture-key' },
    });

    const editCtx = makeCtx(PIKA_ROUTE, 'video-edit', {
      sourceVideo: VIDEO_URL_1,
      resolution: '4K',
      bitrateMode: 'high',
      watermark: false,
      seed: 123,
    });
    await adapter.submit(editCtx);
    expect(submitted[0]?.url).toContain('/bytedance/seedance-2.6/reference-to-video');
    expect(submitted[0]?.body).toMatchObject({
      omni_reference_task_type: 'edit',
      resolution: '4k',
      duration: 'auto',
      ratio: 'adaptive',
      bitrate_mode: 'high',
      watermark: false,
      seed: 123,
      video_urls: [VIDEO_URL_1.url],
    });

    const poll = await adapter.poll({ ...editCtx, upstreamId: 'pika-job-s26-1' });
    expect(poll.status).toBe('succeeded');
    expect(poll.billedCostMicros).toBe(4_860_000);
  });

  it('Runway maps 4K pixel ratios, rejects explicit resolution on edit/extend, and settles delivered output via listedPriceFallbackQuote', async () => {
    const submitted: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (init?.method === 'POST') {
        submitted.push({
          url,
          body: JSON.parse(String(init.body)) as Record<string, unknown>,
        });
        return jsonResponse({ id: 'rw-task-s26-1' });
      }
      throw new Error(`Unexpected Runway URL ${url}`);
    };
    const adapter = createRunwayAdapter({
      fetch: fetchImpl,
      env: { RUNWAYML_API_SECRET: 'rw-fixture-secret' },
    });

    // 1. text-to-video 4K 16:9 -> ratio '3840:2160'
    await adapter.submit(
      makeCtx(RUNWAY_ROUTE, 'text-to-video', {
        resolution: '4K',
        aspectRatio: '16:9',
        duration: 5,
        seed: 99,
      }),
    );
    expect(submitted[0]?.url).toContain('/v1/text_to_video');
    expect(submitted[0]?.body).toMatchObject({
      model: 'seedance2_6',
      ratio: '3840:2160',
      duration: 5,
      seed: 99,
    });

    // 2. text-to-video 4K 21:9 -> ratio '3840:1646'
    await adapter.submit(
      makeCtx(RUNWAY_ROUTE, 'text-to-video', {
        resolution: '4K',
        aspectRatio: '21:9',
        duration: 5,
      }),
    );
    expect(submitted[1]?.body).toMatchObject({
      model: 'seedance2_6',
      ratio: '3840:1646',
    });

    // 3. image-to-video with firstFrame + lastFrame -> /v1/image_to_video with 4K 9:16 -> '2160:3840'
    await adapter.submit(
      makeCtx(RUNWAY_ROUTE, 'image-to-video', {
        firstFrame: IMAGE_URL_1,
        lastFrame: IMAGE_URL_2,
        resolution: '4K',
        aspectRatio: '9:16',
        duration: 6,
      }),
    );
    expect(submitted[2]?.url).toContain('/v1/image_to_video');
    expect(submitted[2]?.body).toMatchObject({
      model: 'seedance2_6',
      ratio: '2160:3840',
      duration: 6,
    });

    // 4. video-edit -> /v1/video_to_video with mode: 'edit', promptVideo, duration: 'auto', no ratio
    await adapter.submit(
      makeCtx(RUNWAY_ROUTE, 'video-edit', {
        sourceVideo: VIDEO_URL_1,
      }),
    );
    expect(submitted[3]?.url).toContain('/v1/video_to_video');
    expect(submitted[3]?.body).toMatchObject({
      model: 'seedance2_6',
      mode: 'edit',
      promptVideo: VIDEO_URL_1.url,
      duration: 'auto',
    });
    expect(submitted[3]?.body.ratio).toBeUndefined();

    // 5. Delivered fallback & fee-bearing opaque tariff settlement: 7s 1080p edit with 7s input video -> 7*72 + 7*36 = 756 credits ($7.56)
    const { route: runwayRoute, deployment: runwayDeployment } =
      getRouteAndDeployment(RUNWAY_ROUTE);
    const editReq: GenerateInput = {
      modelId: MODEL_ID,
      routeId: RUNWAY_ROUTE,
      operation: 'video-edit',
      input: { prompt: 'Add twilight glow', sourceVideo: VIDEO_ASSET },
    };
    const editMedia = {
      sourceVideoDurationSeconds: 7,
      sourceVideoDimensions: { width: 1920, height: 1080 },
      deliveredOutputDurationSeconds: 7,
      deliveredOutputVideoDimensions: { width: 1920, height: 1080 },
    };
    const settled = listedPriceFallbackQuote(runwayRoute, editReq, runwayDeployment, {
      inputMedia: editMedia,
    });
    expect(settled?.amountMicros).toBe(7_560_000);

    // Fee-bearing opaquePublishedTariffQuote fails closed without measured video hints and settles exact credits when measured
    expect(opaquePublishedTariffQuote(runwayRoute, editReq)).toBeNull();
    expect(opaquePublishedTariffQuote(runwayRoute, editReq, { inputMedia: editMedia })).toEqual({
      routeId: RUNWAY_ROUTE,
      operation: 'video-edit',
      resolution: '1080p',
      unit: 'output-second',
      unitRateMicros: 10_000,
      quantity: 756,
      amountMicros: 7_560_000,
    });
    expect(
      opaquePublishedTariffQuote(runwayRoute, {
        modelId: MODEL_ID,
        routeId: RUNWAY_ROUTE,
        operation: 'text-to-video',
        input: { prompt: '4K aerial', resolution: '4K', duration: 5, aspectRatio: '16:9' },
      }),
    ).toEqual({
      routeId: RUNWAY_ROUTE,
      operation: 'text-to-video',
      resolution: '4K',
      unit: 'output-second',
      unitRateMicros: 10_000,
      quantity: 585,
      amountMicros: 5_850_000,
    });
  });
});
