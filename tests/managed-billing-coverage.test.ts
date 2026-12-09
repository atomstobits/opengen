import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  catalog,
  estimateGenerationPricing,
  planGeneration,
  validateCatalog,
  validateManagedBillingCoverage,
} from '@media-router/catalog';
import {
  routeDurationsForOperation,
  routeResolutionsForOperation,
  type GenerateInput,
  type GenerationDefinition,
  type Job,
  type Operation,
  type PricingEstimateResponse,
  type Route,
} from '@media-router/contracts';
import {
  getGenerationDefinition,
  parseGenerationRequest,
} from '@media-router/contracts/generation';
import {
  createDefaultAdapters,
  createHappyWanAdapter,
  inspectInputVideoDurationSeconds,
  listedPriceFallbackQuote,
  observedQwenImageCostMicros,
  publishedTariffQuote,
  type AccountStore,
} from '@media-router/engine';
import { buildApp, type EngineLike } from '../apps/server/src/app';

const IMAGE_ASSET = {
  assetKey: 'inputs/ws-managed/00000000-0000-4000-8000-000000000001.png',
} as const;
const VIDEO_ASSET = {
  assetKey: 'inputs/ws-managed/00000000-0000-4000-8000-000000000002.mp4',
} as const;
const AUDIO_ASSET = {
  assetKey: 'inputs/ws-managed/00000000-0000-4000-8000-000000000003.mp3',
} as const;

function buildCanonicalRequest(
  route: Route,
  operation: Operation,
  definition: GenerationDefinition,
  opts: {
    resolution?: string;
    aspectRatio?: string;
    useVideoReference?: boolean;
    useAutoDuration?: boolean;
    includeMask?: boolean;
    previousJobId?: string;
  } = {},
): GenerateInput {
  const allowed = new Set<string>([
    ...definition.commonArguments,
    ...definition.modelSpecificArguments,
  ]);
  const input: Record<string, unknown> = {};

  if (allowed.has('prompt') && (definition.promptRequired || operation !== 'image-upscale')) {
    input.prompt = 'Managed billing invariant verification prompt';
  }
  if (operation === 'image-to-video') {
    if (definition.capabilities.frames.first && allowed.has('firstFrame')) {
      input.firstFrame = IMAGE_ASSET;
    } else if (allowed.has('references') && definition.capabilities.references.types.length > 0) {
      input.references = [{ type: 'image', asset: IMAGE_ASSET }];
    }
  } else if (
    operation === 'image-edit' ||
    operation === 'image-upscale' ||
    operation === 'reference-to-video'
  ) {
    if (allowed.has('references') && definition.capabilities.references.types.length > 0) {
      const refType =
        opts.useVideoReference && definition.capabilities.references.types.includes('video')
          ? 'video'
          : definition.capabilities.references.types.includes('image')
            ? 'image'
            : definition.capabilities.references.types[0]!;
      const asset =
        refType === 'video' ? VIDEO_ASSET : refType === 'audio' ? AUDIO_ASSET : IMAGE_ASSET;
      input.references = [{ type: refType, asset }];
    }
    if (opts.includeMask && allowed.has('mask')) {
      input.mask = IMAGE_ASSET;
    }
  } else if (operation === 'video-edit' || operation === 'video-extend') {
    if (!opts.previousJobId && allowed.has('sourceVideo')) {
      input.sourceVideo = VIDEO_ASSET;
    }
  }

  if (opts.resolution && allowed.has('resolution')) {
    input.resolution = opts.resolution;
  }
  if (allowed.has('duration')) {
    const opDurations = routeDurationsForOperation(route, operation);
    const defaultDur = definition.defaults.duration;
    if (opts.useAutoDuration && definition.capabilities.duration?.auto) {
      input.duration = 'auto';
    } else if (
      typeof defaultDur === 'number' &&
      (!opDurations.length || opDurations.includes(defaultDur))
    ) {
      input.duration = defaultDur;
    } else if (opDurations.length > 0) {
      input.duration = opDurations[0];
    } else if (defaultDur !== undefined) {
      input.duration = defaultDur;
    }
  }
  if (allowed.has('aspectRatio') && opts.aspectRatio) {
    input.aspectRatio = opts.aspectRatio;
  }
  if (allowed.has('audio') && definition.defaults.audio !== undefined) {
    input.audio = definition.defaults.audio;
  }

  return {
    modelId: route.modelId,
    operation,
    routeId: route.id,
    billing: 'managed',
    ...(opts.previousJobId ? { previousJobId: opts.previousJobId } : {}),
    input,
  } as GenerateInput;
}

