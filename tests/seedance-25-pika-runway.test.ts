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
  type GenerateInput,
  type GenerationArguments,
  type Job,
  type Operation,
  type PricingEstimateResponse,
} from '@media-router/contracts';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import {
  createPikaAdapter,
  createRunwayAdapter,
  listedPriceFallbackQuote,
  opaquePublishedTariffQuote,
  SubmissionRejected,
  type AccountStore,
  type AdapterContext,
} from '@media-router/engine';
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

    // Reference-to-video with 10s probed video ref at 720p (+1s container headroom -> 11s):
    // 5s * $0.30 + 11s * $0.15 = $3.15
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
    expect(r2vVid.estimatedCostMicros).toBe(3_150_000);
    expect(r2vVid.reservationMicros ?? r2vVid.estimatedCostMicros).toBe(3_150_000);

    // Video-edit on Seedance 2.5 (renders up to 1080p: $0.68/s output + $0.34/s input)
    // Probed 6s clip (+1s container headroom -> 7s): 7 * $0.68 + 7 * $0.34 = $7.14
    const editReq: GenerateInput = {
      modelId: 'bytedance/seedance-2.5',
      routeId: RUNWAY_25,
      operation: 'video-edit',
      billing: 'managed',
      input: {
        prompt: 'Turn sky to sunset',
        sourceVideo: VIDEO_ASSET,
        resolution: '720p',
      },
    };
    const editProbed = boundedManagedRouteQuote(runway25, editReq, {
      inputMedia: { sourceVideoDurationSeconds: 6 },
    })!;
    expect(editProbed.estimatedCostMicros).toBe(7_140_000);
    expect(editProbed.reservationMicros ?? editProbed.estimatedCostMicros).toBe(7_140_000);
    expect(
      listedPriceFallbackQuote(runway25, editReq, runwayDep, {
        inputMedia: { sourceVideoDurationSeconds: 6 },
      })?.amountMicros,
    ).toBe(7_140_000);

    // Video-extend on Seedance 2.5 Flash (max 720p: $0.20/s output + $0.10/s input)
    // 5s extension of 10s probed clip (+1s headroom -> 11s): 5 * $0.20 + 11 * $0.10 = $2.10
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
          resolution: '480p',
        },
      },
      { inputMedia: { sourceVideoDurationSeconds: 10 } },
    )!;
    expect(extendFlash.estimatedCostMicros).toBe(2_100_000);
    expect(extendFlash.reservationMicros ?? extendFlash.estimatedCostMicros).toBe(2_100_000);

    // Draft finalization on Seedance 2.5: 1080p * 30s + 30s input ceiling
    const draftFinal = boundedManagedRouteQuote(runway25, {
      modelId: 'bytedance/seedance-2.5',
      routeId: RUNWAY_25,
      operation: 'text-to-video',
      billing: 'managed',
      input: { draftJobId: DRAFT_JOB_ID, resolution: '1080p' },
    })!;
    expect(draftFinal.estimatedCostMicros).toBe(30_600_000);
    expect(draftFinal.reservationMicros ?? draftFinal.estimatedCostMicros).toBe(30_600_000);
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

    // 5. video-edit -> /v1/video_to_video with mode: 'edit', duration: 'auto', NO ratio
    await expect(
      adapter.submit(
        adapterContext(RUNWAY_25, 'video-edit', {
          resolution: '720p',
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

    // 6. video-extend (Flash) -> /v1/video_to_video with mode: 'extend', explicit duration, NO ratio
    await expect(
      adapter.submit(
        adapterContext(RUNWAY_FLASH, 'video-extend', {
          resolution: '720p',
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
          resolution: '720p',
          aspectRatio: '16:9',
          sourceVideo: { url: 'https://assets.example/src.mp4' },
        }),
      ),
    ).toMatch(/aspect ratio/i);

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
            resolution: '720p',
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
            resolution: '480p',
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
