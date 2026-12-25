import { describe, expect, it } from 'vitest';
import {
  catalog,
  getModel,
  getModelRoutes,
  getRoute,
  getSeriesDetail,
  listRoutePricing,
  planGeneration as quote,
  resolveRoute,
  searchCatalog,
  validateCatalog,
  validateCatalogPricing,
} from '@media-router/catalog';
import {
  GenerationValidationError,
  getGenerationDefinition,
  getGenerationSchema,
  parseGenerationRequest,
  validateRouteInput,
} from '@media-router/contracts/generation';
import type { GenerateInput, GenerationArguments, Operation } from '@media-router/contracts';
import {
  createAlibabaAdapter,
  SubmissionRejected,
  type AdapterContext,
} from '../packages/engine/src/adapters.js';
import { createHappyHorseAdapter } from '../packages/engine/src/happyhorse.js';
import { createAlibabaMediaAdapter } from '../packages/engine/src/providers.js';
import { createFalAdapter } from '../packages/engine/src/fal.js';
import { createPikaAdapter } from '../packages/engine/src/pika.js';

function routeAndDeployment(routeId: string) {
  const route = getRoute(routeId);
  expect(route, `missing route ${routeId}`).toBeDefined();
  const deployment = catalog.deployments.find((entry) => entry.id === route!.deploymentId);
  expect(deployment, `missing deployment ${route!.deploymentId}`).toBeDefined();
  return { route: route!, deployment: deployment! };
}

function adapterCtx(
  routeId: string,
  operation: Operation,
  input: GenerationArguments,
): AdapterContext {
  const { route, deployment } = routeAndDeployment(routeId);
  return {
    jobId: 'job-happywan-fixture',
    workspaceId: 'ws-happywan-fixture',
    route,
    deployment,
    input: parseGenerationRequest({
      modelId: route.modelId,
      routeId: route.id,
      operation,
      input,
    } satisfies GenerateInput),
  };
}

