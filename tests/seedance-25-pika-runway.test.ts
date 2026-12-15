import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  boundedManagedRouteQuote,
  boundedTokenEstimate,
  catalog,
  estimateGenerationPricing,
  planGeneration,
} from '@media-router/catalog';
import {
  routeDurationsForOperation,
  routeResolutionsForOperation,
  type GenerateInput,
  type GenerationArguments,
  type Job,
  type Operation,
  type PricingEstimateResponse,
} from '@media-router/contracts';
import {
  getGenerationSchema,
  parseGenerationRequest,
  validateRouteInput,
} from '@media-router/contracts/generation';
import {
  createPikaAdapter,
  createRunwayAdapter,
  Engine,
  inspectInputVideoDimensions,
  inspectInputVideoDurationSeconds,
  listedPriceFallbackQuote,
  opaquePublishedTariffQuote,
  outputLimitBytes,
  SubmissionRejected,
  type AccountStore,
  type AdapterContext,
} from '@media-router/engine';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import Ajv2020 from 'ajv/dist/2020';
import { privateStorageFixture } from './helpers/private-storage.js';
import { buildApp, type EngineLike } from '../apps/server/src/app';

const testDir = dirname(fileURLToPath(import.meta.url));
const ossDir = resolve(testDir, '..');
const requireFromTest = createRequire(import.meta.url);
const nodeModulesDir = dirname(dirname(requireFromTest.resolve('react/package.json')));
const tempBundleDir = await mkdtemp(join(nodeModulesDir, '.seedance-pika-runway-'));
const reuseEntry = join(tempBundleDir, 'reuse.cjs');

await build({
  stdin: {
    contents:
      "export { buildSeedanceDraftFinalizationRequest, isSeedanceDraftFinalizable } from './apps/web/app/playground-reuse';",
    resolveDir: ossDir,
    loader: 'tsx',
  },
  outfile: reuseEntry,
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
    '@media-router/catalog/series-meta': resolve(ossDir, 'packages/catalog/src/series-meta.ts'),
  },
});

const { buildSeedanceDraftFinalizationRequest, isSeedanceDraftFinalizable } = requireFromTest(
  reuseEntry,
) as Pick<
  typeof import('../apps/web/app/playground-reuse'),
  'buildSeedanceDraftFinalizationRequest' | 'isSeedanceDraftFinalizable'
>;

afterAll(async () => {
  await rm(tempBundleDir, { recursive: true, force: true });
});

const PIKA_25 = 'pika-undisclosed/bytedance-seedance-2.5';
const PIKA_FLASH = 'pika-undisclosed/bytedance-seedance-2.5-flash';
const RUNWAY_25 = 'runway-undisclosed/bytedance-seedance-2.5';
const RUNWAY_FLASH = 'runway-undisclosed/bytedance-seedance-2.5-flash';

const IMAGE_ASSET = {
  assetKey: 'inputs/ws-seedance/00000000-0000-4000-8000-000000000001.png',
} as const;
const IMAGE_ASSET_2 = {
  assetKey: 'inputs/ws-seedance/00000000-0000-4000-8000-000000000002.png',
} as const;
const VIDEO_ASSET = {
  assetKey: 'inputs/ws-seedance/00000000-0000-4000-8000-000000000003.mp4',
} as const;
const AUDIO_ASSET = {
  assetKey: 'inputs/ws-seedance/00000000-0000-4000-8000-000000000004.mp3',
} as const;
const DRAFT_JOB_ID = '00000000-0000-4000-8000-000000000099';
const UPSTREAM_DRAFT_ID = '11111111-1111-4111-8111-111111111111';

const ALL_OPS: readonly Operation[] = [
  'text-to-video',
  'image-to-video',
  'reference-to-video',
  'video-edit',
  'video-extend',
];

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function getRoute(routeId: string) {
  const route = catalog.routes.find((r) => r.id === routeId);
  if (!route) throw new Error(`Missing route ${routeId}`);
  const deployment = catalog.deployments.find((d) => d.id === route.deploymentId);
  if (!deployment) throw new Error(`Missing deployment ${route.deploymentId}`);
  return { route, deployment };
}

function adapterContext(
  routeId: string,
  operation: Operation,
  args: Partial<GenerationArguments>,
  extras: {
    previousJobId?: string;
    previousUpstreamId?: string;
    jobId?: string;
  } = {},
): AdapterContext {
  const { route, deployment } = getRoute(routeId);
  return {
    jobId: extras.jobId ?? '00000000-0000-4000-8000-000000000010',
    route,
    deployment,
    previousUpstreamId: extras.previousUpstreamId,
    input: {
      modelId: route.modelId,
      routeId: route.id,
      operation,
      ...(extras.previousJobId ? { previousJobId: extras.previousJobId } : {}),
      input: {
        ...(args.draftJobId ? {} : { prompt: 'Ocean waves rolling onto basalt rocks at dusk.' }),
        ...args,
      },
    },
  };
}

