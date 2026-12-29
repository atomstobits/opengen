import { afterAll, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  boundedManagedRouteQuote,
  catalog,
  estimateGenerationPricing,
  getModel,
  getPreviewModelSeries,
  getSeries,
  planGeneration,
  searchCatalog,
} from '@media-router/catalog';
import type { GenerateInput, GenerationArguments, Job, Operation } from '@media-router/contracts';
import {
  GenerationValidationError,
  getGenerationSchema,
  parseGenerationRequest,
  validateRouteInput,
} from '@media-router/contracts/generation';
import {
  createFalAdapter,
  createKlingAdapter,
  createPikaAdapter,
  createReplicateAdapter,
  createRunwayAdapter,
  Engine,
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
import { computeControlRouteCompatibility } from '../apps/web/app/playground-fields';

const testDir = dirname(fileURLToPath(import.meta.url));
const ossDir = resolve(testDir, '..');
const requireFromTest = createRequire(import.meta.url);
const nodeModulesDir = dirname(dirname(requireFromTest.resolve('react/package.json')));
const tempBundleDir = await mkdtemp(join(nodeModulesDir, '.kling45-preview-'));
const reuseEntry = join(tempBundleDir, 'reuse.cjs');

await build({
  stdin: {
    contents:
      "export { buildDraftFinalizationRequest, buildSeedanceDraftFinalizationRequest, isDraftFinalizable, isSeedanceDraftFinalizable } from './apps/web/app/playground-reuse';",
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

const {
  buildDraftFinalizationRequest,
  buildSeedanceDraftFinalizationRequest,
  isDraftFinalizable,
  isSeedanceDraftFinalizable,
} = requireFromTest(reuseEntry) as Pick<
  typeof import('../apps/web/app/playground-reuse'),
  | 'buildDraftFinalizationRequest'
  | 'buildSeedanceDraftFinalizationRequest'
  | 'isDraftFinalizable'
  | 'isSeedanceDraftFinalizable'
>;

afterAll(async () => {
  await rm(tempBundleDir, { recursive: true, force: true });
});

const MODEL_ID = 'kling/kling-4.5-preview';
const ROUTE_KLING = 'kling-ap-southeast-1/kling-kling-4.5-preview';
const ROUTE_RUNWAY = 'runway-undisclosed/kling-kling-4.5-preview';
const ROUTE_FAL = 'fal-undisclosed/kling-kling-4.5-preview';
const ROUTE_PIKA = 'pika-undisclosed/kling-kling-4.5-preview';
const ROUTE_REPLICATE = 'replicate-undisclosed/kling-kling-4.5-preview';
const ALL_KLING45_ROUTES = [
  ROUTE_KLING,
  ROUTE_RUNWAY,
  ROUTE_FAL,
  ROUTE_PIKA,
  ROUTE_REPLICATE,
] as const;

const IMG_1 = { url: 'https://assets.example.com/start.png' } as const;
const IMG_2 = { url: 'https://assets.example.com/end.png' } as const;
const DRAFT_JOB_ID = '00000000-0000-4000-8000-000000000451';
const UPSTREAM_DRAFT_ID = 'kling45-draft-video-001';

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
  extras: { previousUpstreamId?: string; jobId?: string } = {},
): AdapterContext {
  const { route, deployment } = getRoute(routeId);
  return {
    jobId: extras.jobId ?? '00000000-0000-4000-8000-000000000450',
    route,
    deployment,
    previousUpstreamId: extras.previousUpstreamId,
    input: {
      modelId: MODEL_ID,
      routeId: route.id,
      operation,
      input: {
        ...(args.draftJobId ? {} : { prompt: 'Rain ripples across a quiet stone courtyard.' }),
        ...args,
      },
    },
  };
}

function box(type: string, payload: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + payload.length, 0);
  header.write(type, 4, 4, 'ascii');
  return Buffer.concat([header, payload]);
}

function syntheticMp4(durationSeconds: number, width = 1920, height = 1080): Buffer {
  const mvhd = Buffer.alloc(100);
  mvhd.writeUInt32BE(1000, 12);
  mvhd.writeUInt32BE(Math.round(durationSeconds * 1000), 16);
  const tkhd = Buffer.alloc(84);
  tkhd.writeUInt32BE(width << 16, 76);
  tkhd.writeUInt32BE(height << 16, 80);
  const mdhd = Buffer.alloc(24);
  mdhd.writeUInt32BE(1000, 12);
  mdhd.writeUInt32BE(Math.round(durationSeconds * 1000), 16);
  const hdlr = Buffer.alloc(16);
  hdlr.write('vide', 8, 4, 'ascii');
  const stts = Buffer.alloc(16);
  stts.writeUInt32BE(1, 4);
  stts.writeUInt32BE(Math.round(durationSeconds * 10), 8);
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
    box('mdat', Buffer.from([0x00, 0x00, 0x00, 0x01])),
  ]);
}

describe('Kling 4.5 Preview catalog, series graduation, and aliases', () => {
  it('graduates kling/kling-4.5 to live series and registers all 5 documented routes', () => {
    expect(getPreviewModelSeries('kling/kling-4.5')).toBeUndefined();

    const series = getSeries('kling/kling-4.5');
    expect(series).toBeDefined();
    expect(series?.name).toBe('Kling 4.5');
    expect(series?.modelIds).toEqual([MODEL_ID]);

    const model = getModel(MODEL_ID);
    expect(model).toBeDefined();
    expect(model?.name).toBe('Kling 4.5 Preview');
    expect(model?.authorProviderIds).toEqual(['kling']);

    for (const alias of [
      'kling/kling-v4.5-preview',
      'kling/v4.5-preview',
      'kling-4.5-preview',
      'kwaivgi/kling-v4.5-preview',
    ]) {
      expect(searchCatalog(alias).map((m) => m.id)).toContain(MODEL_ID);
    }

    const routes = catalog.routes.filter((r) => r.modelId === MODEL_ID);
    expect(routes.map((r) => r.id)).toEqual([...ALL_KLING45_ROUTES]);
    for (const route of routes) {
      expect(route.status).toBe('live-verified');
      expect(route.liveVerification).toEqual({
        checkedAt: '2026-12-16',
        operation: 'text-to-video',
        resolution: '480p',
        duration: 3,
      });
      expect(route.source.note).not.toContain('not yet live-verified');
      expect(route.operations).toEqual(['text-to-video', 'image-to-video']);
      expect(route.publishedPricing?.source.checkedAt).toBe('2026-12-22');
    }
  });
});