function mp4Box(type: string, body: Buffer): Buffer {
  const buf = Buffer.alloc(8 + body.length);
  buf.writeUInt32BE(buf.length, 0);
  buf.write(type, 4, 4, 'ascii');
  body.copy(buf, 8);
  return buf;
}

function buildSyntheticMp4(opts: {
  mvhdVersion?: 0 | 1;
  mvhdTimescale?: number;
  mvhdDuration?: number | bigint;
  mdhdTimescale?: number;
  mdhdDuration?: number;
  sttsEntries?: Array<[number, number]>;
  fragmented?: 'mvex' | 'moof';
}): Buffer {
  const ftyp = mp4Box('ftyp', Buffer.from('isom\x00\x00\x02\x00isommp41', 'latin1'));
  const mvhdVersion = opts.mvhdVersion ?? 0;
  let mvhdBody: Buffer;
  if (mvhdVersion === 0) {
    mvhdBody = Buffer.alloc(20);
    mvhdBody[0] = 0;
    mvhdBody.writeUInt32BE(opts.mvhdTimescale ?? 1000, 12);
    mvhdBody.writeUInt32BE(Number(opts.mvhdDuration ?? 5000), 16);
  } else {
    mvhdBody = Buffer.alloc(32);
    mvhdBody[0] = 1;
    mvhdBody.writeUInt32BE(opts.mvhdTimescale ?? 1000, 20);
    mvhdBody.writeBigUInt64BE(BigInt(opts.mvhdDuration ?? 12400n), 24);
  }
  const moovChildren: Buffer[] = [mp4Box('mvhd', mvhdBody)];
  if (opts.mdhdTimescale !== undefined || opts.sttsEntries) {
    const mdhdBody = Buffer.alloc(20);
    mdhdBody[0] = 0;
    mdhdBody.writeUInt32BE(opts.mdhdTimescale ?? 1000, 12);
    mdhdBody.writeUInt32BE(opts.mdhdDuration ?? 2000, 16);
    const mdiaChildren: Buffer[] = [mp4Box('mdhd', mdhdBody)];
    if (opts.sttsEntries) {
      const sttsBody = Buffer.alloc(8 + opts.sttsEntries.length * 8);
      sttsBody.writeUInt32BE(opts.sttsEntries.length, 4);
      opts.sttsEntries.forEach(([count, delta], index) => {
        sttsBody.writeUInt32BE(count, 8 + index * 8);
        sttsBody.writeUInt32BE(delta, 12 + index * 8);
      });
      mdiaChildren.push(mp4Box('minf', mp4Box('stbl', mp4Box('stts', sttsBody))));
    }
    moovChildren.push(mp4Box('trak', mp4Box('mdia', Buffer.concat(mdiaChildren))));
  }
  if (opts.fragmented === 'mvex') {
    moovChildren.push(mp4Box('mvex', Buffer.alloc(8)));
  }
  const boxes = [ftyp, mp4Box('moov', Buffer.concat(moovChildren))];
  if (opts.fragmented === 'moof') {
    boxes.push(mp4Box('moof', Buffer.alloc(8)));
  }
  boxes.push(mp4Box('mdat', Buffer.from([1, 2, 3, 4])));
  return Buffer.concat(boxes);
}

function ebmlEl(idBytes: number[], payload: Buffer): Buffer {
  const len = payload.length;
  let sizeBuf: Buffer;
  if (len < 127) {
    sizeBuf = Buffer.from([0x80 | len]);
  } else if (len < 16383) {
    sizeBuf = Buffer.from([0x40 | (len >> 8), len & 0xff]);
  } else {
    throw new Error('Synthetic WebM element too large for test helper.');
  }
  return Buffer.concat([Buffer.from(idBytes), sizeBuf, payload]);
}