describe('Seedance 2.5 & 2.5 Flash catalog routes and managed pricing (Pika & Runway)', () => {
  it('enables active Pika and Runway adapters across all 5 operations while remaining documented', () => {
    for (const [routeId, adapter, modelId] of [
      [PIKA_25, 'pika', 'bytedance/seedance-2.5'],
      [PIKA_FLASH, 'pika', 'bytedance/seedance-2.5-flash'],
      [RUNWAY_25, 'runway', 'bytedance/seedance-2.5'],
      [RUNWAY_FLASH, 'runway', 'bytedance/seedance-2.5-flash'],
    ] as const) {
      const { route } = getRoute(routeId);
      expect(route.modelId).toBe(modelId);
      expect(route.adapter).toBe(adapter);
      expect(route.status).toBe('documented');
      expect(route.operations).toEqual(ALL_OPS);
      expect(route.publishedPricing?.source.checkedAt).toBe('2026-12-14');
      // Exported unified catalog preserves per-operation overrides (unifyRoutes must not drop them)
      expect(routeDurationsForOperation(route, 'video-edit')).toEqual([]);
      expect(routeDurationsForOperation(route, 'video-extend').length).toBeGreaterThan(0);
      if (adapter === 'runway') {
        expect(routeResolutionsForOperation(route, 'video-edit')).toEqual([]);
        expect(routeResolutionsForOperation(route, 'video-extend')).toEqual([]);
      } else {
        expect(routeResolutionsForOperation(route, 'video-edit')).toEqual(
          modelId === 'bytedance/seedance-2.5' ? ['480p', '720p', '1080p'] : ['480p', '720p'],
        );
      }
    }
  });

  it('computes Pika token quotes with normal-case estimates <= conservative reservations across all operations', () => {
    const { route: pika25 } = getRoute(PIKA_25);
    const { route: pikaFlash } = getRoute(PIKA_FLASH);

    // 5s 16:9 480p / 720p / 1080p on Seedance 2.5 ($10.70 / $10.70 / $11.70 per 1M tokens)
    const t2v480 = boundedTokenEstimate(pika25, {
      modelId: 'bytedance/seedance-2.5',
      routeId: PIKA_25,
      operation: 'text-to-video',
      input: { prompt: 'Test', resolution: '480p', duration: 5, aspectRatio: '16:9' },
    })!;
    expect(t2v480.estimatedCostMicros).toBe(513_600);
    expect(t2v480.reservationMicros).toBeGreaterThan(t2v480.estimatedCostMicros);

    const t2v720 = boundedTokenEstimate(pika25, {
      modelId: 'bytedance/seedance-2.5',
      routeId: PIKA_25,
      operation: 'text-to-video',
      input: { prompt: 'Test', resolution: '720p', duration: 5, aspectRatio: '16:9' },
    })!;
    expect(t2v720.estimatedCostMicros).toBe(1_155_600);
    expect(t2v720.reservationMicros).toBeGreaterThan(t2v720.estimatedCostMicros);

    const t2v1080 = boundedTokenEstimate(pika25, {
      modelId: 'bytedance/seedance-2.5',
      routeId: PIKA_25,
      operation: 'text-to-video',
      input: { prompt: 'Test', resolution: '1080p', duration: 5, aspectRatio: '16:9' },
    })!;
    expect(t2v1080.estimatedCostMicros).toBe(2_843_100);
    expect(t2v1080.reservationMicros).toBeGreaterThan(t2v1080.estimatedCostMicros);

    // Seedance 2.5 Flash ($7.00 / 1M tokens)
    const flash480 = boundedTokenEstimate(pikaFlash, {
      modelId: 'bytedance/seedance-2.5-flash',
      routeId: PIKA_FLASH,
      operation: 'text-to-video',
      input: { prompt: 'Test', resolution: '480p', duration: 5, aspectRatio: '16:9' },
    })!;
    expect(flash480.estimatedCostMicros).toBe(336_000);
    expect(flash480.reservationMicros).toBeGreaterThan(flash480.estimatedCostMicros);

    // Video edit: probed 6s source clip tightens reservation vs unprobed 30s fallback
    const editUnprobed = boundedTokenEstimate(pika25, {
      modelId: 'bytedance/seedance-2.5',
      routeId: PIKA_25,
      operation: 'video-edit',
      input: { prompt: 'Warm sunset grade', sourceVideo: VIDEO_ASSET, resolution: '720p' },
    })!;
    const editProbed = boundedTokenEstimate(
      pika25,
      {
        modelId: 'bytedance/seedance-2.5',
        routeId: PIKA_25,
        operation: 'video-edit',
        input: { prompt: 'Warm sunset grade', sourceVideo: VIDEO_ASSET, resolution: '720p' },
      },
      { inputMedia: { sourceVideoDurationSeconds: 6 } },
    )!;
    expect(editProbed.reservationMicros).toBeLessThan(editUnprobed.reservationMicros);
    expect(editProbed.estimatedCostMicros).toBeLessThanOrEqual(editProbed.reservationMicros);

    // Draft finalization uses 1080p ceiling on Seedance 2.5 and is unavailable on Flash
    const draftFinal = boundedTokenEstimate(pika25, {
      modelId: 'bytedance/seedance-2.5',
      routeId: PIKA_25,
      operation: 'text-to-video',
      input: { draftJobId: DRAFT_JOB_ID, resolution: '1080p' },
    })!;
    expect(draftFinal.estimatedCostMicros).toBeGreaterThan(0);
    expect(draftFinal.reservationMicros).toBeGreaterThanOrEqual(draftFinal.estimatedCostMicros);
  });

  it('computes exact Runway credit quotes and deterministic opaque/fallback settlement across all 5 operations', () => {
    const { route: runway25, deployment: runwayDep } = getRoute(RUNWAY_25);
    const { route: runwayFlash } = getRoute(RUNWAY_FLASH);

    // Seedance 2.5 T2V 720p 5s = 30 credits/s * 5 = $1.50
    const t2vReq: GenerateInput = {
      modelId: 'bytedance/seedance-2.5',
      routeId: RUNWAY_25,
      operation: 'text-to-video',
      billing: 'managed',
      input: { prompt: 'Test', resolution: '720p', duration: 5, aspectRatio: '16:9' },
    };
    const t2vQuote = opaquePublishedTariffQuote(runway25, t2vReq)!;
    expect(t2vQuote.amountMicros).toBe(1_500_000);
    expect(listedPriceFallbackQuote(runway25, t2vReq, runwayDep)?.amountMicros).toBe(1_500_000);

    // Seedance 2.5 Flash T2V 480p 4s = 13 credits/s * 4 = 52 credits = $0.52 (matches 52-credit min)
    const flashReq: GenerateInput = {
      modelId: 'bytedance/seedance-2.5-flash',
      routeId: RUNWAY_FLASH,
      operation: 'text-to-video',
      billing: 'managed',
      input: { prompt: 'Test', resolution: '480p', duration: 4, aspectRatio: '16:9' },
    };
    expect(opaquePublishedTariffQuote(runwayFlash, flashReq)?.amountMicros).toBe(520_000);

    // Reference-to-video with image + audio refs only (image & audio refs are free on Runway!)
    const r2vImgAud = boundedManagedRouteQuote(runway25, {
      modelId: 'bytedance/seedance-2.5',
      routeId: RUNWAY_25,
      operation: 'reference-to-video',
      billing: 'managed',
      input: {
        prompt: 'Keep subject consistent',
        resolution: '720p',
        duration: 5,
        aspectRatio: '16:9',
        references: [
          { type: 'image', asset: IMAGE_ASSET },
          { type: 'audio', asset: AUDIO_ASSET },
        ],
      },
    })!;
    expect(r2vImgAud.estimatedCostMicros).toBe(1_500_000);
    expect(r2vImgAud.reservationMicros ?? r2vImgAud.estimatedCostMicros).toBe(1_500_000);

    // Reference-to-video with 10s probed video ref at 720p:
    // Exact billable estimate: 5s * $0.30 + 10s * $0.15 = $3.00; reservation (+1s headroom): $3.15
    const r2vVid = boundedManagedRouteQuote(
      runway25,
      {
        modelId: 'bytedance/seedance-2.5',
        routeId: RUNWAY_25,
        operation: 'reference-to-video',
        billing: 'managed',
        input: {
          prompt: 'Match motion',
          resolution: '720p',
          duration: 5,
          aspectRatio: '16:9',
          references: [{ type: 'video', asset: VIDEO_ASSET }],
        },
      },
      { inputMedia: { referenceVideoDurationsSeconds: [10] } },
    )!;
    expect(r2vVid.estimatedCostMicros).toBe(3_000_000);
    expect(r2vVid.reservationMicros).toBe(3_150_000);

    // Video-edit on Seedance 2.5 (renders up to 1080p when source dims unmeasured: $0.68/s out + $0.34/s in)
    // Probed 6s clip: exact estimate = 6 * $0.68 + 6 * $0.34 = $6.12; reservation (+1s headroom) = $7.14
    const editReq: GenerateInput = {
      modelId: 'bytedance/seedance-2.5',
      routeId: RUNWAY_25,
      operation: 'video-edit',
      billing: 'managed',
      input: {
        prompt: 'Turn sky to sunset',
        sourceVideo: VIDEO_ASSET,
      },
    };
    const editProbed = boundedManagedRouteQuote(runway25, editReq, {
      inputMedia: { sourceVideoDurationSeconds: 6 },
    })!;
    expect(editProbed.estimatedCostMicros).toBe(6_120_000);
    expect(editProbed.reservationMicros).toBe(7_140_000);
    expect(editProbed.notices[0]).toMatch(/upper bound/i);
    expect(
      listedPriceFallbackQuote(runway25, editReq, runwayDep, {
        inputMedia: { sourceVideoDurationSeconds: 6 },
      })?.amountMicros,
    ).toBe(6_120_000);
    // Strict settlement refuses to treat unmeasured max clip lengths or unprobed output as exact usage
    expect(
      listedPriceFallbackQuote(runway25, editReq, runwayDep, {
        requireExactRunwayUsage: true,
      }),
    ).toBeNull();

    // Explicit resolution on non-draft Runway video-edit is rejected from quoting
    expect(
      boundedManagedRouteQuote(runway25, {
        ...editReq,
        input: { ...editReq.input, resolution: '480p' },
      }),
    ).toBeNull();

    // When container dimensions confirm <=720p source or delivered video, Runway Seedance 2.5 video-edit
    // prices and settles at the 720p tariff ($0.30/s out + $0.15/s in):
    // 6s exact = $2.70 (reservation with +1s headroom = $3.15); 5s delivered = $2.25 (NO +1s headroom)
    const edit720pSource = boundedManagedRouteQuote(runway25, editReq, {
      inputMedia: {
        sourceVideoDurationSeconds: 6,
        sourceVideoDimensions: { width: 1280, height: 720 },
      },
    })!;
    expect(edit720pSource.estimatedCostMicros).toBe(2_700_000);
    expect(edit720pSource.reservationMicros).toBe(3_150_000);
    expect(edit720pSource.notices[0]).toMatch(/720p/);
    const edit720pDelivered = listedPriceFallbackQuote(runway25, editReq, runwayDep, {
      inputMedia: {
        sourceVideoDurationSeconds: 5,
        deliveredOutputDurationSeconds: 5,
        deliveredOutputVideoDimensions: { width: 1280, height: 720 },
      },
      requireExactRunwayUsage: true,
    })!;
    // 5s delivered out * $0.30 + 5s measured input * $0.15 = 225 credits = $2.25
    expect(edit720pDelivered.amountMicros).toBe(2_250_000);

    // Video-extend on Seedance 2.5 Flash (max 720p: $0.20/s output + $0.10/s input)
    // 5s extension of 10s probed clip: exact = 5*$0.20 + 10*$0.10 = $2.00; reservation (+1s headroom) = $2.10
    const extendFlash = boundedManagedRouteQuote(
      runwayFlash,
      {
        modelId: 'bytedance/seedance-2.5-flash',
        routeId: RUNWAY_FLASH,
        operation: 'video-extend',
        billing: 'managed',
        input: {
          prompt: 'Continue camera pan',
          sourceVideo: VIDEO_ASSET,
          duration: 5,
        },
      },
      { inputMedia: { sourceVideoDurationSeconds: 10 } },
    )!;
    expect(extendFlash.estimatedCostMicros).toBe(2_000_000);
    expect(extendFlash.reservationMicros).toBe(2_100_000);

    // Draft finalization on Seedance 2.5:
    // - Stateless reservation retains the conservative 1080p * 30s + 30s input ceiling ($30.60)
    // - listedPriceFallbackQuote refuses to permanently settle the $30.60 ceiling without draft metadata
    // - When owned draft metadata is resolved (5s text-only draft), both quote and settlement use $3.40
    const draftFinalInput: GenerateInput = {
      modelId: 'bytedance/seedance-2.5',
      routeId: RUNWAY_25,
      operation: 'text-to-video',
      billing: 'managed',
      input: { draftJobId: DRAFT_JOB_ID, resolution: '1080p' },
    };
    const draftFinal = boundedManagedRouteQuote(runway25, draftFinalInput)!;
    expect(draftFinal.estimatedCostMicros).toBe(30_600_000);
    expect(draftFinal.reservationMicros ?? draftFinal.estimatedCostMicros).toBe(30_600_000);
    expect(listedPriceFallbackQuote(runway25, draftFinalInput, runwayDep)).toBeNull();
    const resolvedDraftFinal = boundedManagedRouteQuote(runway25, draftFinalInput, {
      inputMedia: { draftOutputDurationSeconds: 5, draftInputVideoSeconds: 0 },
    })!;
    expect(resolvedDraftFinal.estimatedCostMicros).toBe(3_400_000);
    expect(
      listedPriceFallbackQuote(runway25, draftFinalInput, runwayDep, {
        inputMedia: { draftOutputDurationSeconds: 5, draftInputVideoSeconds: 0 },
      })?.amountMicros,
    ).toBe(3_400_000);
  });
});