describe('Kling 4.5 Preview canonical contracts and per-route validation', () => {
  it('enforces resolutions, 3–45s / auto duration, always-on audio, mixed-language prompt budget, and draft rules', () => {
    const t2vSchema = getGenerationSchema(MODEL_ID, 'text-to-video');
    const i2vSchema = getGenerationSchema(MODEL_ID, 'image-to-video');
    expect(t2vSchema).toBeDefined();
    expect(i2vSchema).toBeDefined();
    expect(getGenerationSchema(MODEL_ID, 'reference-to-video')).toBeUndefined();

    const parsed = parseGenerationRequest({
      modelId: MODEL_ID,
      operation: 'text-to-video',
      input: { prompt: 'Sunset over harbor', duration: 'auto', resolution: '480p', draft: true },
    });
    expect(parsed.input.resolution).toBe('480p');
    expect(parsed.input.duration).toBe('auto');
    expect(parsed.input.draft).toBe(true);

    // Unsupported resolution, duration bounds, audio: false, and invalid draft combinations are rejected
    for (const badInput of [
      { prompt: 'Test', resolution: '720p', duration: 5 },
      { prompt: 'Test', resolution: '4K', duration: 5 },
      { prompt: 'Test', resolution: '1080p', duration: 2 },
      { prompt: 'Test', resolution: '1080p', duration: 46 },
      { prompt: 'Test', resolution: '1080p', duration: 5, audio: false },
      { prompt: 'Test', resolution: '1080p', duration: 5, draft: true },
      { prompt: 'Test', duration: 5, draft: true },
      { draftJobId: DRAFT_JOB_ID, resolution: '480p' },
      { draftJobId: DRAFT_JOB_ID, resolution: '1080p', prompt: 'Should fail' },
      { draftJobId: DRAFT_JOB_ID, resolution: '1080p', aspectRatio: '16:9' },
      { draftJobId: DRAFT_JOB_ID, resolution: '1080p', duration: 5 },
      { draftJobId: DRAFT_JOB_ID, resolution: '1080p', draft: true },
      { draftJobId: DRAFT_JOB_ID, resolution: '1080p', draft: false },
    ]) {
      expect(() =>
        parseGenerationRequest({
          modelId: MODEL_ID,
          operation: 'text-to-video',
          input: badInput as GenerateInput['input'],
        }),
      ).toThrow(GenerationValidationError);
    }

    // Cannot combine previousJobId and input.draftJobId
    expect(() =>
      parseGenerationRequest({
        modelId: MODEL_ID,
        operation: 'text-to-video',
        previousJobId: DRAFT_JOB_ID,
        input: { draftJobId: DRAFT_JOB_ID, resolution: '1080p' },
      }),
    ).toThrow(GenerationValidationError);

    // Generated JSON Schema agrees with parser on draft:true (requires 480p) and draftJobId (forbids prompt & draft)
    const ajv = new Ajv2020({ strict: false });
    addFormats(ajv);
    const validateT2v = ajv.compile(t2vSchema!);
    expect(validateT2v({ prompt: 'Draft', resolution: '480p', duration: 5, draft: true })).toBe(
      true,
    );
    expect(validateT2v({ prompt: 'Draft', duration: 5, draft: true })).toBe(false);
    expect(validateT2v({ draftJobId: DRAFT_JOB_ID, resolution: '1080p' })).toBe(true);
    expect(validateT2v({ draftJobId: DRAFT_JOB_ID, resolution: '1080p', prompt: 'New' })).toBe(
      false,
    );
    expect(validateT2v({ draftJobId: DRAFT_JOB_ID, resolution: '1080p', draft: false })).toBe(
      false,
    );
    expect(validateT2v({ prompt: 'Audio ok', resolution: '1080p', duration: 5, audio: true })).toBe(
      true,
    );
    expect(
      validateT2v({ prompt: 'Audio off', resolution: '1080p', duration: 5, audio: false }),
    ).toBe(false);
    expect(validateT2v({ prompt: 'Count 1', resolution: '1080p', duration: 5, count: 1 })).toBe(
      true,
    );
    expect(validateT2v({ prompt: 'Count 2', resolution: '1080p', duration: 5, count: 2 })).toBe(
      false,
    );

    // Exact mixed-language prompt formula: E/52,000 + N/22,000 <= 1
    expect(() =>
      parseGenerationRequest({
        modelId: MODEL_ID,
        operation: 'text-to-video',
        input: { prompt: 'a'.repeat(52_000), duration: 5, resolution: '1080p' },
      }),
    ).not.toThrow();
    expect(() =>
      parseGenerationRequest({
        modelId: MODEL_ID,
        operation: 'text-to-video',
        input: { prompt: 'a'.repeat(52_001), duration: 5, resolution: '1080p' },
      }),
    ).toThrow(GenerationValidationError);
    expect(() =>
      parseGenerationRequest({
        modelId: MODEL_ID,
        operation: 'text-to-video',
        input: { prompt: '镜'.repeat(22_000), duration: 5, resolution: '1080p' },
      }),
    ).not.toThrow();
    expect(() =>
      parseGenerationRequest({
        modelId: MODEL_ID,
        operation: 'text-to-video',
        input: { prompt: '镜'.repeat(22_001), duration: 5, resolution: '1080p' },
      }),
    ).toThrow(GenerationValidationError);
    // The limit in the message is the one for this mix of characters.
    const refusedPrompt = (prompt: string) => {
      try {
        parseGenerationRequest({
          modelId: MODEL_ID,
          operation: 'text-to-video',
          input: { prompt, duration: 5, resolution: '1080p' },
        });
      } catch (error) {
        return (error as GenerationValidationError).issues[0];
      }
      return undefined;
    };
    expect(refusedPrompt('a'.repeat(52_001))).toMatchObject({ limit: 52_000, received: 52_001 });
    expect(refusedPrompt('镜'.repeat(22_001))).toMatchObject({ limit: 22_000, received: 22_001 });
    // An emoji is one character, not two.
    expect(refusedPrompt('🎬'.repeat(22_001))).toMatchObject({ limit: 22_000, received: 22_001 });
    for (const prompt of ['🎬'.repeat(27_000), '镜'.repeat(53_000)])
      expect(refusedPrompt(prompt)).toMatchObject({
        limit: 22_000,
        received: [...prompt].length,
      });
    const mixed = refusedPrompt('a'.repeat(30_000) + '镜'.repeat(15_000))!;
    expect(mixed.received).toBe(45_000);
    expect(mixed.limit).toBe(35_750);
    expect(refusedPrompt('aa镜'.repeat(Math.floor(35_750 / 3)))).toBeUndefined();
    expect(() =>
      parseGenerationRequest({
        modelId: MODEL_ID,
        operation: 'text-to-video',
        input: {
          prompt: 'a'.repeat(26_000) + '镜'.repeat(11_000),
          duration: 5,
          resolution: '1080p',
        },
      }),
    ).not.toThrow();
    expect(() =>
      parseGenerationRequest({
        modelId: MODEL_ID,
        operation: 'text-to-video',
        input: {
          prompt: 'a'.repeat(26_001) + '镜'.repeat(11_000),
          duration: 5,
          resolution: '1080p',
        },
      }),
    ).toThrow(GenerationValidationError);

    // Draft finalization parses cleanly with 1080p or omitted resolution
    const finalized = parseGenerationRequest({
      modelId: MODEL_ID,
      operation: 'text-to-video',
      input: { draftJobId: DRAFT_JOB_ID },
    });
    expect(finalized.input.draftJobId).toBe(DRAFT_JOB_ID);
    expect(finalized.input.resolution).toBe('1080p');
  });

  it('enforces provider-specific constraints across Kling AI, Runway, fal, Pika, and Replicate', () => {
    const check = (routeId: string, operation: Operation, input: GenerateInput['input']) => {
      const { route } = getRoute(routeId);
      return validateRouteInput(
        parseGenerationRequest({ modelId: MODEL_ID, routeId, operation, input }),
        route,
      );
    };

    // duration: 'auto' allowed on Kling AI, fal, Runway; rejected on Pika & Replicate
    for (const id of [ROUTE_KLING, ROUTE_FAL, ROUTE_RUNWAY]) {
      expect(
        check(id, 'text-to-video', { prompt: 'Test', duration: 'auto', resolution: '480p' }),
      ).toEqual([]);
    }
    for (const id of [ROUTE_PIKA, ROUTE_REPLICATE]) {
      expect(
        check(id, 'text-to-video', { prompt: 'Test', duration: 'auto', resolution: '480p' }).length,
      ).toBeGreaterThan(0);
    }

    // aspectRatio: 'auto' allowed on Kling AI, fal, Runway; rejected on Pika & Replicate
    for (const id of [ROUTE_KLING, ROUTE_FAL, ROUTE_RUNWAY]) {
      expect(
        check(id, 'text-to-video', {
          prompt: 'Test',
          duration: 5,
          resolution: '1080p',
          aspectRatio: 'auto',
        }),
      ).toEqual([]);
    }
    expect(
      check(ROUTE_PIKA, 'text-to-video', {
        prompt: 'Test',
        duration: 5,
        resolution: '1080p',
        aspectRatio: 'auto',
      }).length,
    ).toBeGreaterThan(0);
    // Replicate only accepts 16:9, 9:16, 1:1, 21:9
    expect(
      check(ROUTE_REPLICATE, 'text-to-video', {
        prompt: 'Test',
        duration: 5,
        resolution: '1080p',
        aspectRatio: '21:9',
      }),
    ).toEqual([]);
    expect(
      check(ROUTE_REPLICATE, 'text-to-video', {
        prompt: 'Test',
        duration: 5,
        resolution: '1080p',
        aspectRatio: '4:3',
      }).length,
    ).toBeGreaterThan(0);

    // watermark allowed on Kling AI & Pika; rejected on fal, Runway, Replicate
    for (const id of [ROUTE_KLING, ROUTE_PIKA]) {
      expect(
        check(id, 'text-to-video', {
          prompt: 'Test',
          duration: 5,
          resolution: '1080p',
          watermark: false,
        }),
      ).toEqual([]);
    }
    for (const id of [ROUTE_FAL, ROUTE_RUNWAY, ROUTE_REPLICATE]) {
      expect(
        check(id, 'text-to-video', {
          prompt: 'Test',
          duration: 5,
          resolution: '1080p',
          watermark: false,
        }).length,
      ).toBeGreaterThan(0);
    }

    // Standalone lastFrame & omitted i2v prompt allowed on fal, Pika, Runway; rejected on Kling AI & Replicate
    for (const id of [ROUTE_FAL, ROUTE_PIKA, ROUTE_RUNWAY]) {
      for (const input of [{ lastFrame: IMG_2, prompt: 'Test' }, { firstFrame: IMG_1 }]) {
        expect(check(id, 'image-to-video', { ...input, duration: 5, resolution: '1080p' })).toEqual(
          [],
        );
      }
    }
    for (const id of [ROUTE_KLING, ROUTE_REPLICATE]) {
      expect(
        check(id, 'image-to-video', {
          lastFrame: IMG_2,
          prompt: 'Test',
          duration: 5,
          resolution: '1080p',
        }).length,
      ).toBeGreaterThan(0);
      expect(
        check(id, 'image-to-video', { firstFrame: IMG_1, duration: 5, resolution: '1080p' }).length,
      ).toBeGreaterThan(0);
      expect(
        check(id, 'image-to-video', {
          firstFrame: IMG_1,
          prompt: 'Test',
          duration: 5,
          resolution: '1080p',
        }),
      ).toEqual([]);
    }

    // Draft & draftJobId allowed on Kling AI, fal, Pika, Runway; rejected on Replicate
    for (const id of [ROUTE_KLING, ROUTE_FAL, ROUTE_PIKA, ROUTE_RUNWAY]) {
      expect(
        check(id, 'text-to-video', {
          prompt: 'Test',
          duration: 5,
          resolution: '480p',
          draft: true,
        }),
      ).toEqual([]);
      expect(check(id, 'text-to-video', { draftJobId: DRAFT_JOB_ID, resolution: '1080p' })).toEqual(
        [],
      );
    }
    expect(
      check(ROUTE_REPLICATE, 'text-to-video', {
        prompt: 'Test',
        duration: 5,
        resolution: '480p',
        draft: true,
      }).length,
    ).toBeGreaterThan(0);
    expect(
      check(ROUTE_REPLICATE, 'text-to-video', { draftJobId: DRAFT_JOB_ID, resolution: '1080p' })
        .length,
    ).toBeGreaterThan(0);
  });
});