describe('Alibaba HappyWan & HappyWan Prime catalog, contracts, and adapters (synthetic fixtures, no network)', () => {
  const supportedRegions = [
    ['ap-southeast-1', 'AP_SOUTHEAST_1'],
    ['us-east-1', 'US_EAST_1'],
  ] as const;

  it('registers HappyWan and HappyWan Prime across Alibaba (2 supported regions), fal (standard only), and Pika (both), with zero unverified Replicate/Runway routes', () => {
    expect(validateCatalog()).toEqual([]);
    expect(validateCatalogPricing()).toEqual([]);

    const std = getModel('alibaba/happy-wan');
    const prime = getModel('alibaba/happy-wan-prime');
    expect(std).toMatchObject({ id: 'alibaba/happy-wan', name: 'HappyWan', creator: 'Alibaba' });
    expect(prime).toMatchObject({
      id: 'alibaba/happy-wan-prime',
      name: 'HappyWan Prime',
      creator: 'Alibaba',
    });
    expect(getModel('happywan')).toBe(std);
    expect(getModel('alibaba/happywan')).toBe(std);
    expect(getModel('happywan-prime')).toBe(prime);
    expect(getModel('alibaba/happywan-prime')).toBe(prime);
    expect(searchCatalog('happy wan').map((m) => m.id)).toEqual([
      'alibaba/happy-wan',
      'alibaba/happy-wan-prime',
    ]);

    const seriesDetail = getSeriesDetail('alibaba/happy-wan')!;
    expect(seriesDetail.series.modelIds).toEqual(['alibaba/happy-wan', 'alibaba/happy-wan-prime']);
    expect(seriesDetail.providers[0]?.id).toBe('alibaba');

    const stdRoutes = getModelRoutes('alibaba/happy-wan');
    expect(stdRoutes).toHaveLength(5);
    expect(stdRoutes.slice(0, 2).every((r) => r.adapter === 'alibaba')).toBe(true);
    expect(stdRoutes.map((r) => r.deploymentId)).toEqual([
      'alibaba-model-studio-ap-southeast-1',
      'alibaba-model-studio-us-east-1',
      'fal-undisclosed',
      'pika-undisclosed',
      'atlascloud-undisclosed',
    ]);

    const primeRoutes = getModelRoutes('alibaba/happy-wan-prime');
    expect(primeRoutes).toHaveLength(4);
    expect(primeRoutes.slice(0, 2).every((r) => r.adapter === 'alibaba')).toBe(true);
    expect(primeRoutes.map((r) => r.deploymentId)).toEqual([
      'alibaba-model-studio-ap-southeast-1',
      'alibaba-model-studio-us-east-1',
      'pika-undisclosed',
      'atlascloud-undisclosed',
    ]);
    // Confirm unsupported Alibaba regions (including Tokyo), fal Prime, and Replicate/Runway routes are absent.
    for (const unsupportedRegion of [
      'ap-northeast-1',
      'cn-beijing',
      'eu-central-1',
      'cn-hongkong',
    ]) {
      expect(
        getRoute(`alibaba-model-studio-${unsupportedRegion}/alibaba-happy-wan`),
      ).toBeUndefined();
      expect(
        getRoute(`alibaba-model-studio-${unsupportedRegion}/alibaba-happy-wan-prime`),
      ).toBeUndefined();
    }
    expect(primeRoutes.some((r) => r.deploymentId === 'fal-undisclosed')).toBe(false);
    expect(
      [...stdRoutes, ...primeRoutes].some(
        (r) =>
          r.deploymentId === 'replicate-undisclosed' || r.deploymentId === 'runway-undisclosed',
      ),
    ).toBe(false);
    const verifiedHappyWanDates = new Map([
      ['alibaba-model-studio-ap-southeast-1/alibaba-happy-wan', '2026-12-08'],
      ['alibaba-model-studio-us-east-1/alibaba-happy-wan', '2026-12-08'],
      ['fal-undisclosed/alibaba-happy-wan', '2026-12-08'],
      ['pika-undisclosed/alibaba-happy-wan', '2026-12-08'],
      ['alibaba-model-studio-ap-southeast-1/alibaba-happy-wan-prime', '2026-12-08'],
      ['alibaba-model-studio-us-east-1/alibaba-happy-wan-prime', '2026-12-08'],
      ['pika-undisclosed/alibaba-happy-wan-prime', '2026-12-09'],
    ]);
    for (const r of [...stdRoutes, ...primeRoutes]) {
      if (r.adapter === 'atlascloud') {
        expect(r.status).toBe('documented');
        expect(r.liveVerification).toBeUndefined();
        continue;
      }
      const checkedAt = verifiedHappyWanDates.get(r.id);
      expect(checkedAt, `expected live-verified HappyWan route ${r.id}`).toBeDefined();
      expect(r.status).toBe('live-verified');
      expect(r.liveVerification).toEqual({
        checkedAt,
        operation: 'text-to-video',
        resolution: '480p',
        duration: 2,
      });
    }

    // Unified aggregator routes expose all 5 operations and resolve retired split aliases cleanly.
    const falRoute = getRoute('fal-undisclosed/alibaba-happy-wan')!;
    expect(falRoute.upstreamModelId).toBe('alibaba/happy-wan');
    expect(falRoute.upstreamEndpoints).toEqual({
      'text-to-video': 'alibaba/happy-wan/text-to-video',
      'image-to-video': 'alibaba/happy-wan/image-to-video',
      'reference-to-video': 'alibaba/happy-wan/reference-to-video',
      'video-edit': 'alibaba/happy-wan/edit-video',
      'video-extend': 'alibaba/happy-wan/extend-video',
    });
    expect(resolveRoute('fal-undisclosed/alibaba/happy-wan/extend-video')?.route.id).toBe(
      'fal-undisclosed/alibaba-happy-wan',
    );

    const pikaStd = getRoute('pika-undisclosed/alibaba-happy-wan')!;
    const pikaPrime = getRoute('pika-undisclosed/alibaba-happy-wan-prime')!;
    expect(pikaStd.adapter).toBe('pika');
    expect(pikaPrime.adapter).toBe('pika');
    expect(pikaStd.upstreamEndpoints).toEqual({
      'text-to-video': 'alibaba/happywan/text-to-video',
      'image-to-video': 'alibaba/happywan/image-to-video',
      'reference-to-video': 'alibaba/happywan/reference-to-video',
      'video-edit': 'alibaba/happywan/video-to-video',
      'video-extend': 'alibaba/happywan/video-extension',
    });
    expect(pikaPrime.upstreamEndpoints?.['video-extend']).toBe(
      'alibaba/happywan-prime/video-extension',
    );
  });

  it('enforces HappyWan canonical schema: 2-45s or auto, lastOnly frame mode, up to 70 multimodal references, and video-edit/extend bounds', () => {
    const t2vDef = getGenerationDefinition('alibaba/happy-wan', 'text-to-video')!;
    expect(t2vDef.capabilities.duration).toEqual({
      minimum: 2,
      maximum: 45,
      integer: true,
      auto: true,
    });
    expect(t2vDef.commonArguments).not.toContain('seed');
    expect(t2vDef.modelSpecificArguments).toContain('watermark');

    // Last-frame-only image-to-video is explicitly qualified on HappyWan.
    const lastOnly = parseGenerationRequest({
      modelId: 'alibaba/happy-wan',
      operation: 'image-to-video',
      input: {
        prompt: 'Pull back from the doorway into the courtyard.',
        lastFrame: { url: 'https://assets.example/end.png' },
        resolution: '720p',
        duration: 45,
      },
    });
    expect(lastOnly.input.duration).toBe(45);
    expect(lastOnly.input.lastFrame).toEqual({ url: 'https://assets.example/end.png' });

    // Up to 70 references (50 images + 10 videos + 10 audio) pass canonical validation.
    const seventyRefs = [
      ...Array.from({ length: 50 }, (_, i) => ({
        type: 'image' as const,
        asset: { url: `https://assets.example/img-${i}.png` },
      })),
      ...Array.from({ length: 10 }, (_, i) => ({
        type: 'video' as const,
        asset: { url: `https://assets.example/vid-${i}.mp4` },
      })),
      ...Array.from({ length: 10 }, (_, i) => ({
        type: 'audio' as const,
        asset: { url: `https://assets.example/aud-${i}.mp3` },
      })),
    ];
    const r2vParsed = parseGenerationRequest({
      modelId: 'alibaba/happy-wan-prime',
      operation: 'reference-to-video',
      input: {
        prompt: 'Combine Image 1, Video 1, and Audio 1.',
        references: seventyRefs,
        duration: 'auto',
        resolution: '1080p',
      },
    });
    expect(r2vParsed.input.references).toHaveLength(70);

    // 51 images exceeds the per-type image ceiling.
    expect(() =>
      parseGenerationRequest({
        modelId: 'alibaba/happy-wan',
        operation: 'reference-to-video',
        input: {
          prompt: 'Too many images.',
          references: Array.from({ length: 51 }, (_, i) => ({
            type: 'image' as const,
            asset: { url: `https://assets.example/img-${i}.png` },
          })),
        },
      }),
    ).toThrow(GenerationValidationError);

    // video-edit forbids duration, requires sourceVideo (rejects previousJobId), and restricts aspectRatio to source/auto.
    const editDef = getGenerationDefinition('alibaba/happy-wan', 'video-edit')!;
    const editSchema = getGenerationSchema('alibaba/happy-wan', 'video-edit')!;
    const extendSchema = getGenerationSchema('alibaba/happy-wan', 'video-extend')!;
    expect(editDef.commonArguments).not.toContain('duration');
    expect(editDef.capabilities.aspectRatios).toEqual(['source', 'auto']);
    expect(editDef.capabilities.references.maximum.video).toBe(9);
    expect(editSchema.required).toContain('sourceVideo');
    expect(extendSchema.required).toContain('sourceVideo');
    expect(() =>
      parseGenerationRequest({
        modelId: 'alibaba/happy-wan',
        operation: 'video-edit',
        previousJobId: '00000000-0000-4000-8000-000000000001',
        input: { prompt: 'Edit previous job.', resolution: '720p' },
      }),
    ).toThrow(GenerationValidationError);
    // Non-HappyWan image models keep the 50-reference cap in both schema and parser.
    const nbSchema = getGenerationSchema('google/nano-banana-2.1', 'image-edit')!;
    expect((nbSchema.properties as { references: { maxItems: number } }).references.maxItems).toBe(
      50,
    );
    expect(() =>
      parseGenerationRequest({
        modelId: 'google/nano-banana-2.1',
        operation: 'image-edit',
        input: {
          prompt: 'Summarize documents.',
          references: Array.from({ length: 51 }, (_, i) => ({
            type: 'document' as const,
            asset: { url: `https://assets.example/doc-${i}.pdf` },
          })),
        },
      }),
    ).toThrow(GenerationValidationError);
    // Pinned fal/Pika HappyWan routes report required prompt in route validation while Alibaba allows promptless media ops.
    const falRoute = getRoute('fal-undisclosed/alibaba-happy-wan')!;
    const pikaRoute = getRoute('pika-undisclosed/alibaba-happy-wan')!;
    const sgRoute = getRoute('alibaba-model-studio-ap-southeast-1/alibaba-happy-wan')!;
    const promptlessI2v = parseGenerationRequest({
      modelId: 'alibaba/happy-wan',
      operation: 'image-to-video',
      input: {
        firstFrame: { url: 'https://assets.example/first.png' },
        resolution: '720p',
        duration: 5,
      },
    });
    expect(validateRouteInput(promptlessI2v, sgRoute)).toEqual([]);
    expect(validateRouteInput(promptlessI2v, falRoute)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'required_argument', field: 'input.prompt' }),
      ]),
    );
    expect(validateRouteInput(promptlessI2v, pikaRoute)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'required_argument', field: 'input.prompt' }),
      ]),
    );
    expect(() =>
      parseGenerationRequest({
        modelId: 'alibaba/happy-wan',
        operation: 'video-edit',
        input: {
          prompt: 'Restyle into claymation.',
          sourceVideo: { url: 'https://assets.example/clip.mp4' },
          duration: 5,
        },
      }),
    ).toThrow(GenerationValidationError);
    expect(() =>
      parseGenerationRequest({
        modelId: 'alibaba/happy-wan',
        operation: 'video-extend',
        input: {
          prompt: 'Continue forward.',
          sourceVideo: { url: 'https://assets.example/clip.mp4' },
          aspectRatio: '16:9',
          duration: 5,
        },
      }),
    ).toThrow(GenerationValidationError);
  });

  it('quotes text-to-video and image-to-video with single-source pricing and keeps video-input operations unquoted for managed credit', () => {
    const sgStdQuote = quote(
      {
        modelId: 'alibaba/happy-wan',
        routeId: 'alibaba-model-studio-ap-southeast-1/alibaba-happy-wan',
        operation: 'text-to-video',
        input: { prompt: 'Ocean waves at dawn.', resolution: '720p', duration: 10 },
      },
      { executableRouteIds: ['alibaba-model-studio-ap-southeast-1/alibaba-happy-wan'] },
    );
    expect(sgStdQuote.reservationMicros).toBe(1_000_000);

    const virginiaPrimeQuote = quote(
      {
        modelId: 'alibaba/happy-wan-prime',
        routeId: 'alibaba-model-studio-us-east-1/alibaba-happy-wan-prime',
        operation: 'image-to-video',
        input: {
          prompt: 'Gentle breeze.',
          lastFrame: { url: 'https://assets.example/end.png' },
          resolution: '480p',
          duration: 5,
        },
      },
      { executableRouteIds: ['alibaba-model-studio-us-east-1/alibaba-happy-wan-prime'] },
    );
    expect(virginiaPrimeQuote.reservationMicros).toBe(318_000);

    const falQuote = quote(
      {
        modelId: 'alibaba/happy-wan',
        routeId: 'fal-undisclosed/alibaba-happy-wan',
        operation: 'text-to-video',
        input: { prompt: 'Neon rain.', resolution: '1080p', duration: 5 },
      },
      { executableRouteIds: ['fal-undisclosed/alibaba-happy-wan'] },
    );
    expect(falQuote.reservationMicros).toBe(1_000_000);

    const pikaPrimeQuote = quote(
      {
        modelId: 'alibaba/happy-wan-prime',
        routeId: 'pika-undisclosed/alibaba-happy-wan-prime',
        operation: 'text-to-video',
        input: { prompt: 'Fast sunrise.', resolution: '720p', duration: 5 },
      },
      { executableRouteIds: ['pika-undisclosed/alibaba-happy-wan-prime'] },
    );
    expect(pikaPrimeQuote.reservationMicros).toBe(700_000);

    // Reference-to-video / video-edit / video-extend produce bounded managed quotes
    // (tightened when container-probed inputMedia duration is provided).
    const r2vManaged = quote(
      {
        modelId: 'alibaba/happy-wan',
        routeId: 'fal-undisclosed/alibaba-happy-wan',
        operation: 'video-edit',
        input: {
          prompt: 'Turn scene into watercolor.',
          sourceVideo: { url: 'https://assets.example/src.mp4' },
          resolution: '720p',
        },
      },
      { executableRouteIds: ['fal-undisclosed/alibaba-happy-wan'] },
    );
    expect(r2vManaged.selectedRouteId).toBe('fal-undisclosed/alibaba-happy-wan');
    // Unmeasured 720p video-edit bounds conservatively by 45s output + 45s input = $9.00
    expect(r2vManaged.reservationMicros).toBe(9_000_000);
    // Container-probed 5s source clip tightens reservation to (5+1)s output + (5+1)s input = $1.20
    const r2vMeasured = quote(
      {
        modelId: 'alibaba/happy-wan',
        routeId: 'fal-undisclosed/alibaba-happy-wan',
        operation: 'video-edit',
        input: {
          prompt: 'Turn scene into watercolor.',
          sourceVideo: { url: 'https://assets.example/src.mp4' },
          resolution: '720p',
        },
      },
      {
        executableRouteIds: ['fal-undisclosed/alibaba-happy-wan'],
        inputMedia: { sourceVideoDurationSeconds: 5 },
      },
    );
    expect(r2vMeasured.selectedRouteId).toBe('fal-undisclosed/alibaba-happy-wan');
    expect(r2vMeasured.reservationMicros).toBe(1_200_000);

    // Unpinned managed cost routing selects live-verified Virginia (never removed Tokyo).
    const unpinnedStd = quote(
      {
        modelId: 'alibaba/happy-wan',
        operation: 'text-to-video',
        input: { prompt: 'Harbor dusk.', resolution: '480p', duration: 2 },
      },
      {
        executableRouteIds: getModelRoutes('alibaba/happy-wan').map((r) => r.id),
      },
    );
    expect(unpinnedStd.selectedRouteId).toBe('alibaba-model-studio-us-east-1/alibaba-happy-wan');
    expect(unpinnedStd.reservationMicros).toBe(82_512);

    const unpinnedPrime = quote(
      {
        modelId: 'alibaba/happy-wan-prime',
        operation: 'text-to-video',
        input: { prompt: 'Kyoto tram.', resolution: '480p', duration: 2 },
      },
      {
        executableRouteIds: getModelRoutes('alibaba/happy-wan-prime').map((r) => r.id),
      },
    );
    expect(unpinnedPrime.selectedRouteId).toBe(
      'alibaba-model-studio-us-east-1/alibaba-happy-wan-prime',
    );
    expect(unpinnedPrime.reservationMicros).toBe(127_200);

    // Pricing API projection matches catalog single-source for all 9 routes.
    expect(listRoutePricing({ modelId: 'alibaba/happy-wan' })).toHaveLength(5);
    expect(listRoutePricing({ modelId: 'alibaba/happy-wan-prime' })).toHaveLength(4);
  });

  it('executes official Alibaba HappyWan & HappyWan Prime across the 2 supported regions and settles strictly from route.rates', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> | null }> = [];
    const env: NodeJS.ProcessEnv = Object.fromEntries(
      supportedRegions.flatMap(([region, suffix]) => [
        [`ALIBABA_${suffix}_API_KEY`, `sk-${region}`],
        [`ALIBABA_${suffix}_ENDPOINT`, `https://ws-${region}.example.com/api/v1`],
      ]),
    );
    const adapter = createAlibabaMediaAdapter({
      env,
      fetch: async (url, init) => {
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
        calls.push({ url: String(url), body });
        if (init?.method === 'POST') {
          expect(new Headers(init.headers).get('X-DashScope-Async')).toBe('enable');
          return Response.json({ output: { task_id: 'hw-task-1', task_status: 'PENDING' } });
        }
        if (String(url).includes('hw-task-prime-edit')) {
          return Response.json({
            output: {
              task_id: 'hw-task-prime-edit',
              task_status: 'SUCCEEDED',
              video_url: 'https://dashscope-result.example.com/prime-edit.mp4',
            },
            usage: {
              video_count: 1,
              duration: 19.8,
              input_video_duration: 10.0,
              output_video_duration: 9.8,
              SR: 720,
            },
          });
        }
        if (String(url).includes('hw-task-unexpected-in-dur')) {
          return Response.json({
            output: {
              task_id: 'hw-task-unexpected-in-dur',
              task_status: 'SUCCEEDED',
              video_url: 'https://dashscope-result.example.com/unexpected.mp4',
            },
            usage: {
              video_count: 1,
              duration: 10.0,
              input_video_duration: 5.0,
              output_video_duration: 5.0,
              SR: 720,
            },
          });
        }
        if (String(url).includes('hw-task-missing-url')) {
          return Response.json({
            output: { task_id: 'hw-task-missing-url', task_status: 'SUCCEEDED' },
          });
        }
        if (String(url).includes('hw-task-weird-status')) {
          return Response.json({
            output: { task_id: 'hw-task-weird-status', task_status: 'PAUSED' },
          });
        }
        return Response.json({
          output: {
            task_id: 'hw-task-1',
            task_status: 'SUCCEEDED',
            video_url: 'https://dashscope-result.example.com/out.mp4',
          },
          usage: {
            video_count: 1,
            duration: 5.0,
            input_video_duration: 0.0,
            output_video_duration: 5.0,
            SR: 720,
          },
        });
      },
    });

    // Verify all 2 supported regions are configured for both happywan and happywan-prime.
    for (const [region] of supportedRegions) {
      for (const suffix of ['alibaba-happy-wan', 'alibaba-happy-wan-prime']) {
        const { route, deployment } = routeAndDeployment(
          `alibaba-model-studio-${region}/${suffix}`,
        );
        expect(adapter.isConfigured(route, deployment)).toBe(true);
      }
    }

    // Unsupported Alibaba regions (e.g., Tokyo and Frankfurt) are rejected by preflight and isConfigured.
    const sgRoute = routeAndDeployment(
      'alibaba-model-studio-ap-southeast-1/alibaba-happy-wan',
    ).route;
    for (const unsupportedDeploymentId of [
      'alibaba-model-studio-ap-northeast-1',
      'alibaba-model-studio-eu-central-1',
    ]) {
      const unsupportedDep = catalog.deployments.find(
        (entry) => entry.id === unsupportedDeploymentId,
      )!;
      expect(adapter.isConfigured(sgRoute, unsupportedDep)).toBe(false);
      expect(
        adapter.preflight!({
          route: sgRoute,
          deployment: unsupportedDep,
          input: parseGenerationRequest({
            modelId: 'alibaba/happy-wan',
            operation: 'text-to-video',
            input: { prompt: 'Test', resolution: '720p', duration: 5 },
          }),
        }),
      ).toContain('Singapore and Virginia');
    }

    // 1. Last-frame-only image-to-video on Virginia (happywan)
    const virginiaI2v = adapterCtx(
      'alibaba-model-studio-us-east-1/alibaba-happy-wan',
      'image-to-video',
      {
        prompt: 'Rabbit appears inside pumpkin.',
        lastFrame: { url: 'https://assets.example/last.png' },
        resolution: '720p',
        duration: 5,
        audio: false,
        watermark: false,
      },
    );
    expect(await adapter.submit(virginiaI2v)).toEqual({ upstreamId: 'hw-task-1' });
    expect(calls[0]).toEqual({
      url: 'https://ws-us-east-1.example.com/api/v1/services/aigc/video-generation/video-synthesis',
      body: {
        model: 'happywan',
        input: {
          prompt: 'Rabbit appears inside pumpkin.',
          media: [{ type: 'last_frame', url: 'https://assets.example/last.png' }],
        },
        parameters: {
          reference_task_type: 'auto',
          resolution: '720P',
          ratio: 'adaptive',
          duration: 5,
          audio: false,
          watermark: false,
        },
      },
    });
    // Virginia 720p happywan output = $0.082513/s * 5s = 412_565 micro-USD (derived from route.rates;
    // supplierCostMicros stays omitted so engine preserves billedCostMicros before delivery completes)
    const virginiaPoll = await adapter.poll({ ...virginiaI2v, upstreamId: 'hw-task-1' });
    expect(virginiaPoll).toEqual({
      status: 'succeeded',
      billedCostMicros: 412_565,
      outputs: [
        {
          url: 'https://dashscope-result.example.com/out.mp4',
          mediaType: 'video/mp4',
          fidelity: 'unverified',
        },
      ],
    });
    expect(virginiaPoll.supplierCostMicros).toBeUndefined();
    // Fail-closed if an unexpected non-zero input_video_duration is reported on an image-to-video run
    const unexpectedInputPoll = await adapter.poll({
      ...virginiaI2v,
      upstreamId: 'hw-task-unexpected-in-dur',
    });
    expect(unexpectedInputPoll).toMatchObject({
      status: 'succeeded',
      billedCostMicros: null,
    });
    expect(unexpectedInputPoll.supplierCostMicros).toBeUndefined();
    // Distinguish missing/invalid output video_url on SUCCEEDED (terminal fail-closed) from unrecognized task status
    const missingUrlPoll = await adapter.poll({
      ...virginiaI2v,
      upstreamId: 'hw-task-missing-url',
    });
    expect(missingUrlPoll).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      structuredError: { code: 'provider_failed', providerCode: 'internal_error' },
      billedCostMicros: null,
    });
    expect(missingUrlPoll.verifiedZeroBill).toBeUndefined();
    await expect(
      adapter.poll({ ...virginiaI2v, upstreamId: 'hw-task-weird-status' }),
    ).rejects.toThrow(/unrecognized task status/i);

    // 2. Video edit on Singapore (happywan-prime): sourceVideo becomes first reference_video, duration=-1, ratio=adaptive
    const sgEdit = adapterCtx(
      'alibaba-model-studio-ap-southeast-1/alibaba-happy-wan-prime',
      'video-edit',
      {
        prompt: 'Convert Video 1 into clay style using Image 1.',
        sourceVideo: { url: 'https://assets.example/source.mp4' },
        references: [{ type: 'image', asset: { url: 'https://assets.example/style.png' } }],
        resolution: '720p',
      },
    );
    await adapter.submit(sgEdit);
    expect(calls[5]?.body).toEqual({
      model: 'happywan-prime',
      input: {
        prompt: 'Convert Video 1 into clay style using Image 1.',
        media: [
          { type: 'reference_video', url: 'https://assets.example/source.mp4' },
          { type: 'reference_image', url: 'https://assets.example/style.png' },
        ],
      },
      parameters: {
        reference_task_type: 'edit',
        resolution: '720P',
        ratio: 'adaptive',
        duration: -1,
        audio: true,
        watermark: false,
      },
    });
    // Video-input operations settle exact output_video_duration * outputRate + input_video_duration * inputRate:
    // SG HappyWan Prime 720p: 9.8s * $0.14 + 10.0s * $0.084 = $1.372 + $0.840 = $2.212 (2_212_000 micros)
    expect(await adapter.poll({ ...sgEdit, upstreamId: 'hw-task-prime-edit' })).toMatchObject({
      status: 'succeeded',
      billedCostMicros: 2_212_000,
    });
  });

  it('classifies documented Alibaba DashScope FAILED task codes as non-billable without leaking raw messages and supports string usage.resolution', async () => {
    const responses: Record<string, Record<string, unknown>> = {
      'hw-policy': {
        output: {
          task_status: 'FAILED',
          code: 'DataInspectionFailed',
          message:
            '{"name":"DataInspectionFailed","code":400,"message":"Green net check rejected text (input)"}',
        },
      },
      'hw-invalid': {
        output: {
          task_status: 'FAILED',
          code: 'InvalidParameter.UnsupportedFormat',
          message: 'secret internal detail',
        },
      },
      'hw-technical': {
        output: {
          task_status: 'FAILED',
          code: 'InternalError.Algo',
          message: 'internal worker stacktrace',
        },
      },
      'hw-unknown-capability': {
        output: {
          task_status: 'FAILED',
          code: 'UnknownCapability',
          message: 'UnknownCapability',
        },
      },
      'hw-unknown-capability-with-usage': {
        output: {
          task_status: 'FAILED',
          code: 'UnknownCapability',
          message: 'UnknownCapability',
        },
        usage: { output_video_duration: 4, input_video_duration: 0 },
      },
      'hw-policy-with-usage': {
        output: { task_status: 'FAILED', code: 'DataInspectionFailed' },
        usage: { output_video_duration: 4, input_video_duration: 0 },
      },
      'hw-policy-with-url': {
        output: {
          task_status: 'FAILED',
          code: 'DataInspectionFailed',
          video_url: 'https://dashscope-result.example.com/partial.mp4',
        },
      },
      'hw-unknown': {
        output: {
          task_status: 'FAILED',
          code: 'UnrecognizedVendorFailure',
          message: 'opaque provider string',
        },
      },
      'hw-res-string': {
        output: {
          task_status: 'SUCCEEDED',
          video_url: 'https://dashscope-result.example.com/edit-1080p.mp4',
        },
        usage: {
          resolution: '1080P',
          output_video_duration: 4,
          input_video_duration: 4.2,
        },
      },
    };
    const env = {
      ALIBABA_US_EAST_1_API_KEY: 'va-key',
      ALIBABA_US_EAST_1_ENDPOINT: 'https://ws-us-east-1.example.com/api/v1',
      ALIBABA_AP_SOUTHEAST_1_API_KEY: 'sg-key',
      ALIBABA_AP_SOUTHEAST_1_ENDPOINT: 'https://ws-sg.example.com/api/v1',
    };
    const mockFetch: typeof fetch = async (url) => {
      const id = String(url).split('/').pop()!;
      return Response.json(responses[id] ?? { output: { task_status: 'FAILED' } });
    };
    const hwAdapter = createAlibabaMediaAdapter({ env, fetch: mockFetch });
    const wanAdapter = createAlibabaAdapter({ env, fetch: mockFetch });
    const hhAdapter = createHappyHorseAdapter({ env, fetch: mockFetch });

    const hwEdit = adapterCtx(
      'alibaba-model-studio-us-east-1/alibaba-happy-wan-prime',
      'video-edit',
      {
        prompt: 'Restyle Video 1.',
        sourceVideo: { url: 'https://assets.example/src.mp4' },
        resolution: '720p',
      },
    );
    const wanT2v = adapterCtx('alibaba/ap-southeast-1/wan-3.0', 'text-to-video', {
      prompt: 'Ocean waves.',
      resolution: '720p',
      duration: 5,
    });
    const hhT2v = adapterCtx(
      'alibaba-model-studio-ap-southeast-1/alibaba-happy-horse-1.1',
      'text-to-video',
      {
        prompt: 'Galloping horse.',
        resolution: '720p',
        duration: 5,
      },
    );

    for (const [adapter, ctx] of [
      [hwAdapter, hwEdit],
      [wanAdapter, wanT2v],
      [hhAdapter, hhT2v],
    ] as const) {
      const policy = await adapter.poll({ ...ctx, upstreamId: 'hw-policy' });
      expect(policy).toMatchObject({
        status: 'failed',
        failureCategory: 'policy',
        billedCostMicros: 0,
      });
      expect(policy.error).not.toMatch(/DataInspectionFailed|Green net/i);

      const invalid = await adapter.poll({ ...ctx, upstreamId: 'hw-invalid' });
      expect(invalid).toMatchObject({
        status: 'failed',
        failureCategory: 'invalid',
        billedCostMicros: 0,
      });
      expect(invalid.error).not.toMatch(/UnsupportedFormat|secret/i);

      const technical = await adapter.poll({ ...ctx, upstreamId: 'hw-technical' });
      expect(technical).toMatchObject({
        status: 'failed',
        failureCategory: 'technical',
        billedCostMicros: 0,
      });
      expect(technical.error).not.toMatch(/InternalError|stacktrace/i);

      const unknownCapability = await adapter.poll({ ...ctx, upstreamId: 'hw-unknown-capability' });
      expect(unknownCapability).toMatchObject({
        status: 'failed',
        failureCategory: 'technical',
        structuredError: { code: 'provider_failed', providerCode: 'internal_error' },
        billedCostMicros: 0,
        verifiedZeroBill: true,
      });
      expect(unknownCapability.error).not.toMatch(/UnknownCapability/i);

      const unknownCapabilityWithUsage = await adapter.poll({
        ...ctx,
        upstreamId: 'hw-unknown-capability-with-usage',
      });
      expect(unknownCapabilityWithUsage).toMatchObject({
        status: 'failed',
        failureCategory: 'technical',
        billedCostMicros: null,
      });
      expect(unknownCapabilityWithUsage.verifiedZeroBill).toBeUndefined();

      // Fail closed on billing (null) if provider reports billable usage or output URL alongside FAILED,
      // while still preserving the classified failureCategory so policy failures are not mislabeled unknown.
      const policyWithUsage = await adapter.poll({ ...ctx, upstreamId: 'hw-policy-with-usage' });
      expect(policyWithUsage).toMatchObject({
        status: 'failed',
        failureCategory: 'policy',
        billedCostMicros: null,
      });
      expect(policyWithUsage.verifiedZeroBill).toBeUndefined();
      const policyWithUrl = await adapter.poll({ ...ctx, upstreamId: 'hw-policy-with-url' });
      expect(policyWithUrl).toMatchObject({
        status: 'failed',
        failureCategory: 'policy',
        billedCostMicros: null,
      });
      expect(policyWithUrl.verifiedZeroBill).toBeUndefined();

      // Unknown codes fail closed with null cost and redacted error
      const unknown = await adapter.poll({ ...ctx, upstreamId: 'hw-unknown' });
      expect(unknown).toMatchObject({
        status: 'failed',
        failureCategory: 'unknown',
        billedCostMicros: null,
      });
      expect(unknown.error).not.toMatch(/UnrecognizedVendorFailure|opaque/i);
    }

    // String usage.resolution='1080P' overrides requested 720p when usage.SR is omitted:
    // VA HappyWan Prime 1080p: 4 * 254_399 + 4.2 * 152_639 = ceil(1_017_596 + 641_083.8) = 1_658_680
    const resStringPoll = await hwAdapter.poll({ ...hwEdit, upstreamId: 'hw-res-string' });
    expect(resStringPoll).toMatchObject({
      status: 'succeeded',
      billedCostMicros: 1_658_680,
    });
    expect(resStringPoll.supplierCostMicros).toBeUndefined();
  });

  it('executes fal Happy Wan across all 5 endpoints and rejects unsupported watermark / >25k prompts', async () => {
    const submitted: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fal = createFalAdapter({
      env: { FAL_KEY: 'fal-fixture-key' },
      fetch: async (url, init) => {
        submitted.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return Response.json({ request_id: 'fal-hw-req-1' });
      },
    });
    const { route, deployment } = routeAndDeployment('fal-undisclosed/alibaba-happy-wan');
    expect(fal.isConfigured(route, deployment)).toBe(true);

    // 1. text-to-video with duration='auto' -> duration: null
    const t2v = adapterCtx('fal-undisclosed/alibaba-happy-wan', 'text-to-video', {
      prompt: 'A kitten runs across a rooftop.',
      resolution: '1080p',
      aspectRatio: '21:9',
      duration: 'auto',
      audio: true,
    });
    expect(await fal.submit(t2v)).toEqual({ upstreamId: 'fal-hw-req-1' });
    expect(submitted[0]).toEqual({
      url: 'https://queue.fal.run/alibaba/happy-wan/text-to-video',
      body: {
        prompt: 'A kitten runs across a rooftop.',
        resolution: '1080p',
        aspect_ratio: '21:9',
        duration: null,
        audio: true,
        enable_safety_checker: true,
      },
    });

    // 2. image-to-video with lastFrame only
    const i2v = adapterCtx('fal-undisclosed/alibaba-happy-wan', 'image-to-video', {
      prompt: 'End on the sword raised.',
      lastFrame: { url: 'https://assets.example/end.jpg' },
      resolution: '720p',
      duration: 6,
    });
    await fal.submit(i2v);
    expect(submitted[1]).toEqual({
      url: 'https://queue.fal.run/alibaba/happy-wan/image-to-video',
      body: {
        prompt: 'End on the sword raised.',
        end_image_url: 'https://assets.example/end.jpg',
        resolution: '720p',
        aspect_ratio: 'adaptive',
        duration: 6,
        audio: true,
        enable_safety_checker: true,
      },
    });

    // 3. video-extend with extra reference image & audio
    const extend = adapterCtx('fal-undisclosed/alibaba-happy-wan', 'video-extend', {
      prompt: 'Extend Video 1 indoors with Audio 1.',
      sourceVideo: { url: 'https://assets.example/v1.mp4' },
      references: [
        { type: 'image', asset: { url: 'https://assets.example/i1.png' } },
        { type: 'audio', asset: { url: 'https://assets.example/a1.mp3' } },
      ],
      resolution: '1080p',
      duration: 8,
    });
    await fal.submit(extend);
    expect(submitted[2]).toEqual({
      url: 'https://queue.fal.run/alibaba/happy-wan/extend-video',
      body: {
        prompt: 'Extend Video 1 indoors with Audio 1.',
        video_url: 'https://assets.example/v1.mp4',
        reference_image_urls: ['https://assets.example/i1.png'],
        reference_audio_urls: ['https://assets.example/a1.mp3'],
        resolution: '1080p',
        duration: 8,
        audio: true,
        enable_safety_checker: true,
      },
    });

    // 4. Reject watermark (unsupported on fal) and prompts > 25,000 chars
    const withWatermark = adapterCtx('fal-undisclosed/alibaba-happy-wan', 'text-to-video', {
      prompt: 'Watermark test.',
      resolution: '720p',
      duration: 5,
      watermark: true,
    });
    await expect(fal.submit(withWatermark)).rejects.toBeInstanceOf(SubmissionRejected);

    const longPrompt = adapterCtx('fal-undisclosed/alibaba-happy-wan', 'text-to-video', {
      prompt: 'a'.repeat(25_000),
      resolution: '720p',
      duration: 5,
    });
    // The model has the same limit, so a longer prompt gets here only without its check.
    longPrompt.input.input.prompt += 'a';
    await expect(fal.submit(longPrompt)).rejects.toBeInstanceOf(SubmissionRejected);
  });

  it('executes Pika HappyWan & HappyWan Prime across text, frame, reference, edit, and extend endpoints and settles billing cleanly', async () => {
    const submitted: Array<{ url: string; body: Record<string, unknown> }> = [];
    const pika = createPikaAdapter({
      env: { PIKA_API_KEY: 'pika-fixture-key' },
      fetch: async (url, init) => {
        if (init?.method === 'POST') {
          submitted.push({ url: String(url), body: JSON.parse(String(init.body)) });
          return Response.json({ id: 'media_hw_1', status: 'queued' });
        }
        return Response.json({
          id: 'media_hw_1',
          status: 'completed',
          output: {
            media_type: 'video',
            video: { url: 'https://api.dev.pika.art/v1/files/hw_1.mp4', content_type: 'video/mp4' },
          },
          billing: { state: 'settled', charge_micro_usd: 700_000 },
        });
      },
    });

    const { route: stdRoute, deployment: pikaDep } = routeAndDeployment(
      'pika-undisclosed/alibaba-happy-wan',
    );
    const { route: primeRoute } = routeAndDeployment('pika-undisclosed/alibaba-happy-wan-prime');
    expect(pika.isConfigured(stdRoute, pikaDep)).toBe(true);
    expect(pika.isConfigured(primeRoute, pikaDep)).toBe(true);

    // 1. Pika HappyWan Prime text-to-video
    const primeT2v = adapterCtx('pika-undisclosed/alibaba-happy-wan-prime', 'text-to-video', {
      prompt: 'Wind blowing through fur.',
      resolution: '720p',
      aspectRatio: '16:9',
      duration: 5,
      audio: true,
      watermark: false,
    });
    expect(await pika.submit(primeT2v)).toEqual({ upstreamId: 'media_hw_1' });
    expect(submitted[0]).toEqual({
      url: 'https://api.dev.pika.art/v1/media/alibaba/happywan-prime/text-to-video',
      body: {
        prompt: 'Wind blowing through fur.',
        resolution: '720p',
        audio: true,
        watermark: false,
        ratio: '16:9',
        duration: 5,
      },
    });
    expect(await pika.poll({ ...primeT2v, upstreamId: 'media_hw_1' })).toEqual({
      status: 'succeeded',
      billedCostMicros: 700_000,
      outputs: [
        {
          url: 'https://api.dev.pika.art/v1/files/hw_1.mp4',
          mediaType: 'video/mp4',
          fidelity: 'unverified',
        },
      ],
    });

    // 2. Pika HappyWan video-edit -> /video-to-video (no ratio, no duration)
    const stdEdit = adapterCtx('pika-undisclosed/alibaba-happy-wan', 'video-edit', {
      prompt: 'Convert style to oil painting.',
      sourceVideo: { url: 'https://assets.example/src.mp4' },
      references: [{ type: 'image', asset: { url: 'https://assets.example/ref.png' } }],
      resolution: '1080p',
    });
    await pika.submit(stdEdit);
    expect(submitted[1]).toEqual({
      url: 'https://api.dev.pika.art/v1/media/alibaba/happywan/video-to-video',
      body: {
        prompt: 'Convert style to oil painting.',
        resolution: '1080p',
        audio: true,
        watermark: false,
        video_url: 'https://assets.example/src.mp4',
        reference_image_urls: ['https://assets.example/ref.png'],
      },
    });

    // 3. Pika HappyWan Prime video-extend -> /video-extension (duration: 'auto')
    const primeExtend = adapterCtx('pika-undisclosed/alibaba-happy-wan-prime', 'video-extend', {
      prompt: 'Extend Video 1 forward.',
      sourceVideo: { url: 'https://assets.example/src.mp4' },
      resolution: '1080p',
      duration: 'auto',
    });
    await pika.submit(primeExtend);
    expect(submitted[2]).toEqual({
      url: 'https://api.dev.pika.art/v1/media/alibaba/happywan-prime/video-extension',
      body: {
        prompt: 'Extend Video 1 forward.',
        resolution: '1080p',
        audio: true,
        watermark: false,
        video_url: 'https://assets.example/src.mp4',
        duration: 'auto',
      },
    });
  });
});