describe('Pika Seedance 2.5 & 2.5 Flash adapter protocol', () => {
  it('submits text-to-video, image-to-video (first+last), reference-to-video, video-edit, video-extend, and draft-to-video', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown>; idempotencyKey: string }> = [];
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      const headers = new Headers(init?.headers);
      calls.push({
        url: String(url),
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
        idempotencyKey: headers.get('Idempotency-Key') ?? '',
      });
      return jsonResponse({ id: `pika-job-${calls.length}` });
    });
    const adapter = createPikaAdapter({
      env: { PIKA_API_KEY: 'pika-synthetic' },
      fetch: fetchMock,
    });

    // 1. text-to-video (2.5 with draft + seed + bitrateMode + watermark)
    await expect(
      adapter.submit(
        adapterContext(PIKA_25, 'text-to-video', {
          resolution: '480p',
          duration: 6,
          aspectRatio: '16:9',
          audio: false,
          draft: true,
          watermark: true,
          bitrateMode: 'high',
          seed: 42,
        }),
      ),
    ).resolves.toEqual({ upstreamId: 'pika-job-1' });
    expect(calls[0]!.url).toBe(
      'https://api.dev.pika.art/v1/media/bytedance/seedance-2.5/text-to-video',
    );
    expect(calls[0]!.body).toEqual({
      prompt: 'Ocean waves rolling onto basalt rocks at dusk.',
      duration: 6,
      resolution: '480p',
      generate_audio: false,
      watermark: true,
      ratio: '16:9',
      bitrate_mode: 'high',
      seed: 42,
      draft: true,
    });
    expect(calls[0]!.idempotencyKey).toBe('00000000-0000-4000-8000-000000000010');

    // 2. image-to-video (Flash, first+last frames -> adaptive ratio)
    await expect(
      adapter.submit(
        adapterContext(PIKA_FLASH, 'image-to-video', {
          resolution: '720p',
          duration: 'auto',
          aspectRatio: 'source',
          firstFrame: { url: 'https://assets.example/first.png' },
          lastFrame: { url: 'https://assets.example/last.png' },
        }),
      ),
    ).resolves.toEqual({ upstreamId: 'pika-job-2' });
    expect(calls[1]!.url).toBe(
      'https://api.dev.pika.art/v1/media/bytedance/seedance-2.5-flash/image-to-video',
    );
    expect(calls[1]!.body).toEqual({
      prompt: 'Ocean waves rolling onto basalt rocks at dusk.',
      duration: 'auto',
      resolution: '720p',
      generate_audio: true,
      watermark: false,
      ratio: 'adaptive',
      image_url: 'https://assets.example/first.png',
      end_image_url: 'https://assets.example/last.png',
    });

    // 3. reference-to-video (image + video + audio refs, aspectRatio: 'source' -> 'adaptive')
    await expect(
      adapter.submit(
        adapterContext(PIKA_25, 'reference-to-video', {
          resolution: '1080p',
          duration: 5,
          aspectRatio: 'source',
          references: [
            { type: 'image', asset: { url: 'https://assets.example/ref.png' } },
            { type: 'video', asset: { url: 'https://assets.example/ref.mp4' } },
            { type: 'audio', asset: { url: 'https://assets.example/ref.mp3' } },
          ],
        }),
      ),
    ).resolves.toEqual({ upstreamId: 'pika-job-3' });
    expect(calls[2]!.url).toBe(
      'https://api.dev.pika.art/v1/media/bytedance/seedance-2.5/reference-to-video',
    );
    expect(calls[2]!.body).toEqual({
      prompt: 'Ocean waves rolling onto basalt rocks at dusk.',
      duration: 5,
      resolution: '1080p',
      generate_audio: true,
      watermark: false,
      ratio: 'adaptive',
      omni_reference_task_type: 'reference',
      image_urls: ['https://assets.example/ref.png'],
      video_urls: ['https://assets.example/ref.mp4'],
      audio_urls: ['https://assets.example/ref.mp3'],
    });

    // 4. video-edit -> omni_reference_task_type: 'edit', duration: 'auto', ratio: 'adaptive'
    await expect(
      adapter.submit(
        adapterContext(PIKA_25, 'video-edit', {
          resolution: '720p',
          aspectRatio: 'source',
          sourceVideo: { url: 'https://assets.example/source.mp4' },
          references: [
            { type: 'image', asset: { url: 'https://assets.example/style.png' } },
            { type: 'video', asset: { url: 'https://assets.example/extra.mp4' } },
          ],
        }),
      ),
    ).resolves.toEqual({ upstreamId: 'pika-job-4' });
    expect(calls[3]!.url).toBe(
      'https://api.dev.pika.art/v1/media/bytedance/seedance-2.5/reference-to-video',
    );
    expect(calls[3]!.body).toEqual({
      prompt: 'Ocean waves rolling onto basalt rocks at dusk.',
      duration: 'auto',
      resolution: '720p',
      generate_audio: true,
      watermark: false,
      ratio: 'adaptive',
      omni_reference_task_type: 'edit',
      video_urls: ['https://assets.example/source.mp4', 'https://assets.example/extra.mp4'],
      image_urls: ['https://assets.example/style.png'],
    });

    // 5. video-extend (Flash) -> omni_reference_task_type: 'extend', explicit duration, ratio: 'adaptive'
    await expect(
      adapter.submit(
        adapterContext(PIKA_FLASH, 'video-extend', {
          resolution: '720p',
          duration: 8,
          aspectRatio: 'auto',
          sourceVideo: { url: 'https://assets.example/clip.mp4' },
        }),
      ),
    ).resolves.toEqual({ upstreamId: 'pika-job-5' });
    expect(calls[4]!.url).toBe(
      'https://api.dev.pika.art/v1/media/bytedance/seedance-2.5-flash/reference-to-video',
    );
    expect(calls[4]!.body).toEqual({
      prompt: 'Ocean waves rolling onto basalt rocks at dusk.',
      duration: 8,
      resolution: '720p',
      generate_audio: true,
      watermark: false,
      ratio: 'adaptive',
      omni_reference_task_type: 'extend',
      video_urls: ['https://assets.example/clip.mp4'],
    });

    // 6. draftJobId -> /bytedance/seedance-2.5/draft-to-video
    await expect(
      adapter.submit(
        adapterContext(
          PIKA_25,
          'text-to-video',
          { draftJobId: DRAFT_JOB_ID, resolution: '1080p', watermark: false },
          { previousUpstreamId: UPSTREAM_DRAFT_ID },
        ),
      ),
    ).resolves.toEqual({ upstreamId: 'pika-job-6' });
    expect(calls[5]!.url).toBe(
      'https://api.dev.pika.art/v1/media/bytedance/seedance-2.5/draft-to-video',
    );
    expect(calls[5]!.body).toEqual({
      draft_job_id: UPSTREAM_DRAFT_ID,
      resolution: '1080p',
      watermark: false,
    });
  });

  it('returns providerDraftId on draft poll and settles authoritative billing.charge_micro_usd', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          status: 'completed',
          output: { video: { url: 'https://cdn.pika.art/draft.mp4', content_type: 'video/mp4' } },
          billing: { state: 'pending' },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          status: 'completed',
          output: { video: { url: 'https://cdn.pika.art/draft.mp4', content_type: 'video/mp4' } },
          billing: { state: 'settled', charge_micro_usd: 513_600 },
        }),
      );
    const adapter = createPikaAdapter({
      env: { PIKA_API_KEY: 'pika-synthetic' },
      fetch: fetchMock,
    });
    const ctx = {
      ...adapterContext(PIKA_25, 'text-to-video', {
        resolution: '480p',
        duration: 5,
        audio: false,
        draft: true,
      }),
      upstreamId: UPSTREAM_DRAFT_ID,
    };

    const pending = await adapter.poll(ctx);
    expect(pending.status).toBe('succeeded');
    expect(pending.billedCostMicros).toBeNull();
    expect(pending.providerDraftId).toBe(UPSTREAM_DRAFT_ID);
    expect(pending.retryAfterMs).toBeGreaterThan(0);

    const settled = await adapter.poll(ctx);
    expect(settled.status).toBe('succeeded');
    expect(settled.billedCostMicros).toBe(513_600);
    expect(settled.providerDraftId).toBe(UPSTREAM_DRAFT_ID);
    expect(settled.outputs).toEqual([
      { url: 'https://cdn.pika.art/draft.mp4', mediaType: 'video/mp4', fidelity: 'unverified' },
    ]);
  });

  it('rejects unsupported Pika Seedance 2.5 arguments before dispatch', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const adapter = createPikaAdapter({
      env: { PIKA_API_KEY: 'pika-synthetic' },
      fetch: fetchMock,
    });

    // codec unsupported on Pika
    expect(
      adapter.preflight?.(
        adapterContext(PIKA_25, 'text-to-video', { resolution: '720p', codec: 'H265' }),
      ),
    ).toMatch(/codec/i);

    // empty prompt
    expect(
      adapter.preflight?.(
        adapterContext(PIKA_25, 'text-to-video', { prompt: '   ', resolution: '720p' }),
      ),
    ).toMatch(/prompt/i);

    // prompt > 30,000 chars
    expect(
      adapter.preflight?.(
        adapterContext(PIKA_25, 'text-to-video', {
          prompt: 'a'.repeat(30_001),
          resolution: '720p',
        }),
      ),
    ).toMatch(/30,000/);

    // seed out of int32 range
    expect(
      adapter.preflight?.(
        adapterContext(PIKA_25, 'text-to-video', {
          resolution: '720p',
          seed: 2_147_483_648,
        }),
      ),
    ).toMatch(/2,147,483,647/);

    // explicit aspectRatio on image-to-video
    expect(
      adapter.preflight?.(
        adapterContext(PIKA_25, 'image-to-video', {
          resolution: '720p',
          aspectRatio: '16:9',
          firstFrame: { url: 'https://assets.example/first.png' },
        }),
      ),
    ).toMatch(/aspect ratio/i);

    // Flash rejects 1080p, draft, and draftJobId
    expect(
      adapter.preflight?.(adapterContext(PIKA_FLASH, 'text-to-video', { resolution: '1080p' })),
    ).toMatch(/480p and 720p/i);
    expect(
      adapter.preflight?.(
        adapterContext(PIKA_FLASH, 'text-to-video', {
          resolution: '480p',
          audio: false,
          draft: true,
        }),
      ),
    ).toMatch(/draft/i);
    expect(
      adapter.preflight?.(
        adapterContext(PIKA_FLASH, 'text-to-video', {
          draftJobId: DRAFT_JOB_ID,
          resolution: '1080p',
        }),
      ),
    ).toMatch(/draft/i);

    // video-edit rejects > 4 extra videos on Flash (total 5 including sourceVideo)
    expect(
      adapter.preflight?.(
        adapterContext(PIKA_FLASH, 'video-edit', {
          resolution: '720p',
          sourceVideo: { url: 'https://assets.example/src.mp4' },
          references: Array.from({ length: 5 }, (_, i) => ({
            type: 'video' as const,
            asset: { url: `https://assets.example/v${i}.mp4` },
          })),
        }),
      ),
    ).toMatch(/at most 4 additional reference videos/i);

    // previousJobId rejected
    await expect(
      adapter.submit(
        adapterContext(
          PIKA_25,
          'video-extend',
          { resolution: '720p', sourceVideo: { url: 'https://assets.example/src.mp4' } },
          { previousJobId: DRAFT_JOB_ID },
        ),
      ),
    ).rejects.toBeInstanceOf(SubmissionRejected);

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Runway Seedance 2.5 & 2.5 Flash adapter protocol', () => {
  it('submits text-to-video, image-to-video, reference-to-video, video-edit, video-extend, and draftTaskId', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      calls.push({
        url: String(url),
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      });
      return jsonResponse({ id: `rw-task-${calls.length}` });
    });
    const adapter = createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'runway-synthetic' },
      fetch: fetchMock,
    });

    // 1. text-to-video (2.5 with draft + seed)
    await expect(
      adapter.submit(
        adapterContext(RUNWAY_25, 'text-to-video', {
          resolution: '480p',
          duration: 5,
          aspectRatio: '9:16',
          audio: false,
          draft: true,
          seed: 3_000_000_000,
        }),
      ),
    ).resolves.toEqual({ upstreamId: 'rw-task-1' });
    expect(calls[0]!.url).toBe('https://api.dev.runwayml.com/v1/text_to_video');
    expect(calls[0]!.body).toEqual({
      model: 'seedance2_5',
      duration: 5,
      ratio: '480:854',
      promptText: 'Ocean waves rolling onto basalt rocks at dusk.',
      audio: false,
      seed: 3_000_000_000,
      draft: true,
    });

    // 2. image-to-video (first frame only -> bare URI)
    await expect(
      adapter.submit(
        adapterContext(RUNWAY_FLASH, 'image-to-video', {
          resolution: '720p',
          duration: 6,
          aspectRatio: '16:9',
          firstFrame: { url: 'https://assets.example/first.png' },
        }),
      ),
    ).resolves.toEqual({ upstreamId: 'rw-task-2' });
    expect(calls[1]!.url).toBe('https://api.dev.runwayml.com/v1/image_to_video');
    expect(calls[1]!.body).toEqual({
      model: 'seedance2_5_flash',
      promptImage: 'https://assets.example/first.png',
      duration: 6,
      ratio: '1280:720',
      promptText: 'Ocean waves rolling onto basalt rocks at dusk.',
      audio: true,
    });

    // 3. image-to-video (first + last frames -> array with positions)
    await expect(
      adapter.submit(
        adapterContext(RUNWAY_25, 'image-to-video', {
          resolution: '1080p',
          duration: 'auto',
          aspectRatio: '1:1',
          firstFrame: { url: 'https://assets.example/first.png' },
          lastFrame: { url: 'https://assets.example/last.png' },
        }),
      ),
    ).resolves.toEqual({ upstreamId: 'rw-task-3' });
    expect(calls[2]!.url).toBe('https://api.dev.runwayml.com/v1/image_to_video');
    expect(calls[2]!.body).toEqual({
      model: 'seedance2_5',
      promptImage: [
        { uri: 'https://assets.example/first.png', position: 'first' },
        { uri: 'https://assets.example/last.png', position: 'last' },
      ],
      duration: 'auto',
      ratio: '1440:1440',
      promptText: 'Ocean waves rolling onto basalt rocks at dusk.',
      audio: true,
    });

    // 4. reference-to-video -> /v1/text_to_video with typed reference arrays
    await expect(
      adapter.submit(
        adapterContext(RUNWAY_25, 'reference-to-video', {
          resolution: '720p',
          duration: 7,
          aspectRatio: '21:9',
          references: [
            { type: 'image', asset: { url: 'https://assets.example/char.png' } },
            { type: 'video', asset: { url: 'https://assets.example/motion.mp4' } },
            { type: 'audio', asset: { url: 'https://assets.example/voice.mp3' } },
          ],
        }),
      ),
    ).resolves.toEqual({ upstreamId: 'rw-task-4' });
    expect(calls[3]!.url).toBe('https://api.dev.runwayml.com/v1/text_to_video');
    expect(calls[3]!.body).toEqual({
      model: 'seedance2_5',
      duration: 7,
      ratio: '1470:630',
      promptText: 'Ocean waves rolling onto basalt rocks at dusk.',
      audio: true,
      references: [{ uri: 'https://assets.example/char.png' }],
      referenceVideos: [{ type: 'video', uri: 'https://assets.example/motion.mp4' }],
      referenceAudio: [{ type: 'audio', uri: 'https://assets.example/voice.mp3' }],
    });

    // 5. video-edit -> /v1/video_to_video with mode: 'edit', duration: 'auto', NO ratio and NO resolution
    await expect(
      adapter.submit(
        adapterContext(RUNWAY_25, 'video-edit', {
          aspectRatio: 'source',
          sourceVideo: { url: 'https://assets.example/source.mp4' },
          references: [{ type: 'image', asset: { url: 'https://assets.example/jacket.png' } }],
        }),
      ),
    ).resolves.toEqual({ upstreamId: 'rw-task-5' });
    expect(calls[4]!.url).toBe('https://api.dev.runwayml.com/v1/video_to_video');
    expect(calls[4]!.body).toEqual({
      model: 'seedance2_5',
      promptVideo: 'https://assets.example/source.mp4',
      mode: 'edit',
      duration: 'auto',
      promptText: 'Ocean waves rolling onto basalt rocks at dusk.',
      audio: true,
      references: [{ uri: 'https://assets.example/jacket.png' }],
    });
    expect(calls[4]!.body).not.toHaveProperty('ratio');

    // 6. video-extend (Flash) -> /v1/video_to_video with mode: 'extend', explicit duration, NO ratio and NO resolution
    await expect(
      adapter.submit(
        adapterContext(RUNWAY_FLASH, 'video-extend', {
          duration: 10,
          aspectRatio: 'auto',
          sourceVideo: { url: 'https://assets.example/clip.mp4' },
        }),
      ),
    ).resolves.toEqual({ upstreamId: 'rw-task-6' });
    expect(calls[5]!.url).toBe('https://api.dev.runwayml.com/v1/video_to_video');
    expect(calls[5]!.body).toEqual({
      model: 'seedance2_5_flash',
      promptVideo: 'https://assets.example/clip.mp4',
      mode: 'extend',
      duration: 10,
      promptText: 'Ocean waves rolling onto basalt rocks at dusk.',
      audio: true,
    });
    expect(calls[5]!.body).not.toHaveProperty('ratio');

    // 7. draftJobId -> /v1/text_to_video with ONLY { model, draftTaskId }
    await expect(
      adapter.submit(
        adapterContext(
          RUNWAY_25,
          'text-to-video',
          { draftJobId: DRAFT_JOB_ID, resolution: '1080p' },
          { previousUpstreamId: UPSTREAM_DRAFT_ID },
        ),
      ),
    ).resolves.toEqual({ upstreamId: 'rw-task-7' });
    expect(calls[6]!.url).toBe('https://api.dev.runwayml.com/v1/text_to_video');
    expect(calls[6]!.body).toEqual({
      model: 'seedance2_5',
      draftTaskId: UPSTREAM_DRAFT_ID,
    });
  });

  it('returns providerDraftId on draft poll and keeps billedCostMicros null for opaque Runway tasks', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        status: 'SUCCEEDED',
        output: ['https://cdn.runwayml.com/draft.mp4'],
        estimatedCost: { credits: 100 },
      }),
    );
    const adapter = createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'runway-synthetic' },
      fetch: fetchMock,
    });
    const result = await adapter.poll({
      ...adapterContext(RUNWAY_25, 'text-to-video', {
        resolution: '480p',
        duration: 5,
        audio: false,
        draft: true,
      }),
      upstreamId: UPSTREAM_DRAFT_ID,
    });
    expect(result).toMatchObject({
      status: 'succeeded',
      billedCostMicros: null,
      providerDraftId: UPSTREAM_DRAFT_ID,
      outputs: [{ url: 'https://cdn.runwayml.com/draft.mp4' }],
    });
  });

  it('rejects unsupported Runway Seedance 2.5 arguments before dispatch', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const adapter = createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'runway-synthetic' },
      fetch: fetchMock,
    });

    for (const bad of [
      { codec: 'H264' as const },
      { bitrateMode: 'high' as const },
      { watermark: true },
    ]) {
      expect(
        adapter.preflight?.(
          adapterContext(RUNWAY_25, 'text-to-video', { resolution: '720p', ...bad }),
        ),
      ).toBeTruthy();
    }

    // prompt > 15,000 chars
    expect(
      adapter.preflight?.(
        adapterContext(RUNWAY_25, 'text-to-video', {
          prompt: 'x'.repeat(15_001),
          resolution: '720p',
        }),
      ),
    ).toMatch(/15,000/);

    // Flash rejects 1080p, draft, and draftJobId
    expect(
      adapter.preflight?.(adapterContext(RUNWAY_FLASH, 'text-to-video', { resolution: '1080p' })),
    ).toMatch(/480p and 720p/i);
    expect(
      adapter.preflight?.(
        adapterContext(RUNWAY_FLASH, 'text-to-video', {
          resolution: '480p',
          audio: false,
          draft: true,
        }),
      ),
    ).toMatch(/draft/i);
    expect(
      adapter.preflight?.(
        adapterContext(RUNWAY_FLASH, 'text-to-video', {
          draftJobId: DRAFT_JOB_ID,
          resolution: '1080p',
        }),
      ),
    ).toMatch(/draft/i);

    // Explicit aspect ratio on video-edit/extend
    expect(
      adapter.preflight?.(
        adapterContext(RUNWAY_25, 'video-edit', {
          aspectRatio: '16:9',
          sourceVideo: { url: 'https://assets.example/src.mp4' },
        }),
      ),
    ).toMatch(/aspect ratio/i);

    // Explicit resolution on non-draft Runway video-edit/extend is rejected (resolution is source-derived)
    for (const op of ['video-edit', 'video-extend'] as const) {
      for (const [routeId, badRes] of [
        [RUNWAY_25, '480p'],
        [RUNWAY_25, '1080p'],
        [RUNWAY_FLASH, '480p'],
      ] as const) {
        expect(
          adapter.preflight?.(
            adapterContext(routeId, op, {
              resolution: badRes,
              ...(op === 'video-extend' ? { duration: 5 } : {}),
              sourceVideo: { url: 'https://assets.example/src.mp4' },
            }),
          ),
        ).toMatch(/derive output resolution from the source video/i);
      }
      // Qualified 480p draft preview on Seedance 2.5 edit/extend remains allowed
      expect(
        adapter.preflight?.(
          adapterContext(RUNWAY_25, op, {
            resolution: '480p',
            draft: true,
            ...(op === 'video-extend' ? { duration: 5 } : {}),
            sourceVideo: { url: 'https://assets.example/src.mp4' },
          }),
        ),
      ).toBeNull();
    }

    // Source / omitted / auto aspectRatio rejected on Runway image-to-video (cannot preserve source proportions)
    for (const routeId of [RUNWAY_25, RUNWAY_FLASH] as const) {
      for (const badRatio of ['source', 'auto', undefined] as const) {
        expect(
          adapter.preflight?.(
            adapterContext(routeId, 'image-to-video', {
              resolution: '720p',
              duration: 5,
              ...(badRatio ? { aspectRatio: badRatio } : {}),
              firstFrame: { url: 'https://assets.example/portrait.png' },
            }),
          ),
        ).toMatch(/explicit aspectRatio/i);
        await expect(
          adapter.submit(
            adapterContext(routeId, 'image-to-video', {
              resolution: '720p',
              duration: 5,
              ...(badRatio ? { aspectRatio: badRatio } : {}),
              firstFrame: { url: 'https://assets.example/portrait.png' },
            }),
          ),
        ).rejects.toBeInstanceOf(SubmissionRejected);
      }
      // auto aspectRatio rejected on text-to-video / reference-to-video
      expect(
        adapter.preflight?.(
          adapterContext(routeId, 'text-to-video', {
            resolution: '720p',
            duration: 5,
            aspectRatio: 'auto',
          }),
        ),
      ).toMatch(/explicit aspectRatio/i);
    }

    // Smart routing excludes Runway when default image-to-video aspectRatio ('source') is requested
    const smartSourcePlan = planGeneration(
      parseGenerationRequest({
        modelId: 'bytedance/seedance-2.5',
        operation: 'image-to-video',
        billing: 'managed',
        input: {
          prompt: 'Portrait subject blinks softly',
          firstFrame: IMAGE_ASSET,
          resolution: '720p',
          duration: 5,
        },
      }),
      { executableRouteIds: [PIKA_25, RUNWAY_25] },
    );
    expect(smartSourcePlan.selectedRouteId).toBe(PIKA_25);
    expect(smartSourcePlan.candidates.find((c) => c.routeId === RUNWAY_25)?.issues?.[0]?.code).toBe(
      'unsupported_aspect_ratio',
    );

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Playground Seedance 2.5 draft finalization helper', () => {
  it('supports Pika and Runway draft finalization across text-to-video and image-to-video without injecting fal-only codec', () => {
    for (const [routeId, deploymentId] of [
      [PIKA_25, 'pika-undisclosed'],
      [RUNWAY_25, 'runway-undisclosed'],
    ] as const) {
      for (const operation of ['text-to-video', 'image-to-video'] as const) {
        const draftJob: Job = {
          id: DRAFT_JOB_ID,
          workspaceId: 'ws-seedance',
          status: 'succeeded',
          deliveryStatus: 'available',
          input: {
            modelId: 'bytedance/seedance-2.5',
            operation,
            routeId,
            billing: 'managed',
            input: {
              prompt: 'Sunlit waves',
              resolution: '480p',
              duration: 5,
              audio: false,
              draft: true,
              ...(operation === 'image-to-video'
                ? {
                    firstFrame: IMAGE_ASSET,
                    aspectRatio: routeId === RUNWAY_25 ? '9:16' : 'source',
                  }
                : {}),
            },
          },
          routeId,
          deploymentId,
          upstreamId: UPSTREAM_DRAFT_ID,
          outputs: [],
          error: null,
          createdAt: '2026-12-14T10:00:00.000Z',
          updatedAt: '2026-12-14T10:01:00.000Z',
          reservedMicros: 600_000,
          settledMicros: 513_600,
          attemptCount: 1,
          executionTiming: null,
        };
        expect(isSeedanceDraftFinalizable(draftJob, catalog)).toBe(true);
        const finalReq = buildSeedanceDraftFinalizationRequest(draftJob, catalog)!;
        expect(finalReq).toMatchObject({
          modelId: 'bytedance/seedance-2.5',
          operation,
          routeId,
          billing: 'managed',
          input: {
            prompt: 'Sunlit waves',
            draftJobId: DRAFT_JOB_ID,
            resolution: '1080p',
          },
        });
        expect(finalReq.input.codec).toBeUndefined();
        expect(finalReq.input.aspectRatio).toBeUndefined();
        // Validates cleanly for both Pika and Runway routes (including Runway image-to-video draft finalization without aspectRatio)
        const plan = planGeneration(parseGenerationRequest(finalReq), {
          executableRouteIds: [routeId],
        });
        expect(plan.selectedRouteId).toBe(routeId);
      }
    }
  });
});