describe('Kling 4.5 Preview managed pricing, Runway whole-credit rounding, and settlement guards', () => {
  it('computes exact managed quotes across all 5 routes, auto-duration bounds, and draft finalization', () => {
    for (const routeId of [ROUTE_KLING, ROUTE_FAL, ROUTE_PIKA, ROUTE_REPLICATE]) {
      const expected480PerSec = routeId === ROUTE_REPLICATE ? 49_000 : 66_000;
      const expected1080PerSec = routeId === ROUTE_REPLICATE ? 197_000 : 246_000;
      const req480 = parseGenerationRequest({
        modelId: MODEL_ID,
        routeId,
        operation: 'text-to-video',
        billing: 'managed',
        input: { prompt: 'Harbor fog', resolution: '480p', duration: 5 },
      });
      const plan480 = planGeneration(req480, { executableRouteIds: [routeId] });
      const est480 = estimateGenerationPricing(req480, { executableRouteIds: [routeId] });
      expect(est480.lowestEstimatedCostMicros).toBe(5 * expected480PerSec);
      expect(plan480.reservationMicros).toBe(5 * expected480PerSec);

      const req1080 = parseGenerationRequest({
        modelId: MODEL_ID,
        routeId,
        operation: 'image-to-video',
        billing: 'managed',
        input: { prompt: 'Harbor fog', firstFrame: IMG_1, resolution: '1080p', duration: 10 },
      });
      const plan1080 = planGeneration(req1080, { executableRouteIds: [routeId] });
      const est1080 = estimateGenerationPricing(req1080, { executableRouteIds: [routeId] });
      expect(est1080.lowestEstimatedCostMicros).toBe(10 * expected1080PerSec);
      expect(plan1080.reservationMicros).toBe(10 * expected1080PerSec);
    }

    // Kling AI auto duration holds 45s cap and settles at delivered duration
    const { route: klingRoute } = getRoute(ROUTE_KLING);
    const klingAuto = boundedManagedRouteQuote(
      klingRoute,
      parseGenerationRequest({
        modelId: MODEL_ID,
        routeId: ROUTE_KLING,
        operation: 'text-to-video',
        billing: 'managed',
        input: { prompt: 'Auto clip', resolution: '480p', duration: 'auto' },
      }),
    )!;
    expect(klingAuto.reservationMicros ?? klingAuto.estimatedCostMicros).toBe(2_970_000); // 45s * $0.066
    const klingAutoDelivered = boundedManagedRouteQuote(
      klingRoute,
      parseGenerationRequest({
        modelId: MODEL_ID,
        routeId: ROUTE_KLING,
        operation: 'text-to-video',
        billing: 'managed',
        input: { prompt: 'Auto clip', resolution: '480p', duration: 'auto' },
      }),
      { inputMedia: { deliveredOutputDurationSeconds: 8 } },
    )!;
    expect(klingAutoDelivered.estimatedCostMicros).toBe(528_000); // 8s * $0.066

    // Draft finalization: 45s ceiling without draft hint, exact duration with hint
    const klingDraftUnprobed = boundedManagedRouteQuote(
      klingRoute,
      parseGenerationRequest({
        modelId: MODEL_ID,
        routeId: ROUTE_KLING,
        operation: 'text-to-video',
        billing: 'managed',
        input: { draftJobId: DRAFT_JOB_ID, resolution: '1080p' },
      }),
    )!;
    expect(klingDraftUnprobed.reservationMicros ?? klingDraftUnprobed.estimatedCostMicros).toBe(
      11_070_000,
    ); // 45s * $0.246
    const klingDraftKnown = boundedManagedRouteQuote(
      klingRoute,
      parseGenerationRequest({
        modelId: MODEL_ID,
        routeId: ROUTE_KLING,
        operation: 'text-to-video',
        billing: 'managed',
        input: { draftJobId: DRAFT_JOB_ID, resolution: '1080p' },
      }),
      { inputMedia: { draftOutputDurationSeconds: 10 } },
    )!;
    expect(klingDraftKnown.estimatedCostMicros).toBe(2_460_000); // 10s * $0.246

    // Runway whole-credit rounding: max(20, ceil(6.6*s)) @ 480p, max(74, ceil(24.6*s)) @ 1080p
    const runwayCases: Array<[string, number, number]> = [
      ['480p', 3, 200_000], // ceil(19.8) = 20 credits
      ['480p', 5, 330_000], // ceil(33.0) = 33 credits
      ['480p', 7, 470_000], // ceil(46.2) = 47 credits
      ['1080p', 3, 740_000], // ceil(73.8) = 74 credits
      ['1080p', 5, 1_230_000], // ceil(123.0) = 123 credits
      ['1080p', 45, 11_070_000], // ceil(1107.0) = 1107 credits
    ];
    for (const [resolution, duration, expectedMicros] of runwayCases) {
      const req = parseGenerationRequest({
        modelId: MODEL_ID,
        routeId: ROUTE_RUNWAY,
        operation: 'text-to-video',
        billing: 'managed',
        input: { prompt: 'Runway clip', resolution, duration },
      });
      const q = planGeneration(req, { executableRouteIds: [ROUTE_RUNWAY] });
      const est = estimateGenerationPricing(req, { executableRouteIds: [ROUTE_RUNWAY] });
      const { route: runwayRoute, deployment: runwayDep } = getRoute(ROUTE_RUNWAY);
      expect(est.lowestEstimatedCostMicros).toBe(expectedMicros);
      expect(q.reservationMicros).toBe(expectedMicros);
      expect(publishedTariffQuote(runwayRoute, req)).toBeNull();
      expect(listedPriceFallbackQuote(runwayRoute, req, runwayDep)?.amountMicros).toBe(
        expectedMicros,
      );
      const opaque = opaquePublishedTariffQuote(runwayRoute, req);
      expect(opaque).not.toBeNull();
      expect(opaque!.amountMicros).toBe(expectedMicros);
      expect(opaque!.unitRateMicros * opaque!.quantity).toBe(expectedMicros);
    }

    // opaquePublishedTariffQuote requires measured duration for Runway/fal auto-duration and draftJobId
    for (const opRouteId of [ROUTE_RUNWAY, ROUTE_FAL]) {
      const { route } = getRoute(opRouteId);
      const autoReq = parseGenerationRequest({
        modelId: MODEL_ID,
        routeId: opRouteId,
        operation: 'text-to-video',
        billing: 'managed',
        input: { prompt: 'Opaque auto', resolution: '1080p', duration: 'auto' },
      });
      expect(opaquePublishedTariffQuote(route, autoReq)).toBeNull();
      const autoQuoted = opaquePublishedTariffQuote(route, autoReq, {
        inputMedia: { deliveredOutputDurationSeconds: 6.1 },
      })!;
      expect(autoQuoted.amountMicros).toBe(opRouteId === ROUTE_RUNWAY ? 1_510_000 : 1_476_000);
      expect(autoQuoted.unitRateMicros * autoQuoted.quantity).toBe(autoQuoted.amountMicros);

      const draftReq = parseGenerationRequest({
        modelId: MODEL_ID,
        routeId: opRouteId,
        operation: 'text-to-video',
        billing: 'managed',
        input: { draftJobId: DRAFT_JOB_ID, resolution: '1080p' },
      });
      expect(opaquePublishedTariffQuote(route, draftReq)).toBeNull();
      const draftQuoted = opaquePublishedTariffQuote(route, draftReq, {
        inputMedia: { draftOutputDurationSeconds: 6.1 },
      })!;
      expect(draftQuoted.amountMicros).toBe(opRouteId === ROUTE_RUNWAY ? 1_510_000 : 1_476_000);
      expect(draftQuoted.unitRateMicros * draftQuoted.quantity).toBe(draftQuoted.amountMicros);
    }

    // Kling AI & fal round measured fractional durations to nearest whole second (recovering integer target
    // duration despite AAC/container padding) on both auto-duration and draft finalization.
    for (const nonRwId of [ROUTE_KLING, ROUTE_FAL]) {
      const { route, deployment } = getRoute(nonRwId);
      const autoReq = parseGenerationRequest({
        modelId: MODEL_ID,
        routeId: nonRwId,
        operation: 'text-to-video',
        billing: 'managed',
        input: { prompt: 'Auto clip', resolution: '1080p', duration: 'auto' },
      });
      expect(
        listedPriceFallbackQuote(route, autoReq, deployment, {
          inputMedia: { deliveredOutputDurationSeconds: 6.1 },
        })?.amountMicros,
      ).toBe(1_476_000); // round(6.1) = 6s * $0.246
      expect(
        listedPriceFallbackQuote(route, autoReq, deployment, {
          inputMedia: { deliveredOutputDurationSeconds: 6.6 },
        })?.amountMicros,
      ).toBe(1_722_000); // round(6.6) = 7s * $0.246
      const draftReq = parseGenerationRequest({
        modelId: MODEL_ID,
        routeId: nonRwId,
        operation: 'text-to-video',
        billing: 'managed',
        input: { draftJobId: DRAFT_JOB_ID, resolution: '1080p' },
      });
      expect(
        listedPriceFallbackQuote(route, draftReq, deployment, {
          inputMedia: { draftOutputDurationSeconds: 6.1 },
        })?.amountMicros,
      ).toBe(1_476_000); // round(6.1) = 6s * $0.246
    }

    // Every variable-duration Kling 4.5 Preview route (Kling AI, fal, Pika, Runway) must refuse
    // listed-price settlement when measured duration is missing, rather than charging the 45s cap.
    for (const autoRouteId of [ROUTE_KLING, ROUTE_FAL, ROUTE_RUNWAY]) {
      const { route, deployment } = getRoute(autoRouteId);
      const autoReq = parseGenerationRequest({
        modelId: MODEL_ID,
        routeId: autoRouteId,
        operation: 'text-to-video',
        billing: 'managed',
        input: { prompt: 'Auto clip', resolution: '1080p', duration: 'auto' },
      });
      expect(listedPriceFallbackQuote(route, autoReq, deployment)).toBeNull();
      expect(
        listedPriceFallbackQuote(route, autoReq, deployment, {
          inputMedia: { deliveredOutputDurationSeconds: 8 },
        })?.amountMicros,
      ).toBe(autoRouteId === ROUTE_RUNWAY ? 1_970_000 : 1_968_000);
    }

    // Runway fractional delivered duration applies ceil(24.6 * d) directly without pre-rounding d to whole seconds
    const { route: rwRoute, deployment: rwDep } = getRoute(ROUTE_RUNWAY);
    expect(
      listedPriceFallbackQuote(
        rwRoute,
        parseGenerationRequest({
          modelId: MODEL_ID,
          routeId: ROUTE_RUNWAY,
          operation: 'text-to-video',
          billing: 'managed',
          input: { prompt: 'Fractional auto', resolution: '1080p', duration: 'auto' },
        }),
        rwDep,
        { inputMedia: { deliveredOutputDurationSeconds: 6.1 } },
      )?.amountMicros,
    ).toBe(1_510_000); // ceil(24.6 * 6.1) = 151 credits = $1.51

    for (const draftRouteId of [ROUTE_KLING, ROUTE_FAL, ROUTE_PIKA, ROUTE_RUNWAY]) {
      const { route, deployment } = getRoute(draftRouteId);
      const draftReq = parseGenerationRequest({
        modelId: MODEL_ID,
        routeId: draftRouteId,
        operation: 'text-to-video',
        billing: 'managed',
        input: { draftJobId: DRAFT_JOB_ID, resolution: '1080p' },
      });
      expect(listedPriceFallbackQuote(route, draftReq, deployment)).toBeNull();
      expect(
        listedPriceFallbackQuote(route, draftReq, deployment, {
          inputMedia: { draftOutputDurationSeconds: 5 },
        })?.amountMicros,
      ).toBe(1_230_000);
    }
  });
});

