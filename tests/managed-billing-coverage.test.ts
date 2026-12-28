import { audioTaskExample, isAudioTask } from '@media-router/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  catalog,
  estimateGenerationPricing,
  listRoutePricing,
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
  type WorldSessionView,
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
const MESH_ASSET = {
  assetKey: 'inputs/ws-managed/00000000-0000-4000-8000-000000000004.glb',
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
  if (operation === 'code-to-video' && !definition.promptRequired) input.script = 'import bpy';
  if (operation === 'image-to-video') {
    if (definition.capabilities.frames.first && allowed.has('firstFrame')) {
      input.firstFrame = IMAGE_ASSET;
    } else if (allowed.has('references') && definition.capabilities.references.types.length > 0) {
      input.references = [{ type: 'image', asset: IMAGE_ASSET }];
    }
  } else if (
    operation === 'image-edit' ||
    operation === 'image-upscale' ||
    operation === 'background-remove' ||
    operation === 'reference-to-video' ||
    operation === 'image-to-3d'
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
  } else if (operation === '3d-retexture') {
    if (allowed.has('sourceMesh')) {
      input.sourceMesh = MESH_ASSET;
    }
    if (
      !input.prompt &&
      allowed.has('references') &&
      definition.capabilities.references.types.includes('image')
    ) {
      input.references = [{ type: 'image', asset: IMAGE_ASSET }];
    }
  } else if (operation === '3d-rig') {
    if (allowed.has('sourceMesh')) {
      input.sourceMesh = MESH_ASSET;
    }
  } else if (operation === 'world-session') {
    if (allowed.has('maxDurationSeconds')) {
      input.maxDurationSeconds =
        definition.defaults.maxDurationSeconds ??
        definition.capabilities.session?.defaultMaxDurationSeconds ??
        60;
    }
  } else if (operation === 'video-edit' || operation === 'video-extend') {
    if (!opts.previousJobId && allowed.has('sourceVideo')) {
      input.sourceVideo = VIDEO_ASSET;
    }
  }

  if (isAudioTask(operation)) Object.assign(input, audioTaskExample(operation));
  if (opts.resolution && allowed.has('resolution')) {
    input.resolution = opts.resolution;
  }
  if (allowed.has('duration')) {
    const opDurations = routeDurationsForOperation(route, operation);
    const durationSuppressed =
      route.operationCapabilities?.[operation]?.durations !== undefined && opDurations.length === 0;
    const defaultDur = definition.defaults.duration;
    if (durationSuppressed) {
      // Operation derives duration from source video and rejects explicit duration on this route.
    } else if (opts.useAutoDuration && definition.capabilities.duration?.auto) {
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
  cttsVersion?: 0 | 1;
  cttsEntries?: Array<[number, number]>;
  includeEditList?: boolean;
  elstVersion?: 0 | 1;
  elstEntries?: Array<{
    segmentDuration: number | bigint;
    mediaTime: number | bigint;
    rateInt?: number;
    rateFrac?: number;
  }>;
  rawEdts?: Buffer;
  strayElst?: boolean;
  mvhdAfterTrak?: boolean;
  omitStts?: boolean;
  fragmented?: 'mvex' | 'moof';
}): Buffer {
  const ftyp = mp4Box('ftyp', Buffer.from('isom\x00\x00\x02\x00isommp41', 'latin1'));
  const mvhdVersion = opts.mvhdVersion ?? 0;
  let mvhdBody: Buffer;
  const defaultTimescale = opts.mvhdTimescale ?? 1000;
  const defaultDuration = Number(opts.mvhdDuration ?? (mvhdVersion === 0 ? 5000 : 12400));
  if (mvhdVersion === 0) {
    mvhdBody = Buffer.alloc(20);
    mvhdBody[0] = 0;
    mvhdBody.writeUInt32BE(defaultTimescale, 12);
    mvhdBody.writeUInt32BE(defaultDuration, 16);
  } else {
    mvhdBody = Buffer.alloc(32);
    mvhdBody[0] = 1;
    mvhdBody.writeUInt32BE(defaultTimescale, 20);
    mvhdBody.writeBigUInt64BE(BigInt(opts.mvhdDuration ?? 12400n), 24);
  }
  const mvhdBox = mp4Box('mvhd', mvhdBody);
  const moovChildren: Buffer[] = opts.mvhdAfterTrak ? [] : [mvhdBox];
  const mdhdBody = Buffer.alloc(20);
  mdhdBody[0] = 0;
  const trackTimescale = opts.mdhdTimescale ?? defaultTimescale;
  const trackDuration =
    opts.mdhdDuration ?? (defaultDuration === 0xffffffff ? 5000 : defaultDuration);
  mdhdBody.writeUInt32BE(trackTimescale, 12);
  mdhdBody.writeUInt32BE(trackDuration, 16);
  const mdiaChildren: Buffer[] = [mp4Box('mdhd', mdhdBody)];
  if (!opts.omitStts) {
    const entries = opts.sttsEntries ?? [[1, trackDuration]];
    const sttsBody = Buffer.alloc(8 + entries.length * 8);
    sttsBody.writeUInt32BE(entries.length, 4);
    entries.forEach(([count, delta], index) => {
      sttsBody.writeUInt32BE(count, 8 + index * 8);
      sttsBody.writeUInt32BE(delta, 12 + index * 8);
    });
    const stblChildren = [mp4Box('stts', sttsBody)];
    if (opts.cttsEntries) {
      const cttsVersion = opts.cttsVersion ?? 0;
      const cttsBody = Buffer.alloc(8 + opts.cttsEntries.length * 8);
      cttsBody[0] = cttsVersion;
      cttsBody.writeUInt32BE(opts.cttsEntries.length, 4);
      opts.cttsEntries.forEach(([count, offset], index) => {
        cttsBody.writeUInt32BE(count, 8 + index * 8);
        if (cttsVersion === 1) cttsBody.writeInt32BE(offset, 12 + index * 8);
        else cttsBody.writeUInt32BE(offset, 12 + index * 8);
      });
      stblChildren.push(mp4Box('ctts', cttsBody));
    }
    mdiaChildren.push(mp4Box('minf', mp4Box('stbl', Buffer.concat(stblChildren))));
  }
  const trakChildren: Buffer[] = [mp4Box('mdia', Buffer.concat(mdiaChildren))];
  if (opts.includeEditList) {
    trakChildren.push(mp4Box('edts', mp4Box('elst', Buffer.alloc(16))));
  }
  if (opts.rawEdts) {
    trakChildren.push(mp4Box('edts', opts.rawEdts));
  }
  if (opts.elstEntries) {
    const version = opts.elstVersion ?? 0;
    const entrySize = version === 1 ? 20 : 12;
    const elstBody = Buffer.alloc(8 + opts.elstEntries.length * entrySize);
    elstBody[0] = version;
    elstBody.writeUInt32BE(opts.elstEntries.length, 4);
    opts.elstEntries.forEach((entry, index) => {
      const offset = 8 + index * entrySize;
      if (version === 1) {
        elstBody.writeBigUInt64BE(BigInt(entry.segmentDuration), offset);
        elstBody.writeBigInt64BE(BigInt(entry.mediaTime), offset + 8);
        elstBody.writeInt16BE(entry.rateInt ?? 1, offset + 16);
        elstBody.writeUInt16BE(entry.rateFrac ?? 0, offset + 18);
      } else {
        elstBody.writeUInt32BE(Number(entry.segmentDuration), offset);
        elstBody.writeInt32BE(Number(entry.mediaTime), offset + 4);
        elstBody.writeInt16BE(entry.rateInt ?? 1, offset + 8);
        elstBody.writeUInt16BE(entry.rateFrac ?? 0, offset + 10);
      }
    });
    const elstBox = mp4Box('elst', elstBody);
    trakChildren.push(opts.strayElst ? elstBox : mp4Box('edts', elstBox));
  }
  moovChildren.push(mp4Box('trak', Buffer.concat(trakChildren)));
  if (opts.mvhdAfterTrak) {
    moovChildren.push(mvhdBox);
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
  simpleBlockRelativeTicks?: number;
  simpleBlockFlags?: number;
  blockGroupDurationTicks?: number;
  trackDefaultDurationNs?: number;
  omitBlocks?: boolean;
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
  if (opts.trackDefaultDurationNs !== undefined) {
    const defBuf = Buffer.alloc(8);
    defBuf.writeBigUInt64BE(BigInt(opts.trackDefaultDurationNs), 0);
    const trackEntry = ebmlEl(
      [0xae],
      Buffer.concat([ebmlEl([0xd7], Buffer.from([1])), ebmlEl([0x23, 0xe3, 0x83], defBuf)]),
    );
    segmentChildren.push(ebmlEl([0x16, 0x54, 0xae, 0x6b], trackEntry));
  }
  if (!opts.omitBlocks) {
    const tsBuf = Buffer.alloc(4);
    tsBuf.writeUInt32BE(opts.clusterTimestampTicks ?? 0, 0);
    const clusterChildren = [ebmlEl([0xe7], tsBuf)];
    const blockHeader = Buffer.alloc(5);
    blockHeader[0] = 0x81; // trackNumber = 1 (VINT)
    blockHeader.writeInt16BE(opts.simpleBlockRelativeTicks ?? 0, 1);
    blockHeader[3] = opts.simpleBlockFlags ?? 0x80; // keyframe, no lacing
    blockHeader[4] = 0xaa; // 1 payload byte
    if (opts.blockGroupDurationTicks !== undefined) {
      const bdBuf = Buffer.alloc(4);
      bdBuf.writeUInt32BE(opts.blockGroupDurationTicks, 0);
      clusterChildren.push(
        ebmlEl([0xa0], Buffer.concat([ebmlEl([0xa1], blockHeader), ebmlEl([0x9b], bdBuf)])),
      );
    } else {
      clusterChildren.push(ebmlEl([0xa3], blockHeader));
    }
    segmentChildren.push(ebmlEl([0x1f, 0x43, 0xb6, 0x75], Buffer.concat(clusterChildren)));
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

  it('passes catalog-wide managed-billing validation with zero gaps and zero stale comparison-only disclosures on active adapter routes', () => {
    expect(validateCatalog()).toEqual([]);
    expect(validateManagedBillingCoverage()).toEqual([]);

    const staleDisclosurePattern =
      /remain(?:s)? (?:comparison-only|unpriced|outside flat)|only text-to-(?:video|image)[^.]*has a qualified|require separate(?: qualified)? pricing/i;
    const routesById = new Map(catalog.routes.map((route) => [route.id, route]));
    for (const pricing of listRoutePricing()) {
      const route = routesById.get(pricing.routeId);
      if (!route || route.status === 'retired' || route.adapter === null) continue;
      const texts: string[] = [
        pricing.pricingSource.note ?? '',
        ...(pricing.publishedPricing?.conditions ?? []),
        ...Object.values(pricing.operationPricing ?? {}).flatMap((override) => [
          override?.pricingSource?.note ?? '',
          ...(override?.publishedPricing?.conditions ?? []),
        ]),
      ];
      for (const text of texts) {
        expect(
          text,
          `Stale non-managed disclosure on active adapter route ${pricing.routeId}: "${text}"`,
        ).not.toMatch(staleDisclosurePattern);
      }
    }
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
          const isDocumentedUnsupported =
            (route.modelId === 'xai/grok-imagine-image-2.0' &&
              route.adapter === 'xai' &&
              resolution?.toUpperCase() === '1.5K') ||
            (route.modelId === 'xai/grok-imagine-video-1.5' &&
              operation === 'reference-to-video' &&
              resolution?.toUpperCase() === '1080P');
          if (isDocumentedUnsupported) continue;
          const aspectRatio =
            (route.modelId.startsWith('openai/gpt-image-') && resolution?.toUpperCase() === '4K') ||
            (route.adapter === 'runway' &&
              route.modelId.startsWith('bytedance/seedance-') &&
              operation === 'image-to-video') ||
            (route.adapter === 'pika' &&
              route.modelId === 'meta/muse-video-2' &&
              (operation === 'video-edit' || operation === 'video-extend'))
              ? '16:9'
              : undefined;
          const req = buildCanonicalRequest(route, operation, definition, {
            resolution,
            aspectRatio,
          });
          const parsed = parseGenerationRequest(req);
          const plan = planGeneration(parsed, { executableRouteIds: [route.id] });
          const candidate = plan.candidates.find((c) => c.routeId === route.id)!;
          expect(candidate, `${route.id} (${operation}, ${resolution})`).toBeDefined();
          expect(
            candidate.issues ?? [],
            `Advertised resolution ${resolution ?? 'default'} unexpectedly rejected on ${route.id} (${operation})`,
          ).toEqual([]);
          routeOpValidCount++;
          checked++;

          expect(
            candidate.executable,
            `${route.id} (${operation}, ${resolution}) must be executable on managed billing: ${candidate.reason}`,
          ).toBe(true);
          expect(candidate.reason).toBeNull();
          expect(Number.isSafeInteger(candidate.estimatedCostMicros)).toBe(true);
          expect(candidate.estimatedCostMicros!).toBeGreaterThan(0);
          const candidateReserve =
            plan.candidateReservationMicros?.[route.id] ?? candidate.estimatedCostMicros!;
          expect(Number.isSafeInteger(candidateReserve)).toBe(true);
          expect(candidateReserve).toBeGreaterThanOrEqual(candidate.estimatedCostMicros!);
          expect(plan.selectedRouteId).toBe(route.id);
          expect(plan.reservationMicros).toBe(candidateReserve);

          const estimate = estimateGenerationPricing(parsed, { executableRouteIds: [route.id] });
          expect(estimate).not.toHaveProperty('reservationMicros');
          expect(estimate).not.toHaveProperty('candidateReservationMicros');
          expect(estimate.selectedRouteId).toBe(route.id);
          expect(estimate.lowestEstimatedCostMicros).toBe(candidate.estimatedCostMicros);
          expect(estimate.recommendedMaxCostMicros).toBe(candidateReserve);

          const billsInputVideoSecondsOnAtlas = new Set([
            'kling/kling-4.0',
            'kling/kling-4.0-flash',
            'alibaba/happy-wan',
            'alibaba/happy-wan-prime',
            'alibaba/wan-3.0',
            'alibaba/wan-3.0-prime',
            'minimax/h3',
            'minimax/h3-max',
          ]);
          const hasVideoMediaInput =
            Boolean(parsed.input.sourceVideo) ||
            (parsed.input.references ?? []).some((ref) => ref.type === 'video');
          const atlasSeedanceTokenOnlyFallback =
            route.adapter === 'atlascloud' &&
            route.modelId.startsWith('bytedance/seedance-2.') &&
            (typeof parsed.input.duration !== 'number' ||
              operation === 'video-edit' ||
              Boolean(parsed.input.draftJobId));
          const needsMeasuredSettlement =
            route.modelId === 'bytedance/seed-audio-1.5' ||
            (route.adapter === 'atlascloud' &&
              !route.modelId.startsWith('bytedance/seedance-2.') &&
              (operation === 'video-edit' ||
                (typeof parsed.input.duration !== 'number' &&
                  [
                    'text-to-video',
                    'image-to-video',
                    'reference-to-video',
                    'video-extend',
                  ].includes(operation)) ||
                (billsInputVideoSecondsOnAtlas.has(route.modelId) && hasVideoMediaInput) ||
                (operation === 'video-extend' &&
                  [
                    'xai/grok-imagine-video',
                    'google/gemini-omni-1.1-flash',
                    'google/gemini-omni-1.2-flash',
                  ].includes(route.modelId))));
          if (atlasSeedanceTokenOnlyFallback) {
            expect(
              listedPriceFallbackQuote(route, parsed, deployment),
              `${route.id} (${operation}, ${resolution}) must fail closed without completion_tokens`,
            ).toBeNull();
          } else if (needsMeasuredSettlement) {
            expect(
              listedPriceFallbackQuote(route, parsed, deployment),
              `${route.id} (${operation}, ${resolution}) must fail closed without measured media at settlement`,
            ).toBeNull();
            const measuredFallback = listedPriceFallbackQuote(route, parsed, deployment, {
              inputMedia: {
                sourceVideoDurationSeconds: 5,
                sourceAudioDurationSeconds: 5,
                deliveredOutputCount: 3,
                sourceVideoDimensions: { width: 1280, height: 720 },
                referenceVideoDurationsSeconds: [5],
                deliveredOutputDurationSeconds: 10,
                deliveredOutputVideoDimensions: { width: 1280, height: 720 },
              },
            });
            expect(
              measuredFallback?.amountMicros,
              `measured listedPriceFallbackQuote must succeed for ${route.id} (${operation}, ${resolution})`,
            ).toBeGreaterThan(0);
            expect(measuredFallback!.amountMicros).toBeLessThanOrEqual(candidateReserve);
          } else if (operation === 'code-to-video') {
            // The render service reports every token and GPU second. Without that report the job
            // waits for it: an estimate is no bill.
            expect(listedPriceFallbackQuote(route, parsed, deployment)).toBeNull();
          } else {
            const fallback = listedPriceFallbackQuote(route, parsed, deployment);
            // fal lists two rates for this model. With no bill, we charge the higher one: $0.014
            // where the estimate uses $0.0112.
            const twoRates = route.id === 'fal-undisclosed/bytedance-seedance-2.0-fast';
            expect(
              fallback?.amountMicros,
              `listedPriceFallbackQuote must stay in parity with planGeneration for ${route.id} (${operation}, ${resolution})`,
            ).toBe(
              twoRates ? candidate.estimatedCostMicros! * 1.25 : candidate.estimatedCostMicros,
            );
            expect(fallback!.amountMicros).toBeLessThanOrEqual(candidateReserve);
          }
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
        BYTEPLUS_VOICE_AP_SOUTHEAST_1_API_KEY: 'test-key',
        BYTEPLUS_VOICE_EU_WEST_API_KEY: 'test-key',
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
      storeOutput: async ({ jobId, mediaType }) => ({
        url: `https://outputs.example/${jobId}`,
        mediaType,
        fidelity: 'unverified' as const,
      }),
    });

    const googleAdapter = adapters.find((adapter) => adapter.id === 'google')!;
    expect(googleAdapter).toBeDefined();
    expect(googleAdapter.supportedOperations).toContain('image-upscale');

    for (const ttsAdapterId of [
      'alibaba',
      'byteplus',
      'fal',
      'minimax',
      'pika',
      'replicate',
      'runway',
      'xai',
    ]) {
      const adapter = adapters.find((entry) => entry.id === ttsAdapterId)!;
      expect(adapter, `missing adapter ${ttsAdapterId}`).toBeDefined();
      expect(adapter.supportedOperations).toContain('text-to-speech');
    }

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

    // World sessions (unit: 'session-second') must NEVER over-floor short sessions to maxDurationSeconds
    // when observed active seconds are absent, and must settle exact observed seconds when present.
    const abotWorldRoute = catalog.routes.find((r) => r.modelId === 'alibaba/abot-world-0')!;
    const abotWorldReq = parseGenerationRequest({
      modelId: 'alibaba/abot-world-0',
      operation: 'world-session',
      routeId: abotWorldRoute.id,
      billing: 'managed',
      input: {
        prompt: 'Explore an alpine village at sunrise',
        resolution: '704p',
        maxDurationSeconds: 60,
      },
    });
    expect(publishedTariffQuote(abotWorldRoute, abotWorldReq)).toBeNull();
    const observedWorldQuote = publishedTariffQuote(abotWorldRoute, abotWorldReq, {
      observedQuantity: 10,
    });
    expect(observedWorldQuote?.unit).toBe('session-second');
    expect(observedWorldQuote?.quantity).toBe(10);
    expect(observedWorldQuote?.amountMicros).toBe(abotWorldRoute.rates[0]!.usdMicros * 10);

    // Fixed-tariff non-option-tiered 3D routes (unit: 'model') retain their exact per-model tariff.
    const meshyRigRoute = catalog.routes.find((r) => r.modelId === 'meshy/meshy-rigging')!;
    const meshyRigReq = parseGenerationRequest({
      modelId: 'meshy/meshy-rigging',
      operation: '3d-rig',
      routeId: meshyRigRoute.id,
      billing: 'managed',
      input: { sourceMesh: MESH_ASSET },
    });
    const rigQuote = publishedTariffQuote(meshyRigRoute, meshyRigReq);
    expect(rigQuote?.unit).toBe('model');
    expect(rigQuote?.quantity).toBe(1);
    expect(rigQuote?.amountMicros).toBe(meshyRigRoute.rates[0]!.usdMicros);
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

    // Anti-spoof: ctts composition offset extending presentation timeline past 1s mvhd/mdhd/stts -> returns 9.5s
    const spoofCtts = buildSyntheticMp4({
      mvhdTimescale: 1000,
      mvhdDuration: 1000,
      mdhdTimescale: 1000,
      mdhdDuration: 1000,
      sttsEntries: [[2, 500]],
      cttsEntries: [
        [1, 0],
        [1, 8500],
      ],
    });
    expect(inspectInputVideoDurationSeconds(spoofCtts, 'video/mp4')).toBeCloseTo(9.5, 5);

    // Valid B-frame MP4 with ctts v1 small reorder offset returns exact presentation end (1.033s)
    const validBFrameCtts = buildSyntheticMp4({
      mvhdTimescale: 1000,
      mvhdDuration: 1000,
      mdhdTimescale: 1000,
      mdhdDuration: 1000,
      sttsEntries: [[2, 500]],
      cttsVersion: 1,
      cttsEntries: [
        [1, -33],
        [1, 33],
      ],
    });
    expect(inspectInputVideoDurationSeconds(validBFrameCtts, 'video/mp4')).toBeCloseTo(1.033, 5);

    // Malformed ctts with sample-count mismatch against stts fails closed to null
    const mismatchedCtts = buildSyntheticMp4({
      mvhdTimescale: 1000,
      mvhdDuration: 1000,
      mdhdTimescale: 1000,
      mdhdDuration: 1000,
      sttsEntries: [[2, 500]],
      cttsEntries: [[1, 0]],
    });
    expect(inspectInputVideoDurationSeconds(mismatchedCtts, 'video/mp4')).toBeNull();

    // Fragmented MP4s (mvex / moof), empty/malformed edit lists (edts/elst), or tracks missing stts fail closed to null
    expect(
      inspectInputVideoDurationSeconds(buildSyntheticMp4({ fragmented: 'mvex' }), 'video/mp4'),
    ).toBeNull();
    expect(
      inspectInputVideoDurationSeconds(buildSyntheticMp4({ fragmented: 'moof' }), 'video/mp4'),
    ).toBeNull();
    expect(
      inspectInputVideoDurationSeconds(buildSyntheticMp4({ includeEditList: true }), 'video/mp4'),
    ).toBeNull();
    expect(
      inspectInputVideoDurationSeconds(buildSyntheticMp4({ omitStts: true }), 'video/mp4'),
    ).toBeNull();

    // Standard ffmpeg/iOS edts/elst edit lists (B-frame media_time offset and empty-edit priming)
    // resolve a conservative upper-bound duration instead of failing closed to the route cap.
    const ffmpegBFrameMp4 = buildSyntheticMp4({
      mvhdTimescale: 1000,
      mvhdDuration: 4200,
      mdhdTimescale: 30_000,
      mdhdDuration: 126_000,
      sttsEntries: [[126, 1000]],
      elstEntries: [{ segmentDuration: 4200, mediaTime: 2000, rateInt: 1, rateFrac: 0 }],
    });
    expect(inspectInputVideoDurationSeconds(ffmpegBFrameMp4, 'video/mp4')).toBeCloseTo(4.2, 5);

    // Two-entry elst (empty-edit audio priming delay + media segment) adds both segment durations
    const ffmpegPrimingMp4 = buildSyntheticMp4({
      mvhdTimescale: 1000,
      mvhdDuration: 5000,
      mdhdTimescale: 48_000,
      mdhdDuration: 240_000,
      sttsEntries: [[240, 1000]],
      elstEntries: [
        { segmentDuration: 100, mediaTime: -1, rateInt: 1, rateFrac: 0 },
        { segmentDuration: 5000, mediaTime: 0, rateInt: 1, rateFrac: 0 },
      ],
    });
    expect(inspectInputVideoDurationSeconds(ffmpegPrimingMp4, 'video/mp4')).toBeCloseTo(5.1, 5);

    // Version 1 (64-bit) elst with mvhd appearing AFTER trak still resolves cleanly
    const elstV1AfterTrak = buildSyntheticMp4({
      mvhdVersion: 1,
      mvhdTimescale: 1000,
      mvhdDuration: 8400n,
      mdhdTimescale: 1000,
      mdhdDuration: 8400,
      elstVersion: 1,
      mvhdAfterTrak: true,
      elstEntries: [{ segmentDuration: 8400n, mediaTime: 1000n, rateInt: 1, rateFrac: 0 }],
    });
    expect(inspectInputVideoDurationSeconds(elstV1AfterTrak, 'video/mp4')).toBeCloseTo(8.4, 5);

    // Anti-spoof: repeating elst segments extend the returned conservative upper bound beyond mvhd/stts
    const extendingElstMp4 = buildSyntheticMp4({
      mvhdTimescale: 1000,
      mvhdDuration: 1000,
      mdhdTimescale: 1000,
      mdhdDuration: 1000,
      elstEntries: Array.from({ length: 10 }, () => ({
        segmentDuration: 1000,
        mediaTime: 0,
        rateInt: 1,
        rateFrac: 0,
      })),
    });
    expect(inspectInputVideoDurationSeconds(extendingElstMp4, 'video/mp4')).toBeCloseTo(10.0, 5);

    // Adversarial elst entries (zero/unknown segment duration, non-1x playback rate, invalid media_time,
    // empty edts container, or stray elst outside edts) MUST fail closed to null.
    for (const adversarial of [
      buildSyntheticMp4({ elstEntries: [{ segmentDuration: 0, mediaTime: 0 }] }),
      buildSyntheticMp4({ elstEntries: [{ segmentDuration: 0xffffffff, mediaTime: 0 }] }),
      buildSyntheticMp4({ elstEntries: [{ segmentDuration: 5000, mediaTime: -2 }] }),
      buildSyntheticMp4({ elstEntries: [{ segmentDuration: 5000, mediaTime: 0, rateInt: 0 }] }),
      buildSyntheticMp4({ elstEntries: [{ segmentDuration: 5000, mediaTime: 0, rateInt: 2 }] }),
      buildSyntheticMp4({
        elstEntries: [{ segmentDuration: 5000, mediaTime: 0, rateInt: 1, rateFrac: 32768 }],
      }),
      buildSyntheticMp4({ rawEdts: Buffer.alloc(0) }),
      buildSyntheticMp4({
        elstEntries: [{ segmentDuration: 5000, mediaTime: 0 }],
        strayElst: true,
      }),
    ]) {
      expect(inspectInputVideoDurationSeconds(adversarial, 'video/mp4')).toBeNull();
    }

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

    // Valid WebM Segment -> Info -> Duration = 6.2s with verified SimpleBlock + Track DefaultDuration
    const webm = buildSyntheticWebm({
      timestampScaleNs: 1_000_000,
      durationTicks: 6200,
      clusterTimestampTicks: 0,
      simpleBlockRelativeTicks: 6000,
      trackDefaultDurationNs: 200_000_000, // 0.2s -> ends at 6.2s <= Info.Duration
    });
    expect(inspectInputVideoDurationSeconds(webm, 'video/webm')).toBeCloseTo(6.2, 5);

    // Anti-spoof WebM: SimpleBlock with neither BlockDuration nor Track DefaultDuration fails closed
    const unverifiedWebmEnd = buildSyntheticWebm({
      timestampScaleNs: 1_000_000,
      durationTicks: 6200,
      clusterTimestampTicks: 0,
      simpleBlockRelativeTicks: 6000,
    });
    expect(inspectInputVideoDurationSeconds(unverifiedWebmEnd, 'video/webm')).toBeNull();

    // Anti-spoof WebM: Cluster timestamp >= Info.Duration fails closed to null
    const spoofWebmCluster = buildSyntheticWebm({
      timestampScaleNs: 1_000_000,
      durationTicks: 5000,
      clusterTimestampTicks: 8000,
    });
    expect(inspectInputVideoDurationSeconds(spoofWebmCluster, 'video/webm')).toBeNull();

    // Anti-spoof WebM: Cluster at t=0 with SimpleBlock relativeTimestamp=9s while Info.Duration=1s fails closed
    const spoofWebmBlock = buildSyntheticWebm({
      timestampScaleNs: 1_000_000,
      durationTicks: 1000,
      clusterTimestampTicks: 0,
      simpleBlockRelativeTicks: 9000,
    });
    expect(inspectInputVideoDurationSeconds(spoofWebmBlock, 'video/webm')).toBeNull();

    // Anti-spoof WebM: BlockGroup BlockDuration exceeding Info.Duration fails closed
    const spoofWebmBlockDuration = buildSyntheticWebm({
      timestampScaleNs: 1_000_000,
      durationTicks: 1000,
      clusterTimestampTicks: 0,
      simpleBlockRelativeTicks: 0,
      blockGroupDurationTicks: 9000,
    });
    expect(inspectInputVideoDurationSeconds(spoofWebmBlockDuration, 'video/webm')).toBeNull();

    // Anti-spoof WebM: Track DefaultDuration exceeding Info.Duration fails closed
    const spoofWebmDefaultDuration = buildSyntheticWebm({
      timestampScaleNs: 1_000_000,
      durationTicks: 1000,
      clusterTimestampTicks: 0,
      simpleBlockRelativeTicks: 0,
      trackDefaultDurationNs: 9_000_000_000,
    });
    expect(inspectInputVideoDurationSeconds(spoofWebmDefaultDuration, 'video/webm')).toBeNull();

    // Anti-spoof WebM: laced SimpleBlock (multiple frames without explicit durations) or header-only WebM fails closed
    expect(
      inspectInputVideoDurationSeconds(
        buildSyntheticWebm({
          durationTicks: 5000,
          simpleBlockFlags: 0x82, // Xiph lacing
        }),
        'video/webm',
      ),
    ).toBeNull();
    expect(
      inspectInputVideoDurationSeconds(
        buildSyntheticWebm({ durationTicks: 5000, omitBlocks: true }),
        'video/webm',
      ),
    ).toBeNull();

    // Multi-video elements reserve duration for EVERY video element (never collapsed to 1 clip)
    const kling40 = catalog.routes.find((r) => r.id === 'kling-ap-southeast-1/kling-kling-4.0')!;
    const threeVideoElementsReq = parseGenerationRequest({
      modelId: 'kling/kling-4.0',
      operation: 'reference-to-video',
      routeId: kling40.id,
      billing: 'managed',
      input: {
        prompt: 'Three subjects interact in a sunlit studio.',
        resolution: '720p',
        duration: 3,
        elements: [
          { id: 'CharA', video: VIDEO_ASSET },
          { id: 'CharB', video: VIDEO_ASSET },
          { id: 'CharC', video: VIDEO_ASSET },
        ],
      },
    });
    const klingMultiEl = planGeneration(threeVideoElementsReq, {
      executableRouteIds: [kling40.id],
    });
    expect(klingMultiEl.selectedRouteId).toBe(kling40.id);
    // 3 video elements * 10s = 30s input; 720p with-video rate $0.094/s * (3 + max(30, 3)) = 3,102,000 micros
    expect(klingMultiEl.reservationMicros).toBe(3_102_000);

    // Measured element video durations tighten safely (+1s headroom per clip: 3 * (4 + 1) = 15s input)
    const klingMultiElMeasured = planGeneration(threeVideoElementsReq, {
      executableRouteIds: [kling40.id],
      inputMedia: { elementVideoDurationsSeconds: [4, 4, 4] },
    });
    expect(klingMultiElMeasured.reservationMicros).toBe(94_000 * (3 + 15));

    // Kling 4.0 Flash with 3 video elements is never clamped to its 20s output cap (30s input -> 2,079,000 micros)
    const klingFlash = catalog.routes.find(
      (r) => r.id === 'kling-ap-southeast-1/kling-kling-4.0-flash',
    )!;
    const klingFlashMultiEl = planGeneration(
      parseGenerationRequest({
        modelId: 'kling/kling-4.0-flash',
        operation: 'reference-to-video',
        routeId: klingFlash.id,
        billing: 'managed',
        input: {
          prompt: 'Three subjects interact.',
          resolution: '720p',
          duration: 3,
          elements: [
            { id: 'CharA', video: VIDEO_ASSET },
            { id: 'CharB', video: VIDEO_ASSET },
            { id: 'CharC', video: VIDEO_ASSET },
          ],
        },
      }),
      { executableRouteIds: [klingFlash.id] },
    );
    expect(klingFlashMultiEl.reservationMicros).toBe(63_000 * (3 + 30));

    // Long PDF document edit reserves against Gemini's full 1,048,576-token context ceiling (1,000-page PDF safety)
    const nb3Fal = catalog.routes.find((r) => r.id === 'fal-undisclosed/google-nano-banana-3')!;
    const nb3Google = catalog.routes.find(
      (r) => r.id === 'google-undisclosed/google-nano-banana-3',
    )!;
    const pdfAsset = { assetKey: 'inputs/ws-managed/00000000-0000-4000-8000-000000000009.pdf' };
    const falPdfQuote = planGeneration(
      parseGenerationRequest({
        modelId: 'google/nano-banana-3',
        operation: 'image-edit',
        routeId: nb3Fal.id,
        billing: 'managed',
        input: {
          prompt: 'Render the architectural floorplan from the PDF.',
          resolution: '1K',
          thinkingLevel: 'minimal',
          references: [{ type: 'document', asset: pdfAsset }],
        },
      }),
      { executableRouteIds: [nb3Fal.id] },
    );
    expect(falPdfQuote.selectedRouteId).toBe(nb3Fal.id);
    // 1,048,576 document input tokens * $1.764/1M = 1,849,689+ micros (plus prompt/thought/image output)
    expect(falPdfQuote.reservationMicros!).toBeGreaterThanOrEqual(1_890_000);

    const unpinnedPdfQuote = planGeneration(
      parseGenerationRequest({
        modelId: 'google/nano-banana-3',
        operation: 'image-edit',
        billing: 'managed',
        input: {
          prompt: 'Render the architectural floorplan from the PDF.',
          resolution: '1K',
          thinkingLevel: 'minimal',
          references: [{ type: 'document', asset: pdfAsset }],
        },
      }),
      { executableRouteIds: [nb3Google.id, nb3Fal.id] },
    );
    // Direct Google rejects non-image references; unpinned routing selects fal with full 1M-token PDF ceiling
    expect(unpinnedPdfQuote.selectedRouteId).toBe(nb3Fal.id);
    expect(unpinnedPdfQuote.reservationMicros).toBe(falPdfQuote.reservationMicros);

    // Seedance 2.5 draft finalization reserves enough for drafts that originally used up to 30s of video references
    const falSeedance25 = catalog.routes.find(
      (r) => r.id === 'fal-undisclosed/bytedance-seedance-2.5',
    )!;
    const draftFinalization = planGeneration(
      parseGenerationRequest({
        modelId: 'bytedance/seedance-2.5',
        operation: 'text-to-video',
        routeId: falSeedance25.id,
        billing: 'managed',
        input: {
          prompt: 'Finalize draft.',
          draftJobId: '550e8400-e29b-41d4-a716-446655440000',
          resolution: '1080p',
        },
      }),
      { executableRouteIds: [falSeedance25.id] },
    );
    expect(draftFinalization.selectedRouteId).toBe(falSeedance25.id);
    // Must exceed 30s no-video 1080p bound (because 30s in + 30s out at with-video rate is ~1.2x higher)
    const noVideo30s = planGeneration(
      parseGenerationRequest({
        modelId: 'bytedance/seedance-2.5',
        operation: 'text-to-video',
        routeId: falSeedance25.id,
        billing: 'managed',
        input: { prompt: 'Test.', resolution: '1080p', duration: 30 },
      }),
      { executableRouteIds: [falSeedance25.id] },
    );
    expect(draftFinalization.reservationMicros!).toBeGreaterThan(noVideo30s.reservationMicros!);

    // Single-reference fal FLUX 3 Klein edit without size/aspectRatio reserves 4 MP ($0.036)
    const falKlein = catalog.routes.find((r) => r.id === 'fal-undisclosed/bfl-flux-3-klein')!;
    const kleinEdit = planGeneration(
      parseGenerationRequest({
        modelId: 'bfl/flux-3-klein',
        operation: 'image-edit',
        routeId: falKlein.id,
        billing: 'managed',
        input: {
          prompt: 'Warm studio lighting',
          references: [{ type: 'image', asset: IMAGE_ASSET }],
        },
      }),
      { executableRouteIds: [falKlein.id] },
    );
    expect(kleinEdit.reservationMicros).toBe(36_000);

    // Direct MiniMax H3 Image with exact size and promptExpansion: false still quotes cleanly
    const mmImg = catalog.routes.find((r) => r.id === 'minimax-undisclosed/minimax-h3-image')!;
    const mmSizeNoExp = planGeneration(
      parseGenerationRequest({
        modelId: 'minimax/h3-image',
        operation: 'text-to-image',
        routeId: mmImg.id,
        billing: 'managed',
        input: {
          prompt: 'Minimal ceramic vase',
          size: { width: 1024, height: 1024 },
          promptExpansion: false,
        },
      }),
      { executableRouteIds: [mmImg.id] },
    );
    expect(mmSizeNoExp.selectedRouteId).toBe(mmImg.id);
    expect(mmSizeNoExp.reservationMicros!).toBeGreaterThan(0);

    // Virginia HappyWan Prime uses exact published regional input tariff (76,319 micros/s at 720p, not 76,320)
    const usPrime = catalog.routes.find(
      (r) =>
        r.modelId === 'alibaba/happy-wan-prime' &&
        r.deploymentId === 'alibaba-model-studio-us-east-1',
    )!;
    const usPrimeEdit = planGeneration(
      parseGenerationRequest({
        modelId: 'alibaba/happy-wan-prime',
        operation: 'video-edit',
        routeId: usPrime.id,
        billing: 'managed',
        input: {
          prompt: 'Shift sky to dusk',
          resolution: '720p',
          sourceVideo: VIDEO_ASSET,
        },
      }),
      { executableRouteIds: [usPrime.id], inputMedia: { sourceVideoDurationSeconds: 5 } },
    );
    // 6s output * 127,199 + 6s input * 76,319 = 1,221,108 micros
    expect(usPrimeEdit.reservationMicros).toBe(6 * 127_199 + 6 * 76_319);

    // validateManagedBillingCoverage validates the passed sourceCatalog clone rather than module catalog
    const mutatedCatalog = {
      ...catalog,
      routes: catalog.routes.map((r) =>
        r.id === 'alibaba-model-studio-ap-southeast-1/alibaba-happy-horse-1.1'
          ? { ...r, rates: [] }
          : r,
      ),
    };
    expect(validateManagedBillingCoverage(mutatedCatalog).length).toBeGreaterThan(0);

    // Corrupt / non-video bytes fail closed cleanly
    expect(inspectInputVideoDurationSeconds(Buffer.from([0, 1, 2, 3]), 'video/mp4')).toBeNull();
    expect(inspectInputVideoDurationSeconds(Buffer.from([0, 1, 2, 3]), 'video/webm')).toBeNull();
    expect(inspectInputVideoDurationSeconds(mp4v0, 'image/png')).toBeNull();
  });

  it('executes managed billing over REST (/v1/pricing/estimate, /v1/generations, /v1/world-sessions) and MCP (estimate_cost, generate, world_session_create) for every executable (modelId, operation, resolution)', async () => {
    const activeRouteIds = catalog.routes
      .filter((r) => r.status !== 'retired' && r.adapter !== null)
      .map((r) => r.id);

    // Collect every unique executable (modelId, operation) pair and every advertised resolution across active routes.
    const seenPairs = new Map<
      string,
      {
        route: Route;
        operation: Operation;
        definition: GenerationDefinition;
        resolutions: Map<string, Route>;
      }
    >();
    for (const route of catalog.routes) {
      if (route.status === 'retired' || route.adapter === null) continue;
      for (const operation of route.operations) {
        const definition = getGenerationDefinition(route.modelId, operation);
        if (!definition) continue;
        const key = `${route.modelId}|${operation}`;
        let entry = seenPairs.get(key);
        if (!entry) {
          entry = { route, operation, definition, resolutions: new Map() };
          seenPairs.set(key, entry);
        }
        for (const resolution of routeResolutionsForOperation(route, operation)) {
          if (!entry.resolutions.has(resolution)) {
            entry.resolutions.set(resolution, route);
          }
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
    let worldSessionCounter = 0;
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
      createWorldSession: async ({ workspaceId, input: rawInput }) => {
        const parsed = parseGenerationRequest({ ...rawInput, operation: 'world-session' });
        const plan = planGeneration(parsed, { executableRouteIds: activeRouteIds });
        if (!plan.selectedRouteId || typeof plan.reservationMicros !== 'number') {
          throw new Error(
            `Managed world session rejected for ${parsed.modelId}: ${plan.candidates[0]?.reason}`,
          );
        }
        const selected = catalog.routes.find((r) => r.id === plan.selectedRouteId)!;
        const def = getGenerationDefinition(parsed.modelId, 'world-session')!;
        const sessionCaps = def.capabilities.session!;
        const session: WorldSessionView = {
          id: `00000000-0000-4000-9000-${String(++worldSessionCounter).padStart(12, '0')}`,
          workspaceId,
          modelId: parsed.modelId,
          operation: 'world-session',
          routeId: selected.id,
          deploymentId: selected.deploymentId,
          status: 'creating',
          protocol:
            selected.adapter === 'google' ? 'google-interactions-webrtc' : 'fal-wma-webrtc-proxy',
          maxDurationSeconds:
            parsed.input.maxDurationSeconds ?? sessionCaps.defaultMaxDurationSeconds,
          minBillableSeconds: sessionCaps.minBillableSeconds,
          heartbeatTimeoutSeconds:
            rawInput.heartbeatTimeoutSeconds ?? sessionCaps.defaultHeartbeatTimeoutSeconds,
          creatingExpiresAt: '2026-12-08T19:05:00.000Z',
          activatedAt: null,
          deadlineAt: null,
          lastHeartbeatAt: null,
          endedAt: null,
          closedAt: null,
          settledAt: null,
          endReason: null,
          reservedMicros: plan.reservationMicros,
          settledMicros: null,
          capabilities: sessionCaps,
          input: parsed.input,
          error: null,
          createdAt: '2026-12-08T19:00:00.000Z',
          updatedAt: '2026-12-08T19:00:00.000Z',
        };
        return session;
      },
      signalWorldSession: async () => {
        throw new Error('signalWorldSession not used');
      },
      heartbeatWorldSession: async () => {
        throw new Error('heartbeatWorldSession not used');
      },
      endWorldSession: async () => {
        throw new Error('endWorldSession not used');
      },
      getWorldSession: async () => null,
      lookupWorldSession: async () => null,
      listWorldSessions: async () => ({ items: [], nextCursor: null }),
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
    let targetCount = 0;

    for (const { route, operation, definition, resolutions } of seenPairs.values()) {
      const allowed = new Set<string>([
        ...definition.commonArguments,
        ...definition.modelSpecificArguments,
      ]);
      const targets: Array<{ resolution: string | undefined; sourceRoute: Route }> =
        allowed.has('resolution') && resolutions.size > 0
          ? [...resolutions.entries()].map(([resolution, sourceRoute]) => ({
              resolution,
              sourceRoute,
            }))
          : [{ resolution: undefined, sourceRoute: route }];

      let validTargets = 0;
      for (const { resolution, sourceRoute } of targets) {
        if (
          route.modelId === 'xai/grok-imagine-video-1.5' &&
          operation === 'reference-to-video' &&
          resolution?.toUpperCase() === '1080P'
        ) {
          continue;
        }
        const aspectRatio =
          (route.modelId.startsWith('openai/gpt-image-') && resolution?.toUpperCase() === '4K') ||
          (sourceRoute.adapter === 'runway' &&
            route.modelId.startsWith('bytedance/seedance-') &&
            operation === 'image-to-video')
            ? '16:9'
            : undefined;
        const req = buildCanonicalRequest(sourceRoute, operation, definition, {
          resolution,
          aspectRatio,
        });
        // Drop routeId to also verify automatic cheapest managed route selection across REST & MCP.
        const { routeId: _omitted, ...unpinnedReq } = req;
        const label = `${route.modelId} (${operation}, ${resolution ?? 'default'})`;

        // 1. REST POST /v1/pricing/estimate
        const estRes = await app.inject({
          method: 'POST',
          url: '/v1/pricing/estimate',
          headers: { Authorization: 'Bearer managed-test-token' },
          payload: unpinnedReq,
        });
        expect(estRes.statusCode, `REST estimate failed for ${label}: ${estRes.body}`).toBe(200);
        const estBody = estRes.json() as PricingEstimateResponse;
        expect(estBody.selectedRouteId, `REST estimate unpriced for ${label}`).toBeTruthy();
        expect(estBody).not.toHaveProperty('reservationMicros');
        expect(estBody).not.toHaveProperty('candidateReservationMicros');
        expect(estBody.recommendedMaxCostMicros!).toBeGreaterThan(0);
        expect(estBody.lowestEstimatedCostMicros!).toBeGreaterThan(0);

        // 2. REST execution: POST /v1/world-sessions for world-session (rejecting /v1/generations), POST /v1/generations otherwise
        if (operation === 'world-session') {
          const rejectedGenRes = await app.inject({
            method: 'POST',
            url: '/v1/generations',
            headers: {
              Authorization: 'Bearer managed-test-token',
              'Idempotency-Key': `rest-reject-${targetCount}-${route.modelId.replace(/\//g, '-')}`,
            },
            payload: unpinnedReq,
          });
          expect(
            rejectedGenRes.statusCode,
            `REST /v1/generations must reject world-session for ${label}`,
          ).toBe(400);

          const wsRes = await app.inject({
            method: 'POST',
            url: '/v1/world-sessions',
            headers: {
              Authorization: 'Bearer managed-test-token',
              'Idempotency-Key': `rest-managed-${targetCount}-${route.modelId.replace(/\//g, '-')}-${operation}`,
            },
            payload: unpinnedReq,
          });
          expect(wsRes.statusCode, `REST world-session failed for ${label}: ${wsRes.body}`).toBe(
            201,
          );
          const wsSession = wsRes.json() as WorldSessionView;
          expect(wsSession.reservedMicros).toBe(estBody.recommendedMaxCostMicros);
        } else {
          const genRes = await app.inject({
            method: 'POST',
            url: '/v1/generations',
            headers: {
              Authorization: 'Bearer managed-test-token',
              'Idempotency-Key': `rest-managed-${targetCount}-${route.modelId.replace(/\//g, '-')}-${operation}`,
            },
            payload: unpinnedReq,
          });
          expect(genRes.statusCode, `REST generate failed for ${label}: ${genRes.body}`).toBe(202);
          const genJob = genRes.json() as Job;
          expect(genJob.reservedMicros).toBe(estBody.recommendedMaxCostMicros);
        }

        // 3. MCP estimate_cost
        const mcpEst = await mcpClient.callTool({
          name: 'estimate_cost',
          arguments: unpinnedReq as unknown as Record<string, unknown>,
        });
        expect(
          mcpEst.isError,
          `MCP estimate_cost errored for ${label}: ${JSON.stringify(mcpEst)}`,
        ).not.toBe(true);
        const mcpEstBody = mcpEst.structuredContent as PricingEstimateResponse;
        expect(mcpEstBody.selectedRouteId).toBe(estBody.selectedRouteId);
        expect(mcpEstBody).not.toHaveProperty('reservationMicros');
        expect(mcpEstBody.recommendedMaxCostMicros).toBe(estBody.recommendedMaxCostMicros);

        // 4. MCP execution: world_session_create for world-session, generate otherwise
        if (operation === 'world-session') {
          const { operation: _opOmitted, ...wsArgs } = unpinnedReq;
          const mcpWs = await mcpClient.callTool({
            name: 'world_session_create',
            arguments: {
              ...(wsArgs as unknown as Record<string, unknown>),
              idempotencyKey: `mcp-managed-${targetCount}-${route.modelId.replace(/\//g, '-')}-${operation}`,
            },
          });
          expect(
            mcpWs.isError,
            `MCP world_session_create errored for ${label}: ${JSON.stringify(mcpWs)}`,
          ).not.toBe(true);
          const mcpWsSession = mcpWs.structuredContent as WorldSessionView;
          expect(mcpWsSession.reservedMicros).toBe(estBody.recommendedMaxCostMicros);
        } else {
          const mcpGen = await mcpClient.callTool({
            name: 'generate',
            arguments: {
              ...(unpinnedReq as unknown as Record<string, unknown>),
              idempotencyKey: `mcp-managed-${targetCount}-${route.modelId.replace(/\//g, '-')}-${operation}`,
            },
          });
          expect(
            mcpGen.isError,
            `MCP generate errored for ${label}: ${JSON.stringify(mcpGen)}`,
          ).not.toBe(true);
          const mcpGenJob = mcpGen.structuredContent as Job;
          expect(mcpGenJob.reservedMicros).toBe(estBody.recommendedMaxCostMicros);
        }

        validTargets++;
        targetCount++;
      }

      expect(
        validTargets,
        `No valid resolutions tested for ${route.modelId} (${operation})`,
      ).toBeGreaterThan(0);
      coveredOps.add(operation);
      pairCount++;
    }

    // Confirm all 24 executable operations across the catalog were tested over both REST and MCP.
    expect([...coveredOps].sort()).toEqual([
      '3d-retexture',
      '3d-rig',
      'audio-separation',
      'background-remove',
      'code-to-video',
      'image-edit',
      'image-to-3d',
      'image-to-audio',
      'image-to-video',
      'image-upscale',
      'reference-to-video',
      'text-to-3d',
      'text-to-audio',
      'text-to-dialogue',
      'text-to-image',
      'text-to-speech',
      'text-to-video',
      'video-dubbing',
      'video-edit',
      'video-extend',
      'video-translation',
      'voice-cloning',
      'voice-design',
      'world-session',
    ]);
    expect(pairCount).toBeGreaterThanOrEqual(120);
    expect(targetCount).toBeGreaterThanOrEqual(220);
  }, 120_000);
});