describe('End-to-end REST API & MCP parity for Seedance 2.5 & 2.5 Flash on Pika and Runway', () => {
  const apps: Array<Awaited<ReturnType<typeof buildApp>>> = [];
  const clients: Client[] = [];

  afterEach(async () => {
    while (clients.length) await clients.pop()!.close();
    while (apps.length) await apps.pop()!.close();
  });

  it('exposes discovery, pricing estimates, route validation, and managed + BYOK generation over both REST and MCP', async () => {
    const executableRouteIds = [PIKA_25, PIKA_FLASH, RUNWAY_25, RUNWAY_FLASH];
    const submittedRequests: Array<{ routeId: string; operation: Operation; billing: string }> = [];

    const accounts = {
      authenticate: async (token: string) =>
        token === 'seedance-test-token'
          ? { workspaceId: 'ws-seedance', scopes: ['read', 'generate'] }
          : null,
    } as unknown as AccountStore;

    let jobSeq = 0;
    const engine: EngineLike = {
      accounts,
      getExecutableRouteIds: () => executableRouteIds,
      estimateGeneration: async (input) => estimateGenerationPricing(input, { executableRouteIds }),
      getBalance: async () => ({
        availableMicros: 500_000_000,
        reservedMicros: 0,
        currency: 'USD',
      }),
      routeMetrics: async () => [],
      getJob: async () => null,
      listJobs: async () => [],
      cancel: async () => {
        throw new Error('cancel not used');
      },
      submit: async ({ workspaceId, input: rawInput }) => {
        const parsed = parseGenerationRequest(rawInput);
        const plan = planGeneration(parsed, { executableRouteIds });
        if (!plan.selectedRouteId) {
          throw new Error(
            `Rejected ${parsed.modelId} ${parsed.operation}: ${plan.candidates[0]?.reason}`,
          );
        }
        const selected = catalog.routes.find((r) => r.id === plan.selectedRouteId)!;
        submittedRequests.push({
          routeId: selected.id,
          operation: parsed.operation,
          billing: parsed.billing ?? 'managed',
        });
        return {
          id: `00000000-0000-4000-8000-${String(++jobSeq).padStart(12, '0')}`,
          workspaceId,
          status: 'queued',
          deliveryStatus: 'pending',
          input: parsed,
          routeId: selected.id,
          deploymentId: selected.deploymentId,
          upstreamId: null,
          outputs: [],
          error: null,
          createdAt: '2026-12-14T12:00:00.000Z',
          updatedAt: '2026-12-14T12:00:00.000Z',
          reservedMicros: plan.reservationMicros ?? 0,
          settledMicros: null,
          attemptCount: 0,
          executionTiming: null,
        };
      },
    };

    const app = await buildApp({ engine, env: { NODE_ENV: 'test' } });
    apps.push(app);
    await app.listen({ host: '127.0.0.1', port: 0 });

    const mcpClient = new Client({ name: 'seedance-pika-runway-test', version: '1' });
    clients.push(mcpClient);
    await mcpClient.connect(
      new StreamableHTTPClientTransport(new URL('/mcp', app.listeningOrigin), {
        requestInit: { headers: { Authorization: 'Bearer seedance-test-token' } },
      }),
    );

    // 1. REST model detail + MCP get_model expose both Pika and Runway across all 5 operations
    for (const modelId of ['bytedance/seedance-2.5', 'bytedance/seedance-2.5-flash'] as const) {
      const restModel = await app.inject({
        method: 'GET',
        url: `/v1/models/${modelId}`,
      });
      expect(restModel.statusCode).toBe(200);
      const restRoutes = (
        restModel.json() as { routes: Array<{ id: string; operations: string[] }> }
      ).routes;
      const expectedIds =
        modelId === 'bytedance/seedance-2.5' ? [PIKA_25, RUNWAY_25] : [PIKA_FLASH, RUNWAY_FLASH];
      for (const id of expectedIds) {
        const route = restRoutes.find((r) => r.id === id);
        expect(route, `REST missing ${id}`).toBeDefined();
        expect(route!.operations).toEqual(ALL_OPS);
      }

      const mcpModel = await mcpClient.callTool({
        name: 'get_model',
        arguments: { id: modelId },
      });
      expect(mcpModel.isError).not.toBe(true);
      const mcpRoutes = (
        mcpModel.structuredContent as { routes: Array<{ id: string; operations: string[] }> }
      ).routes;
      for (const id of expectedIds) {
        const route = mcpRoutes.find((r) => r.id === id);
        expect(route, `MCP missing ${id}`).toBeDefined();
        expect(route!.operations).toEqual(ALL_OPS);
      }
    }

    // 2. MCP find_models finds Seedance 2.5 & 2.5 Flash for video-edit & video-extend
    for (const operation of ['video-edit', 'video-extend'] as const) {
      const found = await mcpClient.callTool({
        name: 'find_models',
        arguments: { operation, provider: 'bytedance' },
      });
      expect(found.isError).not.toBe(true);
      const ids = (found.structuredContent as { models: Array<{ id: string }> }).models.map(
        (m) => m.id,
      );
      expect(ids).toContain('bytedance/seedance-2.5');
      expect(ids).toContain('bytedance/seedance-2.5-flash');
    }

    // 3. Matrix of REST + MCP estimate_cost & generate across all 4 routes and all 5 operations (managed & BYOK)
    const cases: Array<{ label: string; payload: GenerateInput }> = [
      {
        label: 'pika-2.5-t2v-managed',
        payload: {
          modelId: 'bytedance/seedance-2.5',
          routeId: PIKA_25,
          operation: 'text-to-video',
          billing: 'managed',
          input: {
            prompt: 'Alpine train crossing a stone viaduct',
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
          },
        },
      },
      {
        label: 'pika-2.5-i2v-managed',
        payload: {
          modelId: 'bytedance/seedance-2.5',
          routeId: PIKA_25,
          operation: 'image-to-video',
          billing: 'managed',
          input: {
            prompt: 'Slow push-in toward the window',
            firstFrame: IMAGE_ASSET,
            lastFrame: IMAGE_ASSET_2,
            resolution: '720p',
            duration: 5,
            aspectRatio: 'source',
          },
        },
      },
      {
        label: 'pika-2.5-r2v-managed',
        payload: {
          modelId: 'bytedance/seedance-2.5',
          routeId: PIKA_25,
          operation: 'reference-to-video',
          billing: 'managed',
          input: {
            prompt: 'Character walks through neon rain',
            references: [
              { type: 'image', asset: IMAGE_ASSET },
              { type: 'video', asset: VIDEO_ASSET },
              { type: 'audio', asset: AUDIO_ASSET },
            ],
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
          },
        },
      },
      {
        label: 'pika-2.5-edit-managed',
        payload: {
          modelId: 'bytedance/seedance-2.5',
          routeId: PIKA_25,
          operation: 'video-edit',
          billing: 'managed',
          input: {
            prompt: 'Replace overcast sky with golden hour sunlight',
            sourceVideo: VIDEO_ASSET,
            resolution: '720p',
            aspectRatio: 'source',
          },
        },
      },
      {
        label: 'pika-flash-extend-managed',
        payload: {
          modelId: 'bytedance/seedance-2.5-flash',
          routeId: PIKA_FLASH,
          operation: 'video-extend',
          billing: 'managed',
          input: {
            prompt: 'Continue gliding down the coastline',
            sourceVideo: VIDEO_ASSET,
            resolution: '720p',
            duration: 6,
            aspectRatio: 'auto',
          },
        },
      },
      {
        label: 'runway-2.5-t2v-managed',
        payload: {
          modelId: 'bytedance/seedance-2.5',
          routeId: RUNWAY_25,
          operation: 'text-to-video',
          billing: 'managed',
          input: {
            prompt: 'Lanterns rising into clear night sky',
            resolution: '1080p',
            duration: 5,
            aspectRatio: '16:9',
          },
        },
      },
      {
        label: 'runway-2.5-i2v-managed',
        payload: {
          modelId: 'bytedance/seedance-2.5',
          routeId: RUNWAY_25,
          operation: 'image-to-video',
          billing: 'managed',
          input: {
            prompt: 'Gentle breeze through silk curtains',
            firstFrame: IMAGE_ASSET,
            resolution: '720p',
            duration: 5,
            aspectRatio: '9:16',
          },
        },
      },
      {
        label: 'runway-2.5-i2v-draft-finalize-managed',
        payload: {
          modelId: 'bytedance/seedance-2.5',
          routeId: RUNWAY_25,
          operation: 'image-to-video',
          billing: 'managed',
          input: {
            draftJobId: DRAFT_JOB_ID,
            resolution: '1080p',
          },
        },
      },
      {
        label: 'runway-2.5-r2v-managed',
        payload: {
          modelId: 'bytedance/seedance-2.5',
          routeId: RUNWAY_25,
          operation: 'reference-to-video',
          billing: 'managed',
          input: {
            prompt: 'Keep product label sharp in motion',
            references: [{ type: 'image', asset: IMAGE_ASSET }],
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
          },
        },
      },
      {
        label: 'runway-2.5-edit-managed',
        payload: {
          modelId: 'bytedance/seedance-2.5',
          routeId: RUNWAY_25,
          operation: 'video-edit',
          billing: 'managed',
          input: {
            prompt: 'Add gentle falling snow',
            sourceVideo: VIDEO_ASSET,
            aspectRatio: 'source',
          },
        },
      },
      {
        label: 'runway-flash-extend-byok',
        payload: {
          modelId: 'bytedance/seedance-2.5-flash',
          routeId: RUNWAY_FLASH,
          operation: 'video-extend',
          billing: 'byok',
          input: {
            prompt: 'Continue pan toward mountain peak',
            sourceVideo: VIDEO_ASSET,
            duration: 5,
            aspectRatio: 'source',
          },
        },
      },
    ];

    for (const [idx, item] of cases.entries()) {
      const restEst = await app.inject({
        method: 'POST',
        url: '/v1/pricing/estimate',
        headers: { Authorization: 'Bearer seedance-test-token' },
        payload: item.payload,
      });
      expect(restEst.statusCode, `REST estimate ${item.label}: ${restEst.body}`).toBe(200);
      const restEstBody = restEst.json() as PricingEstimateResponse;
      expect(restEstBody.selectedRouteId).toBe(item.payload.routeId);
      expect(restEstBody.lowestEstimatedCostMicros).toBeGreaterThan(0);

      const mcpEst = await mcpClient.callTool({
        name: 'estimate_cost',
        arguments: item.payload as unknown as Record<string, unknown>,
      });
      expect(mcpEst.isError, `MCP estimate ${item.label}: ${JSON.stringify(mcpEst)}`).not.toBe(
        true,
      );
      const mcpEstBody = mcpEst.structuredContent as PricingEstimateResponse;
      expect(mcpEstBody.selectedRouteId).toBe(restEstBody.selectedRouteId);
      expect(mcpEstBody.lowestEstimatedCostMicros).toBe(restEstBody.lowestEstimatedCostMicros);

      const restGen = await app.inject({
        method: 'POST',
        url: '/v1/generations',
        headers: {
          Authorization: 'Bearer seedance-test-token',
          'Idempotency-Key': `rest-s25-${idx}-${item.label}`,
        },
        payload: item.payload,
      });
      expect(restGen.statusCode, `REST generate ${item.label}: ${restGen.body}`).toBe(202);
      expect((restGen.json() as Job).routeId).toBe(item.payload.routeId);

      const mcpGen = await mcpClient.callTool({
        name: 'generate',
        arguments: {
          ...(item.payload as unknown as Record<string, unknown>),
          idempotencyKey: `mcp-s25-${idx}-${item.label}`,
        },
      });
      expect(mcpGen.isError, `MCP generate ${item.label}: ${JSON.stringify(mcpGen)}`).not.toBe(
        true,
      );
      expect((mcpGen.structuredContent as Job).routeId).toBe(item.payload.routeId);
    }

    expect(submittedRequests).toHaveLength(cases.length * 2);

    // 4. Route-specific validation parity across REST and MCP estimate_cost
    const invalidCases: GenerateInput[] = [
      {
        modelId: 'bytedance/seedance-2.5',
        routeId: PIKA_25,
        operation: 'text-to-video',
        billing: 'managed',
        input: { prompt: 'Bad codec on Pika', resolution: '720p', duration: 5, codec: 'H265' },
      },
      {
        modelId: 'bytedance/seedance-2.5',
        routeId: RUNWAY_25,
        operation: 'text-to-video',
        billing: 'managed',
        input: {
          prompt: 'Bad watermark on Runway',
          resolution: '720p',
          duration: 5,
          watermark: true,
        },
      },
      {
        modelId: 'bytedance/seedance-2.5',
        routeId: PIKA_25,
        operation: 'text-to-video',
        billing: 'managed',
        input: {
          prompt: 'Seed out of int32 range on Pika',
          resolution: '720p',
          duration: 5,
          seed: 3_000_000_000,
        },
      },
      {
        modelId: 'bytedance/seedance-2.5',
        routeId: RUNWAY_25,
        operation: 'text-to-video',
        billing: 'managed',
        input: {
          prompt: 'a'.repeat(16_000),
          resolution: '720p',
          duration: 5,
        },
      },
      {
        modelId: 'bytedance/seedance-2.5',
        routeId: RUNWAY_25,
        operation: 'image-to-video',
        billing: 'managed',
        input: {
          prompt: 'Portrait source framing rejected on Runway',
          firstFrame: IMAGE_ASSET,
          resolution: '720p',
          duration: 5,
          aspectRatio: 'source',
        },
      },
      {
        modelId: 'bytedance/seedance-2.5-flash',
        routeId: RUNWAY_FLASH,
        operation: 'image-to-video',
        billing: 'managed',
        input: {
          prompt: 'Omitted aspectRatio defaults to source and is rejected on Runway',
          firstFrame: IMAGE_ASSET,
          resolution: '720p',
          duration: 5,
        },
      },
      {
        modelId: 'bytedance/seedance-2.5',
        routeId: RUNWAY_25,
        operation: 'text-to-video',
        billing: 'managed',
        input: {
          prompt: 'Auto aspectRatio rejected on Runway',
          resolution: '720p',
          duration: 5,
          aspectRatio: 'auto',
        },
      },
      {
        modelId: 'bytedance/seedance-2.5',
        routeId: RUNWAY_25,
        operation: 'video-edit',
        billing: 'managed',
        input: {
          prompt: 'Explicit resolution rejected on non-draft Runway video-edit',
          sourceVideo: VIDEO_ASSET,
          resolution: '480p',
        },
      },
      {
        modelId: 'bytedance/seedance-2.5',
        routeId: PIKA_25,
        operation: 'video-extend',
        billing: 'managed',
        input: {
          prompt: 'Auto duration rejected on Pika video-extend',
          sourceVideo: VIDEO_ASSET,
          duration: 'auto',
        },
      },
    ];
    for (const invalid of invalidCases) {
      const restEst = await app.inject({
        method: 'POST',
        url: '/v1/pricing/estimate',
        headers: { Authorization: 'Bearer seedance-test-token' },
        payload: invalid,
      });
      expect(restEst.statusCode).toBe(200);
      expect((restEst.json() as PricingEstimateResponse).selectedRouteId).toBeNull();

      const mcpEst = await mcpClient.callTool({
        name: 'estimate_cost',
        arguments: invalid as unknown as Record<string, unknown>,
      });
      expect(mcpEst.isError).not.toBe(true);
      expect((mcpEst.structuredContent as PricingEstimateResponse).selectedRouteId).toBeNull();
    }
  });
});