function buildSyntheticWebm(opts: {
  timestampScaleNs?: number;
  durationTicks: number;
  clusterTimestampTicks?: number;
}): Buffer {
  const ebmlHeader = ebmlEl(
    [0x1a, 0x45, 0xdf, 0xa3],
    Buffer.from([0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d]),
  );
  const scale = opts.timestampScaleNs ?? 1_000_000;
  const scaleBuf = Buffer.alloc(4);
  scaleBuf.writeUInt32BE(scale, 0);
  const durBuf = Buffer.alloc(8);
  durBuf.writeDoubleBE(opts.durationTicks, 0);
  const info = ebmlEl(
    [0x15, 0x49, 0xa9, 0x66],
    Buffer.concat([ebmlEl([0x2a, 0xd7, 0xb1], scaleBuf), ebmlEl([0x44, 0x89], durBuf)]),
  );
  const segmentChildren = [info];
  if (opts.clusterTimestampTicks !== undefined) {
    const tsBuf = Buffer.alloc(4);
    tsBuf.writeUInt32BE(opts.clusterTimestampTicks, 0);
    segmentChildren.push(ebmlEl([0x1f, 0x43, 0xb6, 0x75], ebmlEl([0xe7], tsBuf)));
  }
  const segment = ebmlEl([0x18, 0x53, 0x80, 0x67], Buffer.concat(segmentChildren));
  return Buffer.concat([ebmlHeader, segment]);
}