describe('Kling 4.5 Preview wire contracts across all 5 provider adapters', () => {
  it('submits, polls 480p draft IDs, and finalizes drafts on Kling AI official adapter', async () => {
    const calls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
    const adapter = createKlingAdapter({
      env: { KLING_API_KEY: 'kling-api-test' },
      fetch: async (url, init) => {
        const body = init?.body
          ? (JSON.parse(String(init.body)) as Record<string, unknown>)
          : undefined;
        calls.push({ url: String(url), method: init?.method ?? 'GET', body });
        if (String(url).includes('/tasks?task_ids=')) {
          return jsonResponse({
            code: 0,
            data: [
              {
                id: 'kling-task-1',
                status: 'succeeded',
                usage: { output_duration: 5 },
                outputs: [
                  {
                    type: 'video',
                    id: UPSTREAM_DRAFT_ID,
                    url: 'https://cdn.klingai.com/out.mp4',
                  },
                ],
              },
            ],
          });
        }
        return jsonResponse({ code: 0, data: { id: 'kling-task-1' } });
      },
    });

    // t2v 480p auto duration & adaptive ratio + watermark
    const t2vCtx = adapterContext(ROUTE_KLING, 'text-to-video', {
      resolution: '480p',
      duration: 'auto',
      aspectRatio: 'auto',
      watermark: false,
    });
    expect(adapter.preflight?.(t2vCtx)).toBeNull();
    const sub1 = await adapter.submit(t2vCtx);
    expect(sub1.upstreamId).toBe('kling-task-1');
    expect(calls[0]!.url).toBe('https://api-singapore.klingai.com/text-to-video/kling-4.5-preview');
    expect(calls[0]!.body).toMatchObject({
      settings: { resolution: '480p', aspect_ratio: 'adaptive' },
      options: { watermark_info: { enabled: false } },
    });
    expect((calls[0]!.body!.settings as Record<string, unknown>).duration).toBeUndefined();

    // poll on 480p captures outputs[0].id as providerDraftId
    const polledDraft = await adapter.poll({ ...t2vCtx, upstreamId: 'kling-task-1' });
    expect(polledDraft.status).toBe('succeeded');
    expect(polledDraft.providerDraftId).toBe(UPSTREAM_DRAFT_ID);

    // poll on 1080p does NOT set providerDraftId
    const t2v1080Ctx = adapterContext(ROUTE_KLING, 'text-to-video', {
      resolution: '1080p',
      duration: 5,
    });
    const polled1080 = await adapter.poll({ ...t2v1080Ctx, upstreamId: 'kling-task-1' });
    expect(polled1080.providerDraftId).toBeUndefined();

    // i2v uses image_1 / image_2 input IDs
    const i2vCtx = adapterContext(ROUTE_KLING, 'image-to-video', {
      firstFrame: IMG_1,
      lastFrame: IMG_2,
      resolution: '1080p',
      duration: 8,
    });
    await adapter.submit(i2vCtx);
    expect(calls[3]!.url).toBe(
      'https://api-singapore.klingai.com/image-to-video/kling-4.5-preview',
    );
    expect(calls[3]!.body).toMatchObject({
      contents: [
        { type: 'prompt', text: 'Rain ripples across a quiet stone courtyard.' },
        { type: 'first_frame', url: IMG_1.url, id: 'image_1' },
        { type: 'last_frame', url: IMG_2.url, id: 'image_2' },
      ],
      settings: { resolution: '1080p', duration: 8 },
    });

    // draft finalization calls /draft-to-video/kling-4.5-preview with draft_id
    const draftCtx = adapterContext(
      ROUTE_KLING,
      'text-to-video',
      { draftJobId: DRAFT_JOB_ID, resolution: '1080p', watermark: false },
      { previousUpstreamId: UPSTREAM_DRAFT_ID },
    );
    await adapter.submit(draftCtx);
    expect(calls[4]!.url).toBe(
      'https://api-singapore.klingai.com/draft-to-video/kling-4.5-preview',
    );
    expect(calls[4]!.body).toMatchObject({
      draft_id: UPSTREAM_DRAFT_ID,
      settings: { resolution: '1080p' },
      options: { watermark_info: { enabled: false } },
    });
  });

  it('submits, polls draft_id, and finalizes drafts on fal adapter', async () => {
    const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    const adapter = createFalAdapter({
      env: { FAL_KEY: 'fal-test' },
      fetch: async (url, init) => {
        const body = init?.body
          ? (JSON.parse(String(init.body)) as Record<string, unknown>)
          : undefined;
        calls.push({ url: String(url), body });
        if (String(url).endsWith('/status')) return jsonResponse({ status: 'COMPLETED' });
        if (String(url).includes('/requests/')) {
          return jsonResponse({
            video: { url: 'https://v3.fal.media/out.mp4' },
            draft_id: UPSTREAM_DRAFT_ID,
          });
        }
        return jsonResponse({ request_id: 'fal-req-1' });
      },
    });

    const t2vCtx = adapterContext(ROUTE_FAL, 'text-to-video', {
      resolution: '480p',
      duration: 'auto',
      aspectRatio: 'auto',
    });
    expect(adapter.preflight?.(t2vCtx)).toBeNull();
    await adapter.submit(t2vCtx);
    expect(calls[0]!.url).toBe('https://queue.fal.run/kling/v4.5-preview/text-to-video');
    expect(calls[0]!.body).toMatchObject({
      resolution: '480p',
      duration: null,
      aspect_ratio: 'auto',
    });

    const polled = await adapter.poll({ ...t2vCtx, upstreamId: 'fal-req-1' });
    expect(polled.status).toBe('succeeded');
    expect(polled.providerDraftId).toBe(UPSTREAM_DRAFT_ID);

    // i2v standalone lastFrame with omitted prompt
    const i2vCtx = adapterContext(ROUTE_FAL, 'image-to-video', {
      prompt: undefined,
      lastFrame: IMG_2,
      resolution: '1080p',
      duration: 6,
    });
    expect(adapter.preflight?.(i2vCtx)).toBeNull();
    await adapter.submit(i2vCtx);
    expect(calls[3]!.url).toBe('https://queue.fal.run/kling/v4.5-preview/image-to-video');
    expect(calls[3]!.body).toMatchObject({
      end_image_url: IMG_2.url,
      resolution: '1080p',
      duration: 6,
    });
    expect(calls[3]!.body!.start_image_url).toBeUndefined();

    // draft finalization routes to /draft-to-video
    const draftCtx = adapterContext(
      ROUTE_FAL,
      'text-to-video',
      { draftJobId: DRAFT_JOB_ID, resolution: '1080p' },
      { previousUpstreamId: UPSTREAM_DRAFT_ID },
    );
    await adapter.submit(draftCtx);
    expect(calls[4]!.url).toBe('https://queue.fal.run/kling/v4.5-preview/draft-to-video');
    expect(calls[4]!.body).toEqual({ draft_id: UPSTREAM_DRAFT_ID });
  });

  it('submits, polls 480p draft job IDs, and finalizes drafts on Pika adapter', async () => {
    const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    const adapter = createPikaAdapter({
      env: { PIKA_API_KEY: 'pika-test' },
      fetch: async (url, init) => {
        const body = init?.body
          ? (JSON.parse(String(init.body)) as Record<string, unknown>)
          : undefined;
        calls.push({ url: String(url), body });
        if (String(url).includes('/jobs/')) {
          return jsonResponse({
            id: 'pika-job-45',
            status: 'completed',
            output: { video: { url: 'https://cdn.pika.art/out.mp4' } },
            billing: { state: 'settled', charge_micro_usd: 330_000 },
          });
        }
        return jsonResponse({ id: 'pika-job-45', status: 'queued' });
      },
    });

    const t2vCtx = adapterContext(ROUTE_PIKA, 'text-to-video', {
      resolution: '480p',
      duration: 5,
      aspectRatio: '16:9',
      watermark: false,
    });
    expect(adapter.preflight?.(t2vCtx)).toBeNull();
    await adapter.submit(t2vCtx);
    expect(calls[0]!.url).toBe(
      'https://api.dev.pika.art/v1/media/kling/kling-4.5-preview/text-to-video',
    );
    expect(calls[0]!.body).toMatchObject({
      resolution: '480p',
      duration: 5,
      aspect_ratio: '16:9',
      watermark: false,
    });

    const polled = await adapter.poll({ ...t2vCtx, upstreamId: 'pika-job-45' });
    expect(polled.status).toBe('succeeded');
    expect(polled.providerDraftId).toBe('pika-job-45');
    expect(polled.billedCostMicros).toBe(330_000);

    // i2v standalone lastFrame
    const i2vCtx = adapterContext(ROUTE_PIKA, 'image-to-video', {
      prompt: undefined,
      lastFrame: IMG_2,
      resolution: '1080p',
      duration: 6,
    });
    await adapter.submit(i2vCtx);
    expect(calls[2]!.url).toBe(
      'https://api.dev.pika.art/v1/media/kling/kling-4.5-preview/image-to-video',
    );
    expect(calls[2]!.body).toMatchObject({
      last_frame_url: IMG_2.url,
      resolution: '1080p',
      duration: 6,
    });

    // draft finalization
    const draftCtx = adapterContext(
      ROUTE_PIKA,
      'text-to-video',
      { draftJobId: DRAFT_JOB_ID, resolution: '1080p', watermark: false },
      { previousUpstreamId: 'pika-job-45' },
    );
    await adapter.submit(draftCtx);
    expect(calls[3]!.url).toBe(
      'https://api.dev.pika.art/v1/media/kling/kling-4.5-preview/draft-to-video',
    );
    expect(calls[3]!.body).toEqual({ draft_job_id: 'pika-job-45', watermark: false });
  });

  it('submits, polls 480p draft task IDs, and finalizes drafts on Runway adapter', async () => {
    const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    const adapter = createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'rw-test' },
      fetch: async (url, init) => {
        const body = init?.body
          ? (JSON.parse(String(init.body)) as Record<string, unknown>)
          : undefined;
        calls.push({ url: String(url), body });
        if (String(url).includes('/v1/tasks/')) {
          return jsonResponse({
            id: 'rw-task-45',
            status: 'SUCCEEDED',
            output: ['https://cdn.runwayml.com/out.mp4'],
          });
        }
        return jsonResponse({ id: 'rw-task-45' });
      },
    });

    // t2v 480p auto ratio & auto duration + draft: true
    const t2vCtx = adapterContext(ROUTE_RUNWAY, 'text-to-video', {
      resolution: '480p',
      duration: 'auto',
      aspectRatio: 'auto',
      draft: true,
    });
    expect(adapter.preflight?.(t2vCtx)).toBeNull();
    await adapter.submit(t2vCtx);
    expect(calls[0]!.url).toBe('https://api.dev.runwayml.com/v1/text_to_video');
    expect(calls[0]!.body).toMatchObject({
      model: 'kling_4_5',
      ratio: 'auto_480p',
      duration: 'auto',
      draft: true,
    });

    const polled = await adapter.poll({ ...t2vCtx, upstreamId: 'rw-task-45' });
    expect(polled.status).toBe('succeeded');
    expect(polled.providerDraftId).toBe('rw-task-45');

    // i2v standalone last frame
    const i2vCtx = adapterContext(ROUTE_RUNWAY, 'image-to-video', {
      prompt: undefined,
      lastFrame: IMG_2,
      resolution: '1080p',
      duration: 5,
    });
    expect(adapter.preflight?.(i2vCtx)).toBeNull();
    await adapter.submit(i2vCtx);
    expect(calls[2]!.url).toBe('https://api.dev.runwayml.com/v1/image_to_video');
    expect(calls[2]!.body).toMatchObject({
      model: 'kling_4_5',
      promptImage: [{ uri: IMG_2.url, position: 'last' }],
      ratio: 'auto_1080p',
      duration: 5,
    });

    // draft finalization always calls /v1/text_to_video with draftTaskId (even for image-to-video drafts)
    const draftCtx = adapterContext(
      ROUTE_RUNWAY,
      'image-to-video',
      { draftJobId: DRAFT_JOB_ID, resolution: '1080p' },
      { previousUpstreamId: 'rw-task-45' },
    );
    await adapter.submit(draftCtx);
    expect(calls[3]!.url).toBe('https://api.dev.runwayml.com/v1/text_to_video');
    expect(calls[3]!.body).toEqual({
      model: 'kling_4_5',
      draftTaskId: 'rw-task-45',
    });
  });

  it('submits t2v/i2v and rejects unsupported draft/auto/ratio/watermark inputs on Replicate adapter', async () => {
    const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    const adapter = createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'r8-test' },
      storeOutput: async () => ({
        url: 'https://storage.example/out.mp4',
        storageKey: 'outputs/test.mp4',
        mediaType: 'video/mp4',
        fidelity: 'verified',
      }),
      fetch: async (url, init) => {
        const body = init?.body
          ? (JSON.parse(String(init.body)) as Record<string, unknown>)
          : undefined;
        calls.push({ url: String(url), body });
        return jsonResponse({ id: 'rep-pred-45', status: 'starting' });
      },
    });

    const t2vCtx = adapterContext(ROUTE_REPLICATE, 'text-to-video', {
      resolution: '480p',
      duration: 5,
      aspectRatio: '21:9',
    });
    expect(adapter.preflight?.(t2vCtx)).toBeNull();
    await adapter.submit(t2vCtx);
    expect(calls[0]!.url).toBe(
      'https://api.replicate.com/v1/models/kwaivgi/kling-v4.5-preview/predictions',
    );
    expect(calls[0]!.body).toEqual({
      input: {
        prompt: 'Rain ripples across a quiet stone courtyard.',
        resolution: '480p',
        duration: 5,
        aspect_ratio: '21:9',
      },
    });

    const i2vCtx = adapterContext(ROUTE_REPLICATE, 'image-to-video', {
      firstFrame: IMG_1,
      lastFrame: IMG_2,
      resolution: '1080p',
      duration: 8,
    });
    expect(adapter.preflight?.(i2vCtx)).toBeNull();
    await adapter.submit(i2vCtx);
    expect(calls[1]!.body).toEqual({
      input: {
        prompt: 'Rain ripples across a quiet stone courtyard.',
        start_image: IMG_1.url,
        end_image: IMG_2.url,
        resolution: '1080p',
        duration: 8,
      },
    });

    // Rejections on Replicate
    for (const bad of [
      adapterContext(ROUTE_REPLICATE, 'text-to-video', {
        resolution: '480p',
        duration: 5,
        draft: true,
      }),
      adapterContext(ROUTE_REPLICATE, 'text-to-video', {
        draftJobId: DRAFT_JOB_ID,
        resolution: '1080p',
      }),
      adapterContext(ROUTE_REPLICATE, 'text-to-video', { resolution: '480p', duration: 'auto' }),
      adapterContext(ROUTE_REPLICATE, 'text-to-video', {
        resolution: '1080p',
        duration: 5,
        aspectRatio: '4:3',
      }),
      adapterContext(ROUTE_REPLICATE, 'text-to-video', {
        resolution: '1080p',
        duration: 5,
        watermark: false,
      }),
      adapterContext(ROUTE_REPLICATE, 'image-to-video', {
        lastFrame: IMG_2,
        resolution: '1080p',
        duration: 5,
      }),
    ]) {
      expect(adapter.preflight?.(bad)).toBeTruthy();
    }
  });
});