describe('Seedance 2.5 review regressions (Pika auto ratio, draft prompt/audio, Runway draft & 720p settlement)', () => {
  it('keeps Pika image-to-video aspectRatio="auto" reachable while BytePlus, fal, Replicate, and Runway reject it', () => {
    for (const [modelId, pikaRouteId, runwayRouteId] of [
      ['bytedance/seedance-2.5', PIKA_25, RUNWAY_25],
      ['bytedance/seedance-2.5-flash', PIKA_FLASH, RUNWAY_FLASH],
    ] as const) {
      const parsed = parseGenerationRequest({
        modelId,
        operation: 'image-to-video',
        billing: 'managed',
        input: {
          prompt: 'Slow cinematic zoom onto the lantern',
          firstFrame: IMAGE_ASSET,
          resolution: '720p',
          duration: 5,
          aspectRatio: 'auto',
        },
      });
      const pikaRoute = catalog.routes.find((r) => r.id === pikaRouteId)!;
      const runwayRoute = catalog.routes.find((r) => r.id === runwayRouteId)!;
      expect(validateRouteInput(parsed, pikaRoute)).toEqual([]);
      expect(
        validateRouteInput(parsed, runwayRoute).some((i) => i.code === 'unsupported_aspect_ratio'),
      ).toBe(true);
      for (const adapter of ['byteplus', 'fal', 'replicate'] as const) {
        const otherRoute = catalog.routes.find(
          (r) =>
            r.modelId === modelId &&
            r.adapter === adapter &&
            r.operations.includes('image-to-video'),
        );
        if (otherRoute) {
          expect(
            validateRouteInput(parsed, otherRoute).some(
              (i) => i.code === 'unsupported_aspect_ratio',
            ),
          ).toBe(true);
        }
      }
    }
  });

  it('allows draftJobId finalization without replacement prompt on video-edit/video-extend in runtime and JSON Schema', () => {
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    for (const op of ['text-to-video', 'video-edit', 'video-extend'] as const) {
      const schema = getGenerationSchema('bytedance/seedance-2.5', op)!;
      const validate = ajv.compile(schema);
      expect(validate({ draftJobId: DRAFT_JOB_ID, resolution: '1080p' })).toBe(true);
      expect(
        parseGenerationRequest({
          modelId: 'bytedance/seedance-2.5',
          operation: op,
          billing: 'managed',
          input: { draftJobId: DRAFT_JOB_ID, resolution: '1080p' },
        }).input.draftJobId,
      ).toBe(DRAFT_JOB_ID);
      // Without draftJobId, nonempty prompt remains required
      if (op === 'text-to-video') {
        expect(validate({ resolution: '720p', duration: 5 })).toBe(false);
      } else {
        expect(validate({ sourceVideo: VIDEO_ASSET })).toBe(false);
        expect(
          (schema['x-opengen'] as { notices: string[] }).notices.some((n) =>
            n.includes('input.sourceVideo or an owned input.draftJobId'),
          ),
        ).toBe(true);
      }
    }
    const flashEditSchema = getGenerationSchema('bytedance/seedance-2.5-flash', 'video-edit')!;
    expect(
      (flashEditSchema['x-opengen'] as { notices: string[] }).notices.some((n) =>
        n.includes(
          'Seedance 2.5 Flash video editing and extension require an explicit input.sourceVideo',
        ),
      ),
    ).toBe(true);
  });

  it('defaults generate_audio/audio to false on qualified draft requests when audio is omitted, and rejects Pika video-extend duration="auto"', async () => {
    const pikaCalls: Array<Record<string, unknown>> = [];
    const pika = createPikaAdapter({
      env: { PIKA_API_KEY: 'pika-synthetic' },
      fetch: async (_url, init) => {
        pikaCalls.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return jsonResponse({ id: 'pk-draft-1', status: 'queued' });
      },
    });
    await pika.submit(
      adapterContext(PIKA_25, 'text-to-video', {
        resolution: '480p',
        duration: 5,
        draft: true,
      }),
    );
    expect(pikaCalls[0]!.generate_audio).toBe(false);
    expect(
      pika.preflight?.(
        adapterContext(PIKA_25, 'video-extend', {
          sourceVideo: { url: 'https://assets.example/src.mp4' },
          duration: 'auto',
        }),
      ),
    ).toMatch(/integer duration from 4 through 30/i);

    const runwayCalls: Array<Record<string, unknown>> = [];
    const runway = createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'runway-synthetic' },
      fetch: async (_url, init) => {
        runwayCalls.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return jsonResponse({ id: 'rw-draft-1' });
      },
    });
    await runway.submit(
      adapterContext(RUNWAY_25, 'text-to-video', {
        resolution: '480p',
        duration: 5,
        draft: true,
      }),
    );
    expect(runwayCalls[0]!.audio).toBe(false);
  });

  it('probes MP4 and WebM container video dimensions safely for source-derived resolution tiers', () => {
    const box = (type: string, body: Buffer) => {
      const out = Buffer.alloc(8 + body.length);
      out.writeUInt32BE(out.length, 0);
      out.write(type, 4, 4, 'ascii');
      body.copy(out, 8);
      return out;
    };
    const tkhdBody = Buffer.alloc(84);
    tkhdBody.writeUInt32BE(1280 << 16, 76);
    tkhdBody.writeUInt32BE(720 << 16, 80);
    const hdlrBody = Buffer.alloc(16);
    hdlrBody.write('vide', 8, 4, 'ascii');
    const mp4 = Buffer.concat([
      box('ftyp', Buffer.from('isom\x00\x00\x02\x00isom')),
      box(
        'moov',
        box('trak', Buffer.concat([box('tkhd', tkhdBody), box('mdia', box('hdlr', hdlrBody))])),
      ),
      box('mdat', Buffer.from([1, 2, 3, 4])),
    ]);
    expect(inspectInputVideoDimensions(mp4, 'video/mp4')).toEqual({ width: 1280, height: 720 });
    expect(inspectInputVideoDimensions(Buffer.from('not-mp4'), 'video/mp4')).toBeNull();

    // stsd sample descriptions keep width×height pairs together (identical pairs resolve; differing pairs return null)
    const visualEntry = (w: number, h: number) => {
      const e = Buffer.alloc(36);
      e.writeUInt32BE(36, 0);
      e.write('avc1', 4, 4, 'ascii');
      e.writeUInt16BE(w, 32);
      e.writeUInt16BE(h, 34);
      return e;
    };
    const buildStsdMp4 = (entries: Buffer[]) => {
      const stsdBody = Buffer.concat([
        Buffer.from([0, 0, 0, 0, 0, 0, 0, entries.length]),
        ...entries,
      ]);
      return Buffer.concat([
        box('ftyp', Buffer.from('isom\x00\x00\x02\x00isom')),
        box(
          'moov',
          box(
            'trak',
            box(
              'mdia',
              Buffer.concat([
                box('hdlr', hdlrBody),
                box('minf', box('stbl', box('stsd', stsdBody))),
              ]),
            ),
          ),
        ),
        box('mdat', Buffer.from([1, 2, 3, 4])),
      ]);
    };
    expect(
      inspectInputVideoDimensions(
        buildStsdMp4([visualEntry(1280, 720), visualEntry(1280, 720)]),
        'video/mp4',
      ),
    ).toEqual({ width: 1280, height: 720 });
    expect(
      inspectInputVideoDimensions(
        buildStsdMp4([visualEntry(1280, 720), visualEntry(720, 1280)]),
        'video/mp4',
      ),
    ).toBeNull();

    // Delivered video outputs between 100 MiB and 250 MiB (outputLimitBytes) probe cleanly when
    // maxBytes: outputLimitBytes is passed, while default input probes remain bounded at 100 MiB.
    const mvhd6s = Buffer.alloc(100);
    mvhd6s.writeUInt32BE(2400, 12);
    mvhd6s.writeUInt32BE(6 * 2400, 16);
    const mdhd6s = Buffer.alloc(24);
    mdhd6s.writeUInt32BE(2400, 12);
    mdhd6s.writeUInt32BE(6 * 2400, 16);
    const stts6s = Buffer.alloc(16);
    stts6s.writeUInt32BE(1, 4);
    stts6s.writeUInt32BE(6 * 24, 8);
    stts6s.writeUInt32BE(100, 12);
    const headerBoxes = Buffer.concat([
      box('ftyp', Buffer.from('isom\x00\x00\x02\x00isom')),
      box(
        'moov',
        Buffer.concat([
          box('mvhd', mvhd6s),
          box(
            'trak',
            Buffer.concat([
              box('tkhd', tkhdBody),
              box(
                'mdia',
                Buffer.concat([
                  box('mdhd', mdhd6s),
                  box('hdlr', hdlrBody),
                  box('minf', box('stbl', box('stts', stts6s))),
                ]),
              ),
            ]),
          ),
        ]),
      ),
    ]);
    const bigMdatSize = 101 * 1024 * 1024;
    const bigMp4 = Buffer.alloc(headerBoxes.length + bigMdatSize);
    headerBoxes.copy(bigMp4, 0);
    bigMp4.writeUInt32BE(bigMdatSize, headerBoxes.length);
    bigMp4.write('mdat', headerBoxes.length + 4, 4, 'ascii');
    expect(inspectInputVideoDurationSeconds(bigMp4, 'video/mp4')).toBeNull();
    expect(inspectInputVideoDimensions(bigMp4, 'video/mp4')).toBeNull();
    expect(
      inspectInputVideoDurationSeconds(bigMp4, 'video/mp4', { maxBytes: outputLimitBytes }),
    ).toBe(6);
    expect(
      inspectInputVideoDimensions(bigMp4, 'video/mp4', { maxBytes: outputLimitBytes }),
    ).toEqual({ width: 1280, height: 720 });
  });

  it('settles owned Runway Seedance 2.5 5s text-only draft finalization at $3.40 (not $30.60 ceiling) and 720p video-edit at 720p tariff', async () => {
    const box = (type: string, body: Buffer) => {
      const out = Buffer.alloc(8 + body.length);
      out.writeUInt32BE(out.length, 0);
      out.write(type, 4, 4, 'ascii');
      body.copy(out, 8);
      return out;
    };
    const buildMp4 = (width: number, height: number, durationSeconds: number) => {
      const mvhd = Buffer.alloc(100);
      mvhd.writeUInt32BE(2400, 12); // timescale (exact 24fps)
      mvhd.writeUInt32BE(durationSeconds * 2400, 16); // duration
      const tkhd = Buffer.alloc(84);
      tkhd.writeUInt32BE(width << 16, 76);
      tkhd.writeUInt32BE(height << 16, 80);
      const mdhd = Buffer.alloc(24);
      mdhd.writeUInt32BE(2400, 12);
      mdhd.writeUInt32BE(durationSeconds * 2400, 16);
      const hdlr = Buffer.alloc(16);
      hdlr.write('vide', 8, 4, 'ascii');
      const stts = Buffer.alloc(16);
      stts.writeUInt32BE(1, 4);
      stts.writeUInt32BE(durationSeconds * 24, 8);
      stts.writeUInt32BE(100, 12);
      return Buffer.concat([
        box('ftyp', Buffer.from('isom\x00\x00\x02\x00isom')),
        box(
          'moov',
          Buffer.concat([
            box('mvhd', mvhd),
            box(
              'trak',
              Buffer.concat([
                box('tkhd', tkhd),
                box(
                  'mdia',
                  Buffer.concat([
                    box('mdhd', mdhd),
                    box('hdlr', hdlr),
                    box('minf', box('stbl', box('stts', stts))),
                  ]),
                ),
              ]),
            ),
          ]),
        ),
        box('mdat', Buffer.from([1, 2, 3, 4])),
      ]);
    };
    const mp4_720p_5s = buildMp4(1280, 720, 5);
    const mp4_1080p_6s = buildMp4(1920, 1080, 6);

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
    let seq = 0;
    const runwayAdapter = createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'runway-synthetic' },
      fetch: async (url, init) => {
        const u = String(url);
        if (init?.method === 'POST') {
          seq += 1;
          const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
          const id = body.draft
            ? `rw-draft-${seq}`
            : body.draftTaskId
              ? `rw-final-${seq}`
              : body.model === 'seedance2_5_flash'
                ? `rw-flash-${seq}`
                : body.duration === 'auto' && !body.promptVideo
                  ? `rw-auto-${seq}`
                  : `rw-edit-${seq}`;
          return jsonResponse({ id });
        }
        const taskId = u.split('/').pop()!;
        return jsonResponse({
          id: taskId,
          status: 'SUCCEEDED',
          output: [`https://cdn.example/${taskId}.mp4`],
        });
      },
    });
    const engine = new Engine({
      pool,
      storage,
      adapters: [runwayAdapter],
      catalog,
      pollIntervalMs: 0,
      delivery: {
        maxAttempts: 1,
        download: async (source) =>
          source.url.includes('rw-final') || source.url.includes('rw-auto')
            ? mp4_1080p_6s
            : mp4_720p_5s,
      },
    });
    await engine.initialize();
    const wsId = 'ws_runway_settlement';
    await engine.ensureWorkspace(wsId, 100_000_000);

    const driveJob = async (jobId: string) => {
      for (let i = 0; i < 20; i += 1) {
        const current = await engine.getJob(wsId, jobId);
        if (
          current?.status === 'succeeded' &&
          current.deliveryStatus === 'available' &&
          current.settledMicros !== null
        ) {
          return current;
        }
        await engine.workOnce();
      }
      return (await engine.getJob(wsId, jobId))!;
    };

    // 1. Create and complete a 5s text-only Runway draft job
    const draftJob = await engine.submit({
      workspaceId: wsId,
      idempotencyKey: 'draft-1',
      input: {
        modelId: 'bytedance/seedance-2.5',
        routeId: RUNWAY_25,
        operation: 'text-to-video',
        billing: 'managed',
        input: {
          prompt: 'Golden lantern over canal',
          resolution: '480p',
          duration: 5,
          aspectRatio: '16:9',
          draft: true,
          audio: false,
        },
      },
    });
    const completedDraft = await driveJob(draftJob.id);
    expect(completedDraft.status).toBe('succeeded');
    expect(completedDraft.settledMicros).toBe(1_000_000);

    // 2. Authenticated estimate resolves owned 5s text-only draft -> $3.40 (not $30.60)
    const estimate = await engine.estimateGeneration(
      {
        modelId: 'bytedance/seedance-2.5',
        routeId: RUNWAY_25,
        operation: 'text-to-video',
        billing: 'managed',
        input: { draftJobId: draftJob.id, resolution: '1080p' },
      },
      { workspaceId: wsId, keyId: 'k1', scopes: ['generate', 'read'] },
    );
    expect(estimate.lowestEstimatedCostMicros).toBe(3_400_000);

    // 3. Finalize the 5s text-only draft -> settles at exact $3.40 (3,400,000 micros), NEVER $30.60
    const finalJob = await engine.submit({
      workspaceId: wsId,
      idempotencyKey: 'final-1',
      input: {
        modelId: 'bytedance/seedance-2.5',
        routeId: RUNWAY_25,
        operation: 'text-to-video',
        billing: 'managed',
        input: { draftJobId: draftJob.id, resolution: '1080p' },
      },
    });
    const completedFinal = await driveJob(finalJob.id);
    expect(completedFinal.status).toBe('succeeded');
    expect(completedFinal.deliveryStatus).toBe('available');
    expect(completedFinal.settledMicros).toBe(3_400_000);

    // 4. Create an 'auto'-duration text-only draft:
    //    - Original draft reserves 30s 480p ceiling ($6.00) and settles at actual delivered 5s ($1.00)
    //    - Its finalization reserves 30s 1080p ceiling ($20.40) and settles at delivered 6s ($4.08)
    const autoDraftJob = await engine.submit({
      workspaceId: wsId,
      idempotencyKey: 'draft-2',
      input: {
        modelId: 'bytedance/seedance-2.5',
        routeId: RUNWAY_25,
        operation: 'text-to-video',
        billing: 'managed',
        input: {
          prompt: 'Auto-duration draft preview',
          resolution: '480p',
          duration: 'auto',
          aspectRatio: '16:9',
          draft: true,
          audio: false,
        },
      },
    });
    expect(autoDraftJob.reservedMicros).toBe(6_000_000);
    const completedAutoDraft = await driveJob(autoDraftJob.id);
    expect(completedAutoDraft.settledMicros).toBe(1_000_000);

    const autoFinalJob = await engine.submit({
      workspaceId: wsId,
      idempotencyKey: 'final-2',
      input: {
        modelId: 'bytedance/seedance-2.5',
        routeId: RUNWAY_25,
        operation: 'text-to-video',
        billing: 'managed',
        input: { draftJobId: autoDraftJob.id, resolution: '1080p' },
      },
    });
    expect(autoFinalJob.reservedMicros).toBe(20_400_000);
    const completedAutoFinal = await driveJob(autoFinalJob.id);
    expect(completedAutoFinal.settledMicros).toBe(4_080_000);

    // 5. Standard 720p text-to-video with duration='auto' holds $9.00 (30s ceiling) and settles at delivered 6s ($1.80)
    const autoT2vJob = await engine.submit({
      workspaceId: wsId,
      idempotencyKey: 'auto-1',
      input: {
        modelId: 'bytedance/seedance-2.5',
        routeId: RUNWAY_25,
        operation: 'text-to-video',
        billing: 'managed',
        input: {
          prompt: 'Auto-duration standard 720p clip',
          resolution: '720p',
          duration: 'auto',
          aspectRatio: '16:9',
        },
      },
    });
    expect(autoT2vJob.reservedMicros).toBe(9_000_000);
    const completedAutoT2v = await driveJob(autoT2vJob.id);
    expect(completedAutoT2v.settledMicros).toBe(1_800_000);

    // 6. Flash 720p text-to-video with duration='auto' holds $6.00 (30s ceiling) and settles at delivered 5s ($1.00)
    const autoFlashJob = await engine.submit({
      workspaceId: wsId,
      idempotencyKey: 'auto-2',
      input: {
        modelId: 'bytedance/seedance-2.5-flash',
        routeId: RUNWAY_FLASH,
        operation: 'text-to-video',
        billing: 'managed',
        input: {
          prompt: 'Auto-duration Flash 720p clip',
          resolution: '720p',
          duration: 'auto',
          aspectRatio: '16:9',
        },
      },
    });
    expect(autoFlashJob.reservedMicros).toBe(6_000_000);
    const completedAutoFlash = await driveJob(autoFlashJob.id);
    expect(completedAutoFlash.settledMicros).toBe(1_000_000);

    // 7. Runway Seedance 2.5 video-edit on a 5s 720p owned MP4:
    //    - Reserves $2.70 with +1s conservative headroom (6s out + 6s in @ 720p)
    //    - Settles at exact $2.25 published 720p tariff (5s out * $0.30 + 5s in * $0.15, NO +1s headroom)
    const uploaded = await engine.ownedAssets!.uploadDirect(wsId, mp4_720p_5s, {
      mediaType: 'video/mp4',
    });
    const editJob = await engine.submit({
      workspaceId: wsId,
      idempotencyKey: 'edit-1',
      input: {
        modelId: 'bytedance/seedance-2.5',
        routeId: RUNWAY_25,
        operation: 'video-edit',
        billing: 'managed',
        input: {
          prompt: 'Warm golden hour lighting',
          sourceVideo: { assetKey: uploaded.assetKey },
        },
      },
    });
    expect(editJob.reservedMicros).toBe(2_700_000);
    const completedEdit = await driveJob(editJob.id);
    expect(completedEdit.settledMicros).toBe(2_250_000);

    // 8. Fragmented MP4 (moov/mvex -> duration unprobeable) on managed Runway Seedance 2.5:
    //    - Rejected BEFORE reserving funds or dispatching so customer holds are never stranded.
    const fragmentedMp4 = Buffer.concat([
      box('ftyp', Buffer.from('isom\x00\x00\x02\x00isom')),
      box(
        'moov',
        Buffer.concat([
          box(
            'trak',
            Buffer.concat([
              box(
                'tkhd',
                (() => {
                  const b = Buffer.alloc(84);
                  b.writeUInt32BE(1280 << 16, 76);
                  b.writeUInt32BE(720 << 16, 80);
                  return b;
                })(),
              ),
              box(
                'mdia',
                box(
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
          box('mvex', Buffer.alloc(8)),
        ]),
      ),
      box('mdat', Buffer.from([1, 2, 3, 4])),
    ]);
    const uploadedFrag = await engine.ownedAssets!.uploadDirect(wsId, fragmentedMp4, {
      mediaType: 'video/mp4',
    });
    const balanceBeforeFrag = await engine.getBalance(wsId);
    await expect(
      engine.submit({
        workspaceId: wsId,
        idempotencyKey: 'frag-pinned',
        input: {
          modelId: 'bytedance/seedance-2.5',
          routeId: RUNWAY_25,
          operation: 'video-edit',
          billing: 'managed',
          input: {
            prompt: 'Warm golden hour lighting',
            sourceVideo: { assetKey: uploadedFrag.assetKey },
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'unmeasurable_input_video', statusCode: 422 });
    // Unpinned smart routing with only Runway configured also fails cleanly before reserving
    await expect(
      engine.submit({
        workspaceId: wsId,
        idempotencyKey: 'frag-only-runway',
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'video-edit',
          billing: 'managed',
          input: {
            prompt: 'Warm golden hour lighting',
            sourceVideo: { assetKey: uploadedFrag.assetKey },
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'unmeasurable_input_video', statusCode: 422 });
    const balanceAfterFrag = await engine.getBalance(wsId);
    expect(balanceAfterFrag.availableMicros).toBe(balanceBeforeFrag.availableMicros);
    expect(balanceAfterFrag.reservedMicros).toBe(balanceBeforeFrag.reservedMicros);

    // 9. Smart routing with BOTH Runway and Pika configured automatically avoids Runway for a
    //    fragmented MP4 and admits the job on Pika instead of stranding a Runway hold.
    const pikaAdapter = createPikaAdapter({
      env: { PIKA_API_KEY: 'pika-synthetic' },
      fetch: async () => jsonResponse({ id: 'pk-frag-1', status: 'queued' }),
    });
    const multiEngine = new Engine({
      pool,
      storage,
      adapters: [runwayAdapter, pikaAdapter],
      catalog,
      pollIntervalMs: 0,
    });
    const smartFragJob = await multiEngine.submit({
      workspaceId: wsId,
      idempotencyKey: 'frag-smart',
      input: {
        modelId: 'bytedance/seedance-2.5',
        operation: 'video-edit',
        billing: 'managed',
        input: {
          prompt: 'Warm golden hour lighting',
          sourceVideo: { assetKey: uploadedFrag.assetKey },
        },
      },
    });
    expect(smartFragJob.routeId).toBe(PIKA_25);

    // 10. Workspace estimate mirrors admission blocker when a completed Runway draft has an unmeasured input video
    const unmeasuredDraftId = '00000000-0000-4000-8000-000000000077';
    await pool.query(
      `INSERT INTO mr_jobs(id,workspace_id,idempotency_key,request_hash,input,route_snapshot,deployment_snapshot,status,delivery_status,reserved_micros,provider_draft_id)
       VALUES($1,$2,'unmeasured-draft','hash-ud',$3,$4,$5,'succeeded','available',1000000,'rw-ud-1')`,
      [
        unmeasuredDraftId,
        wsId,
        JSON.stringify({
          modelId: 'bytedance/seedance-2.5',
          routeId: RUNWAY_25,
          operation: 'video-edit',
          billing: 'managed',
          input: {
            prompt: 'Draft with unmeasured source video',
            sourceVideo: { assetKey: uploadedFrag.assetKey },
            resolution: '480p',
            draft: true,
            audio: false,
          },
        }),
        JSON.stringify(catalog.routes.find((r) => r.id === RUNWAY_25)!),
        JSON.stringify(catalog.deployments.find((d) => d.id === 'runway-undisclosed')!),
      ],
    );
    const blockedEstimate = await engine.estimateGeneration(
      {
        modelId: 'bytedance/seedance-2.5',
        routeId: RUNWAY_25,
        operation: 'video-edit',
        billing: 'managed',
        input: { draftJobId: unmeasuredDraftId, resolution: '1080p' },
      },
      { workspaceId: wsId, keyId: 'k1', scopes: ['generate', 'read'] },
    );
    expect(blockedEstimate.selectedRouteId).toBeNull();
    expect(blockedEstimate.workspaceEligibility.executableCandidateCount).toBe(0);
    expect(blockedEstimate.workspaceEligibility.blockers.join(' ')).toMatch(
      /measured duration metadata/i,
    );

    await db.close();
  });
});