describe('managed billing platform invariant across all executable routes, REST, and MCP', () => {
  const apps: Awaited<ReturnType<typeof buildApp>>[] = [];
  const clients: Client[] = [];

  afterEach(async () => {
    await Promise.all(clients.splice(0).map((client) => client.close().catch(() => {})));
    await Promise.all(apps.splice(0).map((app) => app.close().catch(() => {})));
  });

  it('passes catalog-wide managed-billing validation with zero gaps', () => {
    expect(validateCatalog()).toEqual([]);
    expect(validateManagedBillingCoverage()).toEqual([]);
  });

  it('quotes every active adapter route × operation × resolution with managed billing and listed-price fallback parity', () => {
    const deploymentsById = new Map(catalog.deployments.map((d) => [d.id, d]));
    let checked = 0;

    for (const route of catalog.routes) {
      if (route.status === 'retired' || route.adapter === null) continue;
      const deployment = deploymentsById.get(route.deploymentId)!;

      for (const operation of route.operations) {
        const definition = getGenerationDefinition(route.modelId, operation);
        if (!definition) continue;

        const allowed = new Set<string>([
          ...definition.commonArguments,
          ...definition.modelSpecificArguments,
        ]);
        const opResolutions = routeResolutionsForOperation(route, operation);
        const targets: Array<string | undefined> =
          allowed.has('resolution') && opResolutions.length > 0 ? opResolutions : [undefined];

        let routeOpValidCount = 0;
        for (const resolution of targets) {
          const aspectRatio =
            route.modelId.startsWith('openai/gpt-image-') && resolution?.toUpperCase() === '4K'
              ? '16:9'
              : undefined;
          const req = buildCanonicalRequest(route, operation, definition, {
            resolution,
            aspectRatio,
          });
          let parsed: GenerateInput;
          try {
            parsed = parseGenerationRequest(req);
          } catch {
            continue;
          }
          const plan = planGeneration(parsed, { executableRouteIds: [route.id] });
          const candidate = plan.candidates.find((c) => c.routeId === route.id)!;
          expect(candidate, `${route.id} (${operation}, ${resolution})`).toBeDefined();

          if ((candidate.issues?.length ?? 0) > 0) {
            continue;
          }
          routeOpValidCount++;
          checked++;

          expect(
            candidate.executable,
            `${route.id} (${operation}, ${resolution}) must be executable on managed billing: ${candidate.reason}`,
          ).toBe(true);
          expect(candidate.reason).toBeNull();
          expect(Number.isSafeInteger(candidate.estimatedCostMicros)).toBe(true);
          expect(candidate.estimatedCostMicros!).toBeGreaterThan(0);
          expect(plan.selectedRouteId).toBe(route.id);
          expect(plan.reservationMicros).toBe(candidate.estimatedCostMicros);

          const estimate = estimateGenerationPricing(parsed, { executableRouteIds: [route.id] });
          expect(estimate.selectedRouteId).toBe(route.id);
          expect(estimate.lowestEstimatedCostMicros).toBe(candidate.estimatedCostMicros);
          expect(estimate.recommendedMaxCostMicros).toBe(candidate.estimatedCostMicros);

          const fallback = listedPriceFallbackQuote(route, parsed, deployment);
          expect(
            fallback?.amountMicros,
            `listedPriceFallbackQuote must stay in parity with planGeneration for ${route.id} (${operation}, ${resolution})`,
          ).toBe(candidate.estimatedCostMicros);
        }
        expect(
          routeOpValidCount,
          `${route.id} (${operation}) must have at least one valid managed target`,
        ).toBeGreaterThan(0);
      }
    }

    expect(checked).toBeGreaterThan(900);
  });

  it('registers image-upscale on the Google adapter and covers every adapter supportedOperation with managed billing', () => {
    const adapters = createDefaultAdapters({
      env: {
        ALIBABA_API_KEY: 'test-key',
        ALIBABA_MODEL_STUDIO_US_API_KEY: 'test-key',
        BYTEPLUS_API_KEY: 'test-key',
        BFL_API_KEY: 'test-key',
        FAL_KEY: 'test-key',
        GEMINI_API_KEY: 'test-key',
        KLING_ACCESS_KEY: 'test-key',
        KLING_SECRET_KEY: 'test-secret',
        MINIMAX_API_KEY: 'test-key',
        OPENAI_API_KEY: 'test-key',
        PIKA_API_KEY: 'test-key',
        REPLICATE_API_TOKEN: 'test-key',
        RUNWAYML_API_SECRET: 'test-key',
        XAI_API_KEY: 'test-key',
      },
    });

    const googleAdapter = adapters.find((adapter) => adapter.id === 'google')!;
    expect(googleAdapter).toBeDefined();
    expect(googleAdapter.supportedOperations).toContain('image-upscale');

    const nb3Google = catalog.routes.find(
      (r) => r.id === 'google-undisclosed/google-nano-banana-3',
    )!;
    const upscalePlan = planGeneration(
      parseGenerationRequest({
        modelId: 'google/nano-banana-3',
        operation: 'image-upscale',
        routeId: nb3Google.id,
        billing: 'managed',
        input: { references: [{ type: 'image', asset: IMAGE_ASSET }], resolution: '2K' },
      }),
      { executableRouteIds: [nb3Google.id] },
    );
    expect(upscalePlan.selectedRouteId).toBe(nb3Google.id);
    expect(upscalePlan.reservationMicros).toBeGreaterThan(50_000);
  });

  it('never over-floors authoritative provider charges via publishedTariffQuote on variable-input operations', () => {
    const happyWanRoute = catalog.routes.find(
      (r) => r.id === 'alibaba-model-studio-ap-southeast-1/alibaba-happy-wan',
    )!;
    const happyWanEdit = parseGenerationRequest({
      modelId: 'alibaba/happy-wan',
      operation: 'video-edit',
      routeId: happyWanRoute.id,
      billing: 'managed',
      input: {
        prompt: 'Change the water around the yellow sailboat to teal.',
        resolution: '720p',
        sourceVideo: VIDEO_ASSET,
      },
    });
    expect(publishedTariffQuote(happyWanRoute, happyWanEdit)).toBeNull();

    const xaiEditRoute = catalog.routes.find(
      (r) => r.id === 'xai-undisclosed/xai-grok-imagine-image-2.0',
    )!;
    const xaiEdit = parseGenerationRequest({
      modelId: 'xai/grok-imagine-image-2.0',
      operation: 'image-edit',
      routeId: xaiEditRoute.id,
      billing: 'managed',
      input: {
        prompt: 'Change background to stone',
        resolution: '1K',
        references: [{ type: 'image', asset: IMAGE_ASSET }],
      },
    });
    expect(publishedTariffQuote(xaiEditRoute, xaiEdit)).toBeNull();

    const bflVideoRoute = catalog.routes.find((r) => r.id === 'bfl-undisclosed/bfl-flux-3-video')!;
    const bflExtend = parseGenerationRequest({
      modelId: 'bfl/flux-3-video',
      operation: 'video-extend',
      routeId: bflVideoRoute.id,
      billing: 'managed',
      input: {
        prompt: 'Continue shot',
        sourceVideo: VIDEO_ASSET,
        duration: 5,
        resolution: '720p',
      },
    });
    expect(publishedTariffQuote(bflVideoRoute, bflExtend)).toBeNull();

    // Fixed-tariff text-to-video without variable extras STILL retains its exact published tariff floor.
    const happyWanT2v = parseGenerationRequest({
      modelId: 'alibaba/happy-wan',
      operation: 'text-to-video',
      routeId: happyWanRoute.id,
      billing: 'managed',
      input: { prompt: 'Sailboat at sunset', resolution: '720p', duration: 5 },
    });
    // Alibaba Singapore HappyWan 720p is $0.10/s -> 5s = 500,000 micros
    expect(publishedTariffQuote(happyWanRoute, happyWanT2v)?.amountMicros).toBe(500_000);
  });

  it('fixes the reported alibaba/happy-wan video-edit managed request, tightens with sourceVideo duration, and settles exact DashScope usage', async () => {
    const sgRoute = catalog.routes.find(
      (r) => r.id === 'alibaba-model-studio-ap-southeast-1/alibaba-happy-wan',
    )!;
    const sgDeployment = catalog.deployments.find((d) => d.id === sgRoute.deploymentId)!;
    const request = parseGenerationRequest({
      modelId: 'alibaba/happy-wan',
      operation: 'video-edit',
      billing: 'managed',
      input: {
        resolution: '720p',
        prompt: 'Change the water around the yellow sailboat to teal.',
        sourceVideo: { url: 'https://cdn.example.com/sailboat.mp4' },
      },
    });

    // Unprobed dry-run estimate uses conservative 45s cap across all HappyWan routes.
    const allHappyWanRoutes = catalog.routes
      .filter((r) => r.modelId === 'alibaba/happy-wan' && r.adapter !== null)
      .map((r) => r.id);
    const unprobed = planGeneration(request, { executableRouteIds: allHappyWanRoutes });
    expect(unprobed.selectedRouteId).not.toBeNull();
    expect(unprobed.reservationMicros).toBeGreaterThan(0);

    // Tightened at submission when MP4 container probes to 5s (+1s container-drift headroom = 6s output + 6s input at $0.10/s).
    const tightenedSg = planGeneration(
      { ...request, routeId: sgRoute.id },
      {
        executableRouteIds: [sgRoute.id],
        inputMedia: { sourceVideoDurationSeconds: 5 },
      },
    );
    expect(tightenedSg.selectedRouteId).toBe(sgRoute.id);
    expect(tightenedSg.reservationMicros).toBe(1_200_000);
    expect(tightenedSg.reservationMicros!).toBeLessThan(9_000_000);

    // Exact DashScope completion settlement via createHappyWanAdapter().poll() for 5s output + 5s input ($1.00).
    const sgEnv = {
      ALIBABA_AP_SOUTHEAST_1_API_KEY: 'test-key',
      ALIBABA_AP_SOUTHEAST_1_ENDPOINT: 'https://ws-ap-southeast-1.example.com/api/v1',
    };
    const happyWanAdapter = createHappyWanAdapter({
      env: sgEnv,
      fetch: async () =>
        new Response(
          JSON.stringify({
            output: {
              task_id: 'dashscope-edit-1',
              task_status: 'SUCCEEDED',
              video_url: 'https://dashscope.example/out.mp4',
            },
            usage: { output_video_duration: 5, input_video_duration: 5 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    });
    const pollResult = await happyWanAdapter.poll({
      jobId: 'job-happywan-edit-1',
      upstreamId: 'dashscope-edit-1',
      input: { ...request, routeId: sgRoute.id },
      route: sgRoute,
      deployment: sgDeployment,
      env: sgEnv,
    });
    expect(pollResult.status).toBe('succeeded');
    expect(pollResult.billedCostMicros).toBe(1_000_000);
    expect(pollResult.billedCostMicros!).toBeLessThanOrEqual(tightenedSg.reservationMicros!);

    // Qwen Image 3.0 Pro image-edit settlement includes regional per-input-image fee.
    const qwenSg = catalog.routes.find(
      (r) =>
        r.modelId === 'alibaba/qwen-image-3.0-pro' &&
        r.deploymentId === 'alibaba-model-studio-ap-southeast-1',
    )!;
    const qwenEditReq = parseGenerationRequest({
      modelId: 'alibaba/qwen-image-3.0-pro',
      operation: 'image-edit',
      routeId: qwenSg.id,
      billing: 'managed',
      input: {
        prompt: 'Recolor chair to forest green',
        resolution: '1K',
        references: [
          { type: 'image', asset: IMAGE_ASSET },
          { type: 'image', asset: IMAGE_ASSET },
        ],
      },
    });
    expect(
      observedQwenImageCostMicros(
        {
          jobId: 'job-qwen-edit-1',
          input: qwenEditReq,
          route: qwenSg,
          deployment: sgDeployment,
          env: sgEnv,
        },
        { usage: { image_count: 1 } },
      ),
    ).toBe(46_000); // $0.040 output + 2 * $0.003 input images on SG
  });

  it('probes MP4 and WebM container video durations safely and fails closed on spoofed or fragmented containers', () => {
    // MP4 mvhd v0 = 5.0s
    const mp4v0 = buildSyntheticMp4({ mvhdVersion: 0, mvhdTimescale: 1000, mvhdDuration: 5000 });
    expect(inspectInputVideoDurationSeconds(mp4v0, 'video/mp4')).toBeCloseTo(5.0, 5);

    // MP4 mvhd v1 (64-bit) = 12.4s
    const mp4v1 = buildSyntheticMp4({ mvhdVersion: 1, mvhdTimescale: 1000, mvhdDuration: 12400n });
    expect(inspectInputVideoDurationSeconds(mp4v1, 'video/mp4')).toBeCloseTo(12.4, 5);

    // Anti-spoof: mdhd (14s) > mvhd (2s) -> returns max (14s)
    const spoofMdhd = buildSyntheticMp4({
      mvhdTimescale: 1000,
      mvhdDuration: 2000,
      mdhdTimescale: 1000,
      mdhdDuration: 14000,
    });
    expect(inspectInputVideoDurationSeconds(spoofMdhd, 'video/mp4')).toBeCloseTo(14.0, 5);

    // Anti-spoof: stts sample table (11s) > mvhd/mdhd (2s) -> returns 11s
    const spoofStts = buildSyntheticMp4({
      mvhdTimescale: 1000,
      mvhdDuration: 2000,
      mdhdTimescale: 1000,
      mdhdDuration: 2000,
      sttsEntries: [
        [200, 30], // 6.0s
        [100, 50], // 5.0s -> 11.0s total
      ],
    });
    expect(inspectInputVideoDurationSeconds(spoofStts, 'video/mp4')).toBeCloseTo(11.0, 5);

    // Fragmented MP4s (mvex / moof) fail closed to null
    expect(
      inspectInputVideoDurationSeconds(buildSyntheticMp4({ fragmented: 'mvex' }), 'video/mp4'),
    ).toBeNull();
    expect(
      inspectInputVideoDurationSeconds(buildSyntheticMp4({ fragmented: 'moof' }), 'video/mp4'),
    ).toBeNull();

    // Unknown duration sentinel (0xffffffff) or out-of-range duration (> 3600s) fails closed to null
    expect(
      inspectInputVideoDurationSeconds(
        buildSyntheticMp4({ mvhdTimescale: 1000, mvhdDuration: 0xffffffff }),
        'video/mp4',
      ),
    ).toBeNull();
    expect(
      inspectInputVideoDurationSeconds(
        buildSyntheticMp4({ mvhdTimescale: 1000, mvhdDuration: 4_000_000 }),
        'video/mp4',
      ),
    ).toBeNull();

    // Valid WebM Segment -> Info -> Duration = 6.2s
    const webm = buildSyntheticWebm({ timestampScaleNs: 1_000_000, durationTicks: 6200 });
    expect(inspectInputVideoDurationSeconds(webm, 'video/webm')).toBeCloseTo(6.2, 5);

    // Anti-spoof WebM: Cluster timestamp >= Info.Duration fails closed to null
    const spoofWebm = buildSyntheticWebm({
      timestampScaleNs: 1_000_000,
      durationTicks: 5000,
      clusterTimestampTicks: 8000,
    });
    expect(inspectInputVideoDurationSeconds(spoofWebm, 'video/webm')).toBeNull();

    // Corrupt / non-video bytes fail closed cleanly
    expect(inspectInputVideoDurationSeconds(Buffer.from([0, 1, 2, 3]), 'video/mp4')).toBeNull();
    expect(inspectInputVideoDurationSeconds(Buffer.from([0, 1, 2, 3]), 'video/webm')).toBeNull();
    expect(inspectInputVideoDurationSeconds(mp4v0, 'image/png')).toBeNull();
  });

  it('executes managed billing over REST (/v1/pricing/estimate, /v1/generations) and MCP (estimate_cost, generate) for every executable (modelId, operation)', async () => {
    const activeRouteIds = catalog.routes
      .filter((r) => r.status !== 'retired' && r.adapter !== null)
      .map((r) => r.id);

    // Collect every unique executable (modelId, operation) pair across the entire catalog.
    const seenPairs = new Map<
      string,
      { route: Route; operation: Operation; definition: GenerationDefinition }
    >();
    for (const route of catalog.routes) {
      if (route.status === 'retired' || route.adapter === null) continue;
      for (const operation of route.operations) {
        const definition = getGenerationDefinition(route.modelId, operation);
        if (!definition) continue;
        const key = `${route.modelId}|${operation}`;
        if (!seenPairs.has(key)) {
          seenPairs.set(key, { route, operation, definition });
        }
      }
    }

    const accounts = {
      authenticate: async (token: string) =>
        token === 'managed-test-token'
          ? { workspaceId: 'ws-managed', scopes: ['read', 'generate'] }
          : null,
    } as unknown as AccountStore;

    let jobCounter = 0;
    const engine: EngineLike = {
      accounts,
      getExecutableRouteIds: () => activeRouteIds,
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
        const plan = planGeneration(parsed, { executableRouteIds: activeRouteIds });
        if (!plan.selectedRouteId || typeof plan.reservationMicros !== 'number') {
          throw new Error(
            `Managed submit rejected for ${parsed.modelId} ${parsed.operation}: ${plan.candidates[0]?.reason}`,
          );
        }
        const selected = catalog.routes.find((r) => r.id === plan.selectedRouteId)!;
        const job: Job = {
          id: `00000000-0000-4000-8000-${String(++jobCounter).padStart(12, '0')}`,
          workspaceId,
          status: 'queued',
          deliveryStatus: 'pending',
          input: parsed,
          routeId: selected.id,
          deploymentId: selected.deploymentId,
          upstreamId: null,
          outputs: [],
          error: null,
          createdAt: '2026-12-08T19:00:00.000Z',
          updatedAt: '2026-12-08T19:00:00.000Z',
          reservedMicros: plan.reservationMicros,
          settledMicros: null,
          attemptCount: 0,
          executionTiming: null,
        };
        return job;
      },
    };

    const app = await buildApp({ engine, env: { NODE_ENV: 'test' } });
    apps.push(app);
    await app.listen({ host: '127.0.0.1', port: 0 });

    const mcpClient = new Client({ name: 'managed-billing-matrix', version: '1' });
    clients.push(mcpClient);
    await mcpClient.connect(
      new StreamableHTTPClientTransport(new URL('/mcp', app.listeningOrigin), {
        requestInit: { headers: { Authorization: 'Bearer managed-test-token' } },
      }),
    );

    const coveredOps = new Set<Operation>();
    let pairCount = 0;

    for (const { route, operation, definition } of seenPairs.values()) {
      const opResolutions = routeResolutionsForOperation(route, operation);
      const allowed = new Set<string>([
        ...definition.commonArguments,
        ...definition.modelSpecificArguments,
      ]);
      const resolution = allowed.has('resolution') ? opResolutions[0] : undefined;
      const req = buildCanonicalRequest(route, operation, definition, { resolution });
      // Drop routeId to also verify automatic cheapest managed route selection across REST & MCP.
      const { routeId: _omitted, ...unpinnedReq } = req;

      // 1. REST POST /v1/pricing/estimate
      const estRes = await app.inject({
        method: 'POST',
        url: '/v1/pricing/estimate',
        headers: { Authorization: 'Bearer managed-test-token' },
        payload: unpinnedReq,
      });
      expect(
        estRes.statusCode,
        `REST estimate failed for ${route.modelId} (${operation}): ${estRes.body}`,
      ).toBe(200);
      const estBody = estRes.json() as PricingEstimateResponse;
      expect(
        estBody.selectedRouteId,
        `REST estimate unpriced for ${route.modelId} (${operation})`,
      ).toBeTruthy();
      expect(estBody.reservationMicros!).toBeGreaterThan(0);
      expect(estBody.recommendedMaxCostMicros!).toBeGreaterThan(0);
      expect(estBody.lowestEstimatedCostMicros!).toBeGreaterThan(0);

      // 2. REST POST /v1/generations
      const genRes = await app.inject({
        method: 'POST',
        url: '/v1/generations',
        headers: {
          Authorization: 'Bearer managed-test-token',
          'Idempotency-Key': `rest-managed-${pairCount}-${route.modelId.replace(/\//g, '-')}-${operation}`,
        },
        payload: unpinnedReq,
      });
      expect(
        genRes.statusCode,
        `REST generate failed for ${route.modelId} (${operation}): ${genRes.body}`,
      ).toBe(202);
      const genJob = genRes.json() as Job;
      expect(genJob.reservedMicros).toBe(estBody.reservationMicros);

      // 3. MCP estimate_cost
      const mcpEst = await mcpClient.callTool({
        name: 'estimate_cost',
        arguments: unpinnedReq as unknown as Record<string, unknown>,
      });
      expect(
        mcpEst.isError,
        `MCP estimate_cost errored for ${route.modelId} (${operation}): ${JSON.stringify(mcpEst)}`,
      ).not.toBe(true);
      const mcpEstBody = mcpEst.structuredContent as PricingEstimateResponse;
      expect(mcpEstBody.selectedRouteId).toBe(estBody.selectedRouteId);
      expect(mcpEstBody.reservationMicros).toBe(estBody.reservationMicros);

      // 4. MCP generate
      const mcpGen = await mcpClient.callTool({
        name: 'generate',
        arguments: {
          ...(unpinnedReq as unknown as Record<string, unknown>),
          idempotencyKey: `mcp-managed-${pairCount}-${route.modelId.replace(/\//g, '-')}-${operation}`,
        },
      });
      expect(
        mcpGen.isError,
        `MCP generate errored for ${route.modelId} (${operation}): ${JSON.stringify(mcpGen)}`,
      ).not.toBe(true);
      const mcpGenJob = mcpGen.structuredContent as Job;
      expect(mcpGenJob.reservedMicros).toBe(estBody.reservationMicros);

      coveredOps.add(operation);
      pairCount++;
    }

    // Confirm all 8 executable operations across the catalog were tested over both REST and MCP.
    expect([...coveredOps].sort()).toEqual([
      'image-edit',
      'image-to-video',
      'image-upscale',
      'reference-to-video',
      'text-to-image',
      'text-to-video',
      'video-edit',
      'video-extend',
    ]);
    expect(pairCount).toBeGreaterThanOrEqual(90);
  }, 60_000);
});