describe('Kling 4.5 Preview end-to-end Engine draft finalization and auto-duration settlement', () => {
  it('captures 480p draft IDs without draft:true, resolves owned draft duration in estimate, and settles Runway auto-duration by delivered MP4', async () => {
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
      end: async () => db.close(),
    } as unknown as Pool;
    const mp4_5s = syntheticMp4(5, 1920, 1080);
    const mp4_6s = syntheticMp4(6, 1920, 1080);
    const mp4_6_1s = syntheticMp4(6.1, 1920, 1080);
    const mp4_no_duration = syntheticMp4(0, 1920, 1080);
    const storage = privateStorageFixture();
    let seq = 0;

    const runwayAdapter = createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'rw-synthetic' },
      fetch: async (url, init) => {
        const u = String(url);
        if (init?.method === 'POST') {
          seq += 1;
          return jsonResponse({ id: `rw-k45-${seq}` });
        }
        const taskId = u.split('/').pop()!;
        const videoUrl =
          taskId === 'rw-k45-6'
            ? 'https://cdn.runwayml.com/ft-nodur.mp4'
            : taskId === 'rw-k45-4' || taskId === 'rw-k45-5'
              ? 'https://cdn.runwayml.com/video-6_1s.mp4'
              : taskId === 'rw-k45-3'
                ? 'https://cdn.runwayml.com/video-6s.mp4'
                : 'https://cdn.runwayml.com/video-5s.mp4';
        return jsonResponse({ id: taskId, status: 'SUCCEEDED', output: [videoUrl] });
      },
    });

    const engine = new Engine({
      pool,
      storage,
      adapters: [runwayAdapter],
      catalog,
      vaultKey: 'a'.repeat(64),
      pollIntervalMs: 0,
      delivery: {
        maxAttempts: 1,
        download: async (source) =>
          source.url.includes('ft-nodur')
            ? mp4_no_duration
            : source.url.includes('6_1s')
              ? mp4_6_1s
              : source.url.includes('6s')
                ? mp4_6s
                : mp4_5s,
      },
    });
    await engine.initialize();
    const wsId = 'ws-kling45';
    await engine.ensureWorkspace(wsId, 50_000_000);

    const driveJob = async (jobId: string): Promise<Job> => {
      for (let i = 0; i < 20; i++) {
        const job = await engine.getJob(wsId, jobId);
        if (
          job &&
          job.status === 'succeeded' &&
          job.deliveryStatus === 'available' &&
          job.settledMicros !== null
        ) {
          return job;
        }
        await engine.workOnce();
      }
      throw new Error(`Job ${jobId} did not settle`);
    };

    try {
      // 1. Plain 480p job (without explicit draft: true) captures providerDraftId and settles 5s @ 480p (33 credits = $0.33)
      const draftJob = await engine.submit({
        workspaceId: wsId,
        idempotencyKey: 'k45-draft-1',
        input: {
          modelId: MODEL_ID,
          routeId: ROUTE_RUNWAY,
          operation: 'text-to-video',
          billing: 'managed',
          input: {
            prompt: 'Lantern boat on river',
            resolution: '480p',
            duration: 5,
            aspectRatio: '16:9',
          },
        },
      });
      const completedDraft = await driveJob(draftJob.id);
      expect(completedDraft.settledMicros).toBe(330_000);
      expect(completedDraft.draftFinalizable).toBe(true);
      expect(completedDraft).not.toHaveProperty('providerDraftId');
      expect(completedDraft).not.toHaveProperty('provider_draft_id');

      // 2. Authenticated estimate resolves owned 5s 480p draft -> $1.23 (123 credits), NOT 45s cap ($11.07),
      //    and refuses a mismatched operation (image-to-video against a text-to-video draft) as non-executable.
      const est = await engine.estimateGeneration(
        {
          modelId: MODEL_ID,
          routeId: ROUTE_RUNWAY,
          operation: 'text-to-video',
          billing: 'managed',
          input: { draftJobId: draftJob.id, resolution: '1080p' },
        },
        { workspaceId: wsId, keyId: 'k1', scopes: ['generate', 'read'] },
      );
      expect(est.lowestEstimatedCostMicros).toBe(1_230_000);
      const opMismatchEst = await engine.estimateGeneration(
        {
          modelId: MODEL_ID,
          operation: 'image-to-video',
          billing: 'managed',
          input: { draftJobId: draftJob.id, resolution: '1080p' },
        },
        { workspaceId: wsId, keyId: 'k1', scopes: ['generate', 'read'] },
      );
      expect(opMismatchEst.candidates.filter((c) => c.executable)).toEqual([]);

      // Credential rotation between draft and finalization makes authenticated estimate non-executable
      const origCred = (
        await pool.query<{ identity: string }>(
          'SELECT identity FROM mr_job_credentials WHERE job_id=$1 AND workspace_id=$2',
          [draftJob.id, wsId],
        )
      ).rows[0]!;
      const rotatedIdentity = `${origCred.identity.slice(0, -1)}${origCred.identity.endsWith('0') ? '1' : '0'}`;
      await pool.query(
        'UPDATE mr_job_credentials SET identity=$3 WHERE job_id=$1 AND workspace_id=$2',
        [draftJob.id, wsId, rotatedIdentity],
      );
      const rotatedEst = await engine.estimateGeneration(
        {
          modelId: MODEL_ID,
          routeId: ROUTE_RUNWAY,
          operation: 'text-to-video',
          billing: 'managed',
          input: { draftJobId: draftJob.id, resolution: '1080p' },
        },
        { workspaceId: wsId, keyId: 'k1', scopes: ['generate', 'read'] },
      );
      expect(rotatedEst.candidates.filter((c) => c.executable)).toEqual([]);
      await pool.query(
        'UPDATE mr_job_credentials SET identity=$3 WHERE job_id=$1 AND workspace_id=$2',
        [draftJob.id, wsId, origCred.identity],
      );

      // 3. Finalize draft -> settles at exact $1.23 (1,230,000 micros)
      const finalJob = await engine.submit({
        workspaceId: wsId,
        idempotencyKey: 'k45-final-1',
        input: {
          modelId: MODEL_ID,
          routeId: ROUTE_RUNWAY,
          operation: 'text-to-video',
          billing: 'managed',
          input: { draftJobId: draftJob.id, resolution: '1080p' },
        },
      });
      const completedFinal = await driveJob(finalJob.id);
      expect(completedFinal.settledMicros).toBe(1_230_000);

      // 4. Unpinned draft estimate pins to source draft route (Runway), and mismatched routeId rejects
      const unpinnedEst = await engine.estimateGeneration(
        {
          modelId: MODEL_ID,
          operation: 'text-to-video',
          billing: 'managed',
          input: { draftJobId: draftJob.id, resolution: '1080p' },
        },
        { workspaceId: wsId, keyId: 'k1', scopes: ['generate', 'read'] },
      );
      expect(unpinnedEst.selectedRouteId).toBe(ROUTE_RUNWAY);
      expect(unpinnedEst.lowestEstimatedCostMicros).toBe(1_230_000);
      await expect(
        engine.estimateGeneration(
          {
            modelId: MODEL_ID,
            routeId: ROUTE_KLING,
            operation: 'text-to-video',
            billing: 'managed',
            input: { draftJobId: draftJob.id, resolution: '1080p' },
          },
          { workspaceId: wsId, keyId: 'k1', scopes: ['generate', 'read'] },
        ),
      ).rejects.toMatchObject({ code: 'continuation_route_mismatch' });

      // 5. Cross-billing (managed draft -> byok finalization) is rejected at resolveInput and submit
      const byokMismatchReq: GenerateInput = {
        modelId: MODEL_ID,
        routeId: ROUTE_RUNWAY,
        operation: 'text-to-video',
        billing: 'byok',
        input: { draftJobId: draftJob.id, resolution: '1080p' },
      };
      await expect(engine.resolveInput(wsId, byokMismatchReq)).rejects.toMatchObject({
        code: 'invalid_continuation',
      });
      await expect(
        engine.submit({
          workspaceId: wsId,
          idempotencyKey: 'k45-byok-err',
          input: byokMismatchReq,
        }),
      ).rejects.toThrow();

      // 6. Expired Kling 4.5 draft (>14 days old) is rejected at resolveInput and submit
      const expiredDraftId = '00000000-0000-4000-8000-000000000459';
      await pool.query(
        `INSERT INTO mr_jobs(id,workspace_id,idempotency_key,request_hash,input,route_snapshot,deployment_snapshot,status,delivery_status,reserved_micros,provider_draft_id,created_at,updated_at,completed_at)
         VALUES($1,$2,'k45-exp-1','hash-exp',$3,$4,$5,'succeeded','available',330000,'rw-exp-1',now()-interval '15 days',now()-interval '15 days',now()-interval '15 days')`,
        [
          expiredDraftId,
          wsId,
          JSON.stringify({
            modelId: MODEL_ID,
            routeId: ROUTE_RUNWAY,
            operation: 'text-to-video',
            billing: 'managed',
            input: { prompt: 'Old draft', resolution: '480p', duration: 5 },
          }),
          JSON.stringify(getRoute(ROUTE_RUNWAY).route),
          JSON.stringify(getRoute(ROUTE_RUNWAY).deployment),
        ],
      );
      const expiredReq: GenerateInput = {
        modelId: MODEL_ID,
        routeId: ROUTE_RUNWAY,
        operation: 'text-to-video',
        billing: 'managed',
        input: { draftJobId: expiredDraftId, resolution: '1080p' },
      };
      await expect(engine.resolveInput(wsId, expiredReq)).rejects.toMatchObject({
        code: 'invalid_continuation',
      });
      const expiredDraftView = await engine.getJob(wsId, expiredDraftId);
      expect(expiredDraftView?.draftFinalizable).toBe(false);
      await expect(
        engine.submit({
          workspaceId: wsId,
          idempotencyKey: 'k45-exp-err',
          input: expiredReq,
        }),
      ).rejects.toThrow();

      // 7. Auto-duration 1080p job holds 45s cap ($11.07) and settles at probed delivered 6s ($1.48 = ceil(24.6 * 6) = 148 credits)
      const autoJob = await engine.submit({
        workspaceId: wsId,
        idempotencyKey: 'k45-auto-1',
        input: {
          modelId: MODEL_ID,
          routeId: ROUTE_RUNWAY,
          operation: 'text-to-video',
          billing: 'managed',
          input: {
            prompt: 'Auto duration scene',
            resolution: '1080p',
            duration: 'auto',
            aspectRatio: '16:9',
          },
        },
      });
      expect(autoJob.reservedMicros).toBe(11_070_000);
      const completedAuto = await driveJob(autoJob.id);
      expect(completedAuto.settledMicros).toBe(1_480_000);

      // 8. Auto-duration 480p draft delivering 6.1s preserves fractional duration through finalization:
      //    final 1080p settles at ceil(24.6 * 6.1) = 151 credits ($1.51), NOT ceil(24.6 * 7) = $1.73.
      const autoDraftJob = await engine.submit({
        workspaceId: wsId,
        idempotencyKey: 'k45-adraft-1',
        input: {
          modelId: MODEL_ID,
          routeId: ROUTE_RUNWAY,
          operation: 'text-to-video',
          billing: 'managed',
          input: {
            prompt: 'Fractional auto draft',
            resolution: '480p',
            duration: 'auto',
            aspectRatio: '16:9',
          },
        },
      });
      const completedAutoDraft = await driveJob(autoDraftJob.id);
      expect(completedAutoDraft.settledMicros).toBe(410_000); // ceil(6.6 * 6.1) = 41 credits

      const autoFinalJob = await engine.submit({
        workspaceId: wsId,
        idempotencyKey: 'k45-afinal-1',
        input: {
          modelId: MODEL_ID,
          routeId: ROUTE_RUNWAY,
          operation: 'text-to-video',
          billing: 'managed',
          input: { draftJobId: autoDraftJob.id, resolution: '1080p' },
        },
      });
      const completedAutoFinal = await driveJob(autoFinalJob.id);
      expect(completedAutoFinal.settledMicros).toBe(1_510_000); // ceil(24.6 * 6.1) = 151 credits

      // 9. Queued Kling 4.5 finalization whose source draft expires before worker dispatch closes cleanly
      //    via settleNeverDispatched without creating a provider attempt or entering preparation retry.
      const queuedFinal = await engine.submit({
        workspaceId: wsId,
        idempotencyKey: 'k45-qexp-1',
        input: {
          modelId: MODEL_ID,
          routeId: ROUTE_RUNWAY,
          operation: 'text-to-video',
          billing: 'managed',
          input: { draftJobId: draftJob.id, resolution: '1080p' },
        },
      });
      await pool.query(
        "UPDATE mr_jobs SET completed_at=now()-interval '15 days',updated_at=now()-interval '15 days' WHERE id=$1",
        [draftJob.id],
      );
      await engine.workOnce();
      const closedExpired = await engine.getJob(wsId, queuedFinal.id);
      expect(closedExpired?.status).toBe('failed');
      expect(closedExpired?.attemptCount).toBe(0);
      expect(closedExpired?.settledMicros).toBe(0);
      expect(closedExpired?.structuredError?.code).toBe('draft_expired');

      // 10. Delivered Kling 4.5 Preview output whose duration is temporarily unmeasurable retains
      //     billing_poll_pending = true across polls instead of stranding the hold unsettled.
      const unmeasuredId = '00000000-0000-4000-8000-000000000460';
      await pool.query(
        `INSERT INTO mr_jobs(id,workspace_id,idempotency_key,request_hash,input,route_snapshot,deployment_snapshot,status,delivery_status,reserved_micros,upstream_id,attempt_count,billing_poll_pending,next_poll_at)
         VALUES($1,$2,'k45-unm-1','hash-unm',$3,$4,$5,'succeeded','available',11070000,'rw-unmeasured',1,true,now()-interval '1 minute')`,
        [
          unmeasuredId,
          wsId,
          JSON.stringify({
            modelId: MODEL_ID,
            routeId: ROUTE_RUNWAY,
            operation: 'text-to-video',
            billing: 'managed',
            input: { prompt: 'Unmeasured clip', resolution: '1080p', duration: 'auto' },
          }),
          JSON.stringify(getRoute(ROUTE_RUNWAY).route),
          JSON.stringify(getRoute(ROUTE_RUNWAY).deployment),
        ],
      );
      await engine.workOnce();
      const unmeasuredRow = (
        await pool.query<{ billing_poll_pending: boolean; settled_micros: string | null }>(
          'SELECT billing_poll_pending, settled_micros FROM mr_jobs WHERE id=$1',
          [unmeasuredId],
        )
      ).rows[0]!;
      expect(unmeasuredRow.settled_micros).toBeNull();
      expect(unmeasuredRow.billing_poll_pending).toBe(true);
      await pool.query('DELETE FROM mr_jobs WHERE id=$1', [unmeasuredId]);

      // 11. First terminal transition of an auto-duration Kling 4.5 Preview job whose delivered
      //     output has no measurable duration schedules billing_poll_pending = true immediately.
      const firstTransJob = await engine.submit({
        workspaceId: wsId,
        idempotencyKey: 'k45-ft-1',
        input: {
          modelId: MODEL_ID,
          routeId: ROUTE_RUNWAY,
          operation: 'text-to-video',
          billing: 'managed',
          input: {
            prompt: 'First transition unmeasured',
            resolution: '1080p',
            duration: 'auto',
            aspectRatio: '16:9',
          },
        },
      });
      for (let i = 0; i < 20; i++) {
        await engine.workOnce();
        const cur = await engine.getJob(wsId, firstTransJob.id);
        if (cur?.status === 'succeeded' && cur.deliveryStatus === 'available') break;
      }
      const ftRow = (
        await pool.query<{
          status: string;
          billing_poll_pending: boolean;
          settled_micros: string | null;
          delivery_status: string | null;
        }>(
          'SELECT status, billing_poll_pending, settled_micros, delivery_status FROM mr_jobs WHERE id=$1',
          [firstTransJob.id],
        )
      ).rows[0]!;
      expect(ftRow.status).toBe('succeeded');
      expect(ftRow.delivery_status).toBe('available');
      expect(ftRow.settled_micros).toBeNull();
      expect(ftRow.billing_poll_pending).toBe(true);
    } finally {
      await db.close();
    }
  });

  it('settles fee-bearing Runway Kling 4.5 Preview jobs across explicit-duration, auto-duration, and draft-finalization paths', async () => {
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
      end: async () => db.close(),
    } as unknown as Pool;

    const mp4_6s = syntheticMp4(6, 1920, 1080);
    const mp4_6_1s = syntheticMp4(6.1, 1920, 1080);
    const mp4_7s = syntheticMp4(7, 854, 480);
    const storage = privateStorageFixture();
    let seq = 0;

    const runwayAdapter = createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'rw-fee-test' },
      fetch: async (url, init) => {
        const u = String(url);
        if (init?.method === 'POST') {
          seq += 1;
          return jsonResponse({ id: `rw-fee-${seq}` });
        }
        const taskId = u.split('/').pop()!;
        const videoUrl =
          taskId === 'rw-fee-1'
            ? 'https://cdn.runwayml.com/fee-7s.mp4'
            : taskId === 'rw-fee-2'
              ? 'https://cdn.runwayml.com/fee-6s.mp4'
              : 'https://cdn.runwayml.com/fee-6_1s.mp4';
        return jsonResponse({ id: taskId, status: 'SUCCEEDED', output: [videoUrl] });
      },
    });

    const policyId = 'k45-fee-test';
    const policyVersion = 1;
    const basisPoints = 500;
    const commercialHooks: EngineCommercialHooks = {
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
            candidates: plan.candidates.map((c) =>
              c.estimatedCostMicros === null
                ? c
                : {
                    ...c,
                    billing: {
                      providerEstimateMicros: c.estimatedCostMicros,
                      nominalFeeEstimateMicros: feeOf(c.estimatedCostMicros),
                      customerEstimateMicros: c.estimatedCostMicros + feeOf(c.estimatedCostMicros),
                    },
                  },
            ),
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
          if (
            evidence.basis !== 'verified-delivery-published-tariff' ||
            evidence.deliveryVerified !== true ||
            evidence.currency !== 'USD' ||
            evidence.unit !== 'output-second'
          ) {
            return { status: 'pending' };
          }
          const unitRate = Number(evidence.unitRateMicros);
          const qty = Number(evidence.quantity);
          const amt = Number(evidence.amountMicros);
          if (
            !Number.isSafeInteger(unitRate) ||
            !Number.isSafeInteger(qty) ||
            qty < 1 ||
            BigInt(unitRate) * BigInt(qty) !== BigInt(amt)
          ) {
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
              evidence: evidence as { readonly basis: string; readonly [key: string]: unknown },
            },
          };
        },
      },
    };

    const engine = new Engine({
      pool,
      storage,
      adapters: [runwayAdapter],
      catalog,
      vaultKey: 'b'.repeat(64),
      pollIntervalMs: 0,
      commercialHooks,
      migrationProvider: async () => [
        ...(await loadCoreMigrations()),
        {
          name: '999-k45-fee-cols.sql',
          sql: 'ALTER TABLE mr_jobs ADD COLUMN IF NOT EXISTS fee_admission jsonb, ADD COLUMN IF NOT EXISTS fee_settlement jsonb, ADD COLUMN IF NOT EXISTS fee_cost_evidence jsonb;',
        },
      ],
      delivery: {
        maxAttempts: 1,
        download: async (source) =>
          source.url.includes('fee-7s')
            ? mp4_7s
            : source.url.includes('fee-6s')
              ? mp4_6s
              : mp4_6_1s,
      },
    });
    await engine.initialize();
    const wsId = 'ws-k45-fee';
    await engine.ensureWorkspace(wsId, 50_000_000);

    const drive = async (jobId: string): Promise<Job> => {
      for (let i = 0; i < 20; i++) {
        const cur = await engine.getJob(wsId, jobId);
        if (
          cur?.status === 'succeeded' &&
          cur.deliveryStatus === 'available' &&
          cur.settledMicros !== null
        ) {
          return cur;
        }
        await engine.workOnce();
      }
      throw new Error(`Fee job ${jobId} did not settle`);
    };

    try {
      // 1. Explicit duration: 7s 480p -> 47 credits ($0.47) + 5% fee ($0.0235) = $0.4935
      const explicitJob = await engine.submit({
        workspaceId: wsId,
        idempotencyKey: 'k45-fee-exp',
        input: {
          modelId: MODEL_ID,
          routeId: ROUTE_RUNWAY,
          operation: 'text-to-video',
          billing: 'managed',
          feeAcceptance: { policyId, policyVersion },
          input: { prompt: 'Fee explicit', resolution: '480p', duration: 7, aspectRatio: '16:9' },
        },
      });
      const doneExplicit = await drive(explicitJob.id);
      expect(doneExplicit.settledMicros).toBe(493_500);
      expect(doneExplicit.billing).toMatchObject({
        costStatus: 'published-tariff',
        providerCostMicros: 470_000,
        collectedFeeMicros: 23_500,
        customerTotalMicros: 493_500,
      });

      // 2. Auto duration: 1080p delivering 6s -> 148 credits ($1.48) + 5% fee ($0.074) = $1.554
      const autoJob = await engine.submit({
        workspaceId: wsId,
        idempotencyKey: 'k45-fee-auto',
        input: {
          modelId: MODEL_ID,
          routeId: ROUTE_RUNWAY,
          operation: 'text-to-video',
          billing: 'managed',
          feeAcceptance: { policyId, policyVersion },
          input: { prompt: 'Fee auto', resolution: '1080p', duration: 'auto', aspectRatio: '16:9' },
        },
      });
      const doneAuto = await drive(autoJob.id);
      expect(doneAuto.settledMicros).toBe(1_554_000);
      expect(doneAuto.billing).toMatchObject({
        costStatus: 'published-tariff',
        providerCostMicros: 1_480_000,
        collectedFeeMicros: 74_000,
        customerTotalMicros: 1_554_000,
      });

      // 3. Auto-duration 480p draft delivering 6.1s -> 41 credits ($0.41) + 5% fee = $0.4305,
      //    then 1080p draft finalization -> 151 credits ($1.51) + 5% fee ($0.0755) = $1.5855
      const draftJob = await engine.submit({
        workspaceId: wsId,
        idempotencyKey: 'k45-fee-d1',
        input: {
          modelId: MODEL_ID,
          routeId: ROUTE_RUNWAY,
          operation: 'text-to-video',
          billing: 'managed',
          feeAcceptance: { policyId, policyVersion },
          input: { prompt: 'Fee draft', resolution: '480p', duration: 'auto', aspectRatio: '16:9' },
        },
      });
      const doneDraft = await drive(draftJob.id);
      expect(doneDraft.settledMicros).toBe(430_500);
      expect(doneDraft.draftFinalizable).toBe(true);

      const finalJob = await engine.submit({
        workspaceId: wsId,
        idempotencyKey: 'k45-fee-f1',
        input: {
          modelId: MODEL_ID,
          routeId: ROUTE_RUNWAY,
          operation: 'text-to-video',
          billing: 'managed',
          feeAcceptance: { policyId, policyVersion },
          input: { draftJobId: draftJob.id, resolution: '1080p' },
        },
      });
      const doneFinal = await drive(finalJob.id);
      expect(doneFinal.settledMicros).toBe(1_585_500);
      expect(doneFinal.billing).toMatchObject({
        costStatus: 'published-tariff',
        providerCostMicros: 1_510_000,
        collectedFeeMicros: 75_500,
        customerTotalMicros: 1_585_500,
      });
    } finally {
      await db.close();
    }
  });
});

describe('Kling 4.5 Preview Playground field compatibility and 1-click draft finalization', () => {
  it('aligns UI field compatibility and enables 1-click 480p->1080p upgrade on Kling AI, fal, Pika, Runway (excluding Replicate)', () => {
    const autoDurCompat = computeControlRouteCompatibility({
      modelId: MODEL_ID,
      operation: 'text-to-video',
      routes: catalog.routes,
      args: { duration: 'auto' },
    });
    expect(autoDurCompat.byField.duration?.supportedRouteIds).toEqual(
      expect.arrayContaining([ROUTE_KLING, ROUTE_FAL, ROUTE_RUNWAY]),
    );
    expect(autoDurCompat.byField.duration?.supportedRouteIds).not.toContain(ROUTE_PIKA);
    expect(autoDurCompat.byField.duration?.supportedRouteIds).not.toContain(ROUTE_REPLICATE);

    const draftCompat = computeControlRouteCompatibility({
      modelId: MODEL_ID,
      operation: 'text-to-video',
      routes: catalog.routes,
      args: { resolution: '480p', draft: true },
    });
    expect(draftCompat.byField.draft?.supportedRouteIds).toEqual(
      expect.arrayContaining([ROUTE_KLING, ROUTE_FAL, ROUTE_PIKA, ROUTE_RUNWAY]),
    );
    expect(draftCompat.byField.draft?.supportedRouteIds).not.toContain(ROUTE_REPLICATE);

    const watermarkCompat = computeControlRouteCompatibility({
      modelId: MODEL_ID,
      operation: 'text-to-video',
      routes: catalog.routes,
      args: { watermark: false },
    });
    expect(watermarkCompat.byField.watermark?.supportedRouteIds).toEqual(
      expect.arrayContaining([ROUTE_KLING, ROUTE_PIKA]),
    );
    expect(watermarkCompat.byField.watermark?.supportedRouteIds).not.toContain(ROUTE_FAL);
    expect(watermarkCompat.byField.watermark?.supportedRouteIds).not.toContain(ROUTE_RUNWAY);
    expect(watermarkCompat.byField.watermark?.supportedRouteIds).not.toContain(ROUTE_REPLICATE);

    const ratio219Compat = computeControlRouteCompatibility({
      modelId: MODEL_ID,
      operation: 'text-to-video',
      routes: catalog.routes,
      args: { aspectRatio: '21:9' },
    });
    expect(ratio219Compat.byField.aspectRatio?.supportedRouteIds).toContain(ROUTE_REPLICATE);

    const ratio43Compat = computeControlRouteCompatibility({
      modelId: MODEL_ID,
      operation: 'text-to-video',
      routes: catalog.routes,
      args: { aspectRatio: '4:3' },
    });
    expect(ratio43Compat.byField.aspectRatio?.supportedRouteIds).not.toContain(ROUTE_REPLICATE);

    // 1-click draft finalization helper (works on 480p Kling 4.5 Preview even without draft: true)
    const makeJob = (
      routeId: string,
      resolution: '480p' | '1080p',
      operation: Operation = 'text-to-video',
      draftFinalizable: boolean | null = resolution === '480p' && routeId !== ROUTE_REPLICATE,
    ): Job => {
      const { route } = getRoute(routeId);
      return {
        id: DRAFT_JOB_ID,
        workspaceId: 'ws-1',
        status: 'succeeded',
        modelId: MODEL_ID,
        routeId,
        deploymentId: route.deploymentId,
        operation,
        billing: 'managed',
        ...(draftFinalizable !== null ? { draftFinalizable } : {}),
        input: {
          modelId: MODEL_ID,
          routeId,
          operation,
          input: { prompt: 'Draft test', resolution, duration: 5 },
        },
        outputs: [
          { url: 'https://example.com/v.mp4', mediaType: 'video/mp4', fidelity: 'verified' },
        ],
        createdAt: '2026-12-15T00:00:00Z',
        updatedAt: '2026-12-15T00:00:00Z',
      } as Job;
    };

    const freshNowMs = Date.parse('2026-12-16T00:00:00Z');
    const expiredNowMs = Date.parse('2026-12-30T00:00:01Z');
    for (const routeId of [ROUTE_KLING, ROUTE_FAL, ROUTE_PIKA, ROUTE_RUNWAY]) {
      const job = makeJob(routeId, '480p');
      expect(isDraftFinalizable(job, undefined, freshNowMs)).toBe(true);
      expect(isSeedanceDraftFinalizable(job, undefined, freshNowMs)).toBe(true);
      expect(isDraftFinalizable(job, undefined, expiredNowMs)).toBe(false);
      // Missing or false draftFinalizable capability flag (e.g. recovered 480p job without provider_draft_id)
      // must hide the finalization action and return null from the request builder.
      expect(
        isDraftFinalizable(makeJob(routeId, '480p', 'text-to-video', false), undefined, freshNowMs),
      ).toBe(false);
      expect(
        isDraftFinalizable(makeJob(routeId, '480p', 'text-to-video', null), undefined, freshNowMs),
      ).toBe(false);
      expect(
        buildDraftFinalizationRequest(
          makeJob(routeId, '480p', 'text-to-video', false),
          undefined,
          freshNowMs,
        ),
      ).toBeNull();
      const finalized = buildDraftFinalizationRequest(job, undefined, freshNowMs);
      expect(finalized).toEqual({
        operation: 'text-to-video',
        modelId: MODEL_ID,
        routeId,
        routing: { fallback: false },
        input: { draftJobId: DRAFT_JOB_ID, resolution: '1080p' },
      });
      expect(parseGenerationRequest(finalized!)).toMatchObject({
        modelId: MODEL_ID,
        routeId,
        input: { draftJobId: DRAFT_JOB_ID, resolution: '1080p' },
      });
      expect(buildSeedanceDraftFinalizationRequest(job, undefined, freshNowMs)).toEqual(finalized);
      expect(isDraftFinalizable(makeJob(routeId, '1080p'), undefined, freshNowMs)).toBe(false);
    }

    // Replicate does NOT support draft-to-video finalization
    expect(isDraftFinalizable(makeJob(ROUTE_REPLICATE, '480p'), undefined, freshNowMs)).toBe(false);
    expect(
      buildDraftFinalizationRequest(makeJob(ROUTE_REPLICATE, '480p'), undefined, freshNowMs),
    ).toBeNull();
  });
});
