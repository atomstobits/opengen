import {
  collectExamples,
  matchingExamples,
  promptIdeas,
  type GalleryExample,
} from '../apps/web/app/example-library';
import { afterAll, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { existsSync, statSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { catalog, planGeneration } from '@media-router/catalog';
import type { Job, Operation } from '@media-router/contracts';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import {
  buildPreviewGenerationPlan,
  MAX_PREVIEW_BUDGET_MICROS,
  parseBudgetConfirmUsd,
  runLivePreviewGeneration,
  SKIPPED_DOCUMENTED_OR_WEIGHTS_ONLY_MODELS,
  type PreviewGenerationPlan,
  type PreviewStateFile,
} from '../scripts/generate-playground-previews';

const testDir = dirname(fileURLToPath(import.meta.url));
const ossDir = resolve(testDir, '..');
const requireFromTest = createRequire(import.meta.url);
const nodeModulesDir = dirname(dirname(requireFromTest.resolve('react/package.json')));
const temporary = await mkdtemp(join(nodeModulesDir, '.playground-examples-'));
const entry = join(temporary, 'examples.cjs');

await build({
  stdin: {
    contents: `
      export {
        PlaygroundExample,
        playgroundExamples,
        getPlaygroundExample,
        adaptExampleInputForOperation,
      } from './apps/web/app/playground-example';
    `,
    resolveDir: ossDir,
    loader: 'tsx',
  },
  outfile: entry,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime'],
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
  },
});

const {
  PlaygroundExample,
  playgroundExamples,
  getPlaygroundExample,
  adaptExampleInputForOperation,
} = requireFromTest(entry) as typeof import('../apps/web/app/playground-example');

afterAll(() => rm(temporary, { recursive: true, force: true }));

function primaryOperationForModel(modelId: string): Operation {
  const activeRoute = catalog.routes.find(
    (route) => route.modelId === modelId && route.status !== 'retired',
  );
  if (activeRoute?.operations[0]) return activeRoute.operations[0];
  const model = catalog.models.find((item) => item.id === modelId);
  if (model?.modality === 'audio') return 'text-to-speech';
  if (model?.modality === 'video') return 'text-to-video';
  if (model?.modality === '3d') return 'text-to-3d';
  if (model?.modality === 'world') return 'world-session';
  return 'text-to-image';
}

describe('103-model starter examples coverage & asset verification', () => {
  it('covers 100% of all 103 catalog models via getPlaygroundExample', () => {
    expect(catalog.models).toHaveLength(103);
    for (const model of catalog.models) {
      const op = primaryOperationForModel(model.id);
      const example = getPlaygroundExample(model.id, op);
      expect(example, `Missing starter example for ${model.id} (${op})`).toBeDefined();
      expect(example!.title.trim().length).toBeGreaterThan(0);
      expect(example!.settings.trim().length).toBeGreaterThan(0);
      expect(example!.notes.trim().length).toBeGreaterThan(0);
    }
    for (const op of ['text-to-image', 'image-edit', 'image-upscale'] as const) {
      expect(getPlaygroundExample('google/nano-banana-3', op)).toBeDefined();
    }
    for (const op of ['text-to-image', 'image-edit'] as const) {
      expect(getPlaygroundExample('kling/kling-image-4.0', op)).toBeDefined();
    }
    for (const op of ['text-to-video', 'image-to-video'] as const) {
      expect(getPlaygroundExample('kling/kling-4.5-preview', op)).toBeDefined();
    }
    expect(getPlaygroundExample('google/nano-banana-3', 'text-to-image')?.result?.src).toBe(
      '/playground-examples/nano-banana-3-astrolabe.webp',
    );
    expect(getPlaygroundExample('kling/kling-image-4.0', 'text-to-image')?.result?.src).toBe(
      '/playground-examples/kling-image-4-coffee-pour.webp',
    );
    const kling45T2v = getPlaygroundExample('kling/kling-4.5-preview', 'text-to-video');
    expect(kling45T2v?.result?.src).toBe('/playground-examples/kling-4-5-preview-bridge.mp4');
    expect(kling45T2v?.badgeLabel).toBe('Verified preview');
    expect(kling45T2v?.input.duration).toBe(3);
    const museVideo2T2v = getPlaygroundExample('meta/muse-video-2', 'text-to-video');
    expect(museVideo2T2v?.result?.src).toBe('/playground-examples/muse-video-2-diner.mp4');
    expect(museVideo2T2v?.badgeLabel).toBe('Verified preview');
    expect(museVideo2T2v?.input.duration).toBe(4);
    const seedance26T2v = getPlaygroundExample('bytedance/seedance-2.6', 'text-to-video');
    expect(seedance26T2v?.result?.src).toBe('/playground-examples/seedance-2-6-sailboat.mp4');
    expect(seedance26T2v?.badgeLabel).toBe('Verified preview');
    expect(seedance26T2v?.input.duration).toBe(4);
    for (const op of [
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
    ] as const) {
      expect(
        playgroundExamples[`bytedance/seedance-2.6:${op}`],
        `Missing exact starter example for bytedance/seedance-2.6:${op}`,
      ).toBeDefined();
    }

    // Alibaba CosyVoice v3 starter examples must use Singapore+Beijing verified system voices
    expect(playgroundExamples['alibaba/cosyvoice-v3-flash:text-to-speech']?.input.voice).toBe(
      'longanyang',
    );
    expect(playgroundExamples['alibaba/cosyvoice-v3-plus:text-to-speech']?.input.voice).toBe(
      'longanhuan',
    );

    // All 16 3D models and all 7 World models carry live-verified preview assets.
    const verified3dEntries = Object.entries(playgroundExamples).filter(
      ([, entry]) => entry?.result?.kind === '3d',
    );
    expect(verified3dEntries).toHaveLength(16);
    for (const [key, entry] of verified3dEntries) {
      expect(entry!.badgeLabel, key).toBe('Verified preview');
      expect(entry!.result?.publishedAt, key).toBe('2026-12-25');
    }

    const rapidEntry = playgroundExamples['tencent/hunyuan-3d-3.1-rapid:text-to-3d'];
    expect(rapidEntry?.input.texture).toBe(false);
    expect(String(rapidEntry?.input.prompt ?? '').length).toBeLessThanOrEqual(200);

    const verifiedWorldEntries = Object.entries(playgroundExamples).filter(
      ([key, entry]) => key.endsWith(':world-session') && entry?.result?.kind === 'video',
    );
    expect(verifiedWorldEntries).toHaveLength(7);
    const genieEntry = playgroundExamples['google/genie-4:world-session'];
    expect(genieEntry?.result?.src).toBe('/playground-examples/google-genie-4-village.mp4');
    expect(genieEntry?.result?.thumbnail).toBe('/playground-examples/google-genie-4-village.webp');
    expect(genieEntry?.badgeLabel).toBe('Verified preview');
    expect(playgroundExamples['robbyant/lingbot-world-2:world-session']?.license).toBe(
      'CC BY-NC-SA 4.0 — non-commercial research only',
    );
  });

  it('passes parseGenerationRequest for every starter entry in playgroundExamples', () => {
    const entries = Object.entries(playgroundExamples);
    expect(entries.length).toBeGreaterThanOrEqual(94);

    for (const [key, example] of entries) {
      expect(example).toBeDefined();
      const colonIdx = key.lastIndexOf(':');
      const modelId = key.slice(0, colonIdx);
      const operation = key.slice(colonIdx + 1) as Operation;

      const input = structuredClone(example!.input);
      if ((operation === 'video-edit' || operation === 'video-extend') && !input.sourceVideo) {
        input.sourceVideo = { assetKey: 'inputs/test/sample.mp4' };
      }
      if (operation === 'image-to-video' && !input.firstFrame && !input.keyframes?.length) {
        input.firstFrame = { assetKey: 'inputs/test/sample.png' };
      }
      if (
        operation === 'reference-to-video' &&
        !input.references?.length &&
        !input.elements?.length
      ) {
        input.references = [{ type: 'image', asset: { assetKey: 'inputs/test/sample.png' } }];
      }
      if (operation === 'image-to-3d' && !input.references?.length) {
        input.references = [{ type: 'image', asset: { assetKey: 'inputs/test/sample.png' } }];
      }
      if ((operation === '3d-retexture' || operation === '3d-rig') && !input.sourceMesh) {
        input.sourceMesh = { assetKey: 'inputs/test/sample.glb' };
      }

      expect(() =>
        parseGenerationRequest({
          modelId,
          operation,
          input,
        }),
      ).not.toThrow();
    }
  });

  it('references only existing local files under oss/apps/web/public/playground-examples/', () => {
    const publicRoot = resolve(ossDir, 'apps/web/public');
    for (const [key, example] of Object.entries(playgroundExamples)) {
      if (!example) continue;
      for (const media of [example.reference, example.result]) {
        if (!media) continue;
        if (media.src.startsWith('/')) {
          const diskPath = resolve(publicRoot, media.src.slice(1));
          expect(
            existsSync(diskPath),
            `Referenced local preview ${media.src} for ${key} does not exist at ${diskPath}`,
          ).toBe(true);
        }
      }
      if (example.result?.thumbnail?.startsWith('/')) {
        const thumbPath = resolve(publicRoot, example.result.thumbnail.slice(1));
        expect(
          existsSync(thumbPath),
          `Referenced local poster ${example.result.thumbnail} for ${key} does not exist at ${thumbPath}`,
        ).toBe(true);
      }
      if (example.result?.kind === 'video') {
        expect(example.result.thumbnail, `Missing poster thumbnail for video ${key}`).toMatch(
          /^\/playground-examples\/[a-z0-9-]+\.webp$/,
        );
        expect(example.result.publishedAt, `Missing verified publishedAt for video ${key}`).toMatch(
          /^\d{4}-\d{2}-\d{2}$/,
        );
      }
      if (example.result?.kind === '3d') {
        expect(example.result.src, `3D preview src for ${key} must be a .glb`).toMatch(
          /^\/playground-examples\/[a-z0-9-]+\.glb$/,
        );
        expect(example.result.thumbnail, `Missing poster thumbnail for 3D ${key}`).toMatch(
          /^\/playground-examples\/[a-z0-9-]+\.webp$/,
        );
        expect(example.result.publishedAt, `Missing verified publishedAt for 3D ${key}`).toMatch(
          /^\d{4}-\d{2}-\d{2}$/,
        );
      }
    }
  });

  it('has a small version of every picture, for cards', () => {
    const publicRoot = resolve(ossDir, 'apps/web/public');
    const pictures = Object.entries(playgroundExamples).filter(
      ([, example]) => example?.result && (example.result.kind ?? 'image') === 'image',
    );
    expect(pictures.length).toBeGreaterThan(0);
    for (const [key, example] of pictures) {
      const { src, thumbnail } = example!.result!;
      expect(thumbnail, `Missing small picture for ${key}`).toBe(
        src.replace(/\.webp$/, '-thumb.webp'),
      );
      const bytes = (path: string) => statSync(resolve(publicRoot, path.slice(1))).size;
      expect(bytes(thumbnail!), `${thumbnail} is not small`).toBeLessThan(bytes(src) * 0.6);
    }
  });

  it('renders PlaygroundExample disclosure cleanly across modalities', () => {
    const imageHtml = renderToStaticMarkup(
      createElement(PlaygroundExample, {
        modelId: 'openai/gpt-image-2',
        operation: 'image-edit',
        onLoad: () => {},
      }),
    );
    expect(imageHtml).toContain('Public example');
    expect(imageHtml).toContain('Change the season in a billboard scene');

    const ttsHtml = renderToStaticMarkup(
      createElement(PlaygroundExample, {
        modelId: 'minimax/speech-02-hd',
        operation: 'text-to-speech',
        onLoad: () => {},
      }),
    );
    expect(ttsHtml).toContain('Starter example');
    expect(ttsHtml).toContain('Expressive studio briefing voiceover');

    // Non-commercial research-only world model preserves explicit license attribution metadata.
    const lingbot = getPlaygroundExample('robbyant/lingbot-world-2', 'world-session');
    expect(lingbot?.license).toBe('CC BY-NC-SA 4.0 — non-commercial research only');
  });

  it('adapts fallback examples cleanly across operations without keeping incompatible aspectRatio/resolution/duration or defaults alongside size', () => {
    const adaptedVideoEdit = getPlaygroundExample('bfl/flux-3-video', 'video-edit');
    expect(adaptedVideoEdit).toBeDefined();
    expect(adaptedVideoEdit!.input.duration).toBeUndefined();

    for (const hwId of ['alibaba/happy-wan', 'alibaba/happy-wan-prime'] as const) {
      const hwT2v = getPlaygroundExample(hwId, 'text-to-video');
      expect(hwT2v).toBeDefined();
      expect(hwT2v!.badgeLabel).toBe('Verified preview');
      expect(hwT2v!.result?.kind).toBe('video');
      expect(hwT2v!.input.resolution).toBe('480p');
      expect(hwT2v!.input.duration).toBe(2);

      const hwEdit = getPlaygroundExample(hwId, 'video-edit');
      expect(hwEdit).toBeDefined();
      expect(hwEdit!.input.duration).toBeUndefined();
      expect(hwEdit!.input.aspectRatio).toBe('source');
      expect(hwEdit!.settings).toContain('Source duration');
      expect(hwEdit!.settings).not.toMatch(/\b5 seconds\b|16:9/);
    }

    const adaptedImageEdit = adaptExampleInputForOperation(
      {
        title: 'Test',
        settings: '1K',
        notes: 'Test',
        input: {
          prompt: 'Edit scene',
          aspectRatio: '21:9',
          size: { width: 1024, height: 1024 },
          resolution: '1K',
        },
      },
      'openai/gpt-image-2',
      'image-edit',
    );
    expect(adaptedImageEdit.size).toEqual({ width: 1024, height: 1024 });
    expect(adaptedImageEdit.resolution).toBeUndefined();
    expect(adaptedImageEdit.aspectRatio).toBeUndefined();

    const adaptedSourceToText = adaptExampleInputForOperation(
      {
        title: 'Test',
        settings: '720p',
        notes: 'Test',
        input: {
          prompt: 'Video',
          aspectRatio: 'source',
          resolution: '480p',
          duration: 2,
        },
      },
      'kling/kling-4.0',
      'text-to-video',
    );
    expect(adaptedSourceToText.aspectRatio).toBe('16:9');
    expect(adaptedSourceToText.resolution).toBe('720p');
    expect(adaptedSourceToText.duration).toBe(5);
  });

  it('enforces <= $25 USD cap and skips documented/weights-only models in generate-playground-previews.ts', () => {
    expect(() => parseBudgetConfirmUsd(['--confirm-budget-usd', '25'])).not.toThrow();
    expect(() => parseBudgetConfirmUsd(['--confirm-budget-usd', '26'])).toThrow();
    expect(() => parseBudgetConfirmUsd(['--confirm-budget-usd', '0'])).toThrow();

    const plan = buildPreviewGenerationPlan({ budgetMicros: MAX_PREVIEW_BUDGET_MICROS });
    expect(plan.budgetMicros).toBeLessThanOrEqual(25_000_000);
    expect(plan.totalEstimatedMicros).toBeLessThanOrEqual(25_000_000);
    expect(plan.totalReservationMicros).toBeLessThanOrEqual(25_000_000);
    expect(plan.totalReservationMicros).toBeGreaterThanOrEqual(plan.totalEstimatedMicros);
    expect(plan.totalEstimatedMicros).toBeGreaterThan(0);

    for (const item of plan.items) {
      if (item.status !== 'planned') continue;
      expect(item.routeId).toBeTruthy();
      expect(item.estimatedCostMicros).toBeGreaterThan(0);
      expect(item.reservationMicros).toBeGreaterThanOrEqual(item.estimatedCostMicros!);
      // Submitting the pinned preview request with maxCostMicros = reservationMicros must remain executable.
      const admitted = planGeneration(
        { ...item.request, maxCostMicros: item.reservationMicros! },
        { executableRouteIds: [item.routeId!] },
      );
      expect(admitted.selectedRouteId).toBe(item.routeId);
    }

    for (const skippedId of SKIPPED_DOCUMENTED_OR_WEIGHTS_ONLY_MODELS) {
      expect(
        plan.items.some((item) => item.modelId === skippedId && item.status === 'planned'),
      ).toBe(false);
    }

    const tinyPlan = buildPreviewGenerationPlan({ budgetMicros: 50_000 });
    expect(tinyPlan.totalEstimatedMicros).toBeLessThanOrEqual(50_000);
    expect(tinyPlan.totalReservationMicros).toBeLessThanOrEqual(50_000);
    expect(tinyPlan.items.some((item) => item.status === 'skipped-over-budget')).toBe(true);
  });

  it('submits token-billed previews with reservationMicros as maxCostMicros and enforces aggregate reservation caps', async () => {
    const workDir = await mkdtemp(join(temporary, 'preview-token-cap-'));
    const outDir = join(workDir, 'out');
    const statePath = join(workDir, 'state.json');
    const origin = 'https://gateway.example';
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

    const fullPlan = buildPreviewGenerationPlan({ budgetMicros: MAX_PREVIEW_BUDGET_MICROS });
    const tokenItem = fullPlan.items.find(
      (item) =>
        item.status === 'planned' &&
        item.estimatedCostMicros !== null &&
        item.reservationMicros !== null &&
        item.reservationMicros > item.estimatedCostMicros,
    );
    expect(tokenItem, 'Expected at least one token-billed flagship preview item').toBeDefined();

    // A budget between normal-case estimate and conservative reservation must refuse live submission.
    const underFundedPlan: PreviewGenerationPlan = {
      budgetMicros: tokenItem!.estimatedCostMicros!,
      totalEstimatedMicros: tokenItem!.estimatedCostMicros!,
      totalReservationMicros: tokenItem!.reservationMicros!,
      items: [tokenItem!],
    };
    let postedBodies: Array<Record<string, unknown>> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url === `${origin}/v1/generations` && init?.method === 'POST') {
        postedBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return new Response(
          JSON.stringify({
            id: 'job_token_preview_1',
            status: 'succeeded',
            deliveryStatus: 'available',
            settledMicros: tokenItem!.estimatedCostMicros!,
            outputs: [
              {
                outputIndex: 0,
                url: `${origin}/outputs/job_token_preview_1.png`,
                mediaType: 'image/png',
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url === `${origin}/outputs/job_token_preview_1.png`) {
        return new Response(pngBytes, { status: 200 });
      }
      throw new Error(`Unexpected fetch ${url}`);
    };

    const blockedRun = await runLivePreviewGeneration(underFundedPlan, {
      origin,
      apiKey: 'og_test_key',
      outDir,
      statePath,
      fetchImpl: mockFetch,
      pollIntervalMs: 0,
      maxPollAttempts: 2,
    });
    expect(postedBodies).toHaveLength(0);
    expect(blockedRun.completedSlugs).toEqual([]);

    // With budget >= reservationMicros, submission succeeds and passes reservationMicros as maxCostMicros.
    const fundedPlan: PreviewGenerationPlan = {
      budgetMicros: tokenItem!.reservationMicros!,
      totalEstimatedMicros: tokenItem!.estimatedCostMicros!,
      totalReservationMicros: tokenItem!.reservationMicros!,
      items: [tokenItem!],
    };
    const fundedRun = await runLivePreviewGeneration(fundedPlan, {
      origin,
      apiKey: 'og_test_key',
      outDir,
      statePath,
      fetchImpl: mockFetch,
      pollIntervalMs: 0,
      maxPollAttempts: 2,
    });
    expect(postedBodies).toHaveLength(1);
    expect(postedBodies[0]?.maxCostMicros).toBe(tokenItem!.reservationMicros);
    expect(fundedRun.completedSlugs).toEqual([tokenItem!.outputSlug]);
    const savedState = JSON.parse(await readFile(statePath, 'utf8')) as PreviewStateFile;
    expect(savedState.receipts[tokenItem!.outputSlug]?.reservationMicros).toBe(
      tokenItem!.reservationMicros,
    );
    expect(savedState.receipts[tokenItem!.outputSlug]?.estimatedCostMicros).toBe(
      tokenItem!.estimatedCostMicros,
    );
  });

  it('persists idempotency keys before POST, recovers lost responses via lookup, resumes polling, and never re-pays on restart', async () => {
    const workDir = await mkdtemp(join(temporary, 'preview-receipts-'));
    const outDir = join(workDir, 'out');
    const statePath = join(workDir, 'state.json');
    const origin = 'https://gateway.example';
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

    const basePlan = buildPreviewGenerationPlan({ budgetMicros: MAX_PREVIEW_BUDGET_MICROS });
    const firstPlanned = basePlan.items.find((item) => item.status === 'planned')!;
    const secondPlanned = basePlan.items.find(
      (item) => item.status === 'planned' && item.outputSlug !== firstPlanned.outputSlug,
    )!;
    const singlePlan: PreviewGenerationPlan = {
      budgetMicros: 5_000_000,
      totalEstimatedMicros: firstPlanned.estimatedCostMicros!,
      totalReservationMicros: firstPlanned.reservationMicros!,
      items: [firstPlanned],
    };

    // 1. Simulate lost response after server accepted the POST: key must ALREADY be on disk before fetch runs.
    let keySeenOnDiskBeforePost = '';
    let postCount = 0;
    const lostPostFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url === `${origin}/v1/generations` && init?.method === 'POST') {
        postCount += 1;
        const onDisk = JSON.parse(await readFile(statePath, 'utf8')) as PreviewStateFile;
        const persisted = onDisk.receipts[firstPlanned.outputSlug];
        expect(persisted?.status).toBe('submitted_unknown');
        expect(persisted?.jobId).toBeNull();
        const headerKey = (init.headers as Record<string, string>)['idempotency-key'];
        expect(persisted?.idempotencyKey).toBe(headerKey);
        keySeenOnDiskBeforePost = headerKey!;
        throw new Error('ECONNRESET');
      }
      throw new Error(`Unexpected fetch ${url}`);
    };

    const run1 = await runLivePreviewGeneration(singlePlan, {
      origin,
      apiKey: 'og_test_key',
      outDir,
      statePath,
      fetchImpl: lostPostFetch,
      pollIntervalMs: 0,
      maxPollAttempts: 2,
    });
    expect(postCount).toBe(1);
    expect(run1.uncertainSlugs).toEqual([firstPlanned.outputSlug]);
    expect(keySeenOnDiskBeforePost).toContain(`preview-${firstPlanned.outputSlug}-`);

    // 2. If lookup returns 404, restart must NOT switch keys or submit a replacement POST.
    let lookupCalls = 0;
    const notFoundFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      expect(init?.method ?? 'GET').toBe('GET');
      if (url.startsWith(`${origin}/v1/generations/lookup?`)) {
        lookupCalls += 1;
        expect(new URL(url).searchParams.get('idempotencyKey')).toBe(keySeenOnDiskBeforePost);
        return new Response(JSON.stringify({ error: { code: 'submission_not_found' } }), {
          status: 404,
        });
      }
      throw new Error(`Unexpected fetch ${url}`);
    };

    const run2 = await runLivePreviewGeneration(singlePlan, {
      origin,
      apiKey: 'og_test_key',
      outDir,
      statePath,
      fetchImpl: notFoundFetch,
      pollIntervalMs: 0,
      maxPollAttempts: 2,
    });
    expect(lookupCalls).toBe(1);
    expect(run2.uncertainSlugs).toEqual([firstPlanned.outputSlug]);

    // 3. When lookup returns the accepted job (still running), persist jobId and stop if polling times out.
    const makeJob = (status: Job['status'], deliveryStatus?: Job['deliveryStatus']): Job =>
      ({
        id: 'job_recovered_1',
        status,
        deliveryStatus,
        settledMicros: status === 'succeeded' ? 8000 : null,
        outputs:
          status === 'succeeded'
            ? [
                {
                  outputIndex: 0,
                  url: `${origin}/outputs/job_recovered_1.png`,
                  mediaType: 'image/png',
                },
              ]
            : [],
      }) as unknown as Job;

    const lookupRunningFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      expect(init?.method ?? 'GET').toBe('GET');
      if (url.startsWith(`${origin}/v1/generations/lookup?`)) {
        return new Response(JSON.stringify(makeJob('running')), { status: 200 });
      }
      if (url === `${origin}/v1/generations/job_recovered_1`) {
        return new Response(JSON.stringify(makeJob('running')), { status: 200 });
      }
      throw new Error(`Unexpected fetch ${url}`);
    };

    const run3 = await runLivePreviewGeneration(singlePlan, {
      origin,
      apiKey: 'og_test_key',
      outDir,
      statePath,
      fetchImpl: lookupRunningFetch,
      pollIntervalMs: 0,
      maxPollAttempts: 1,
    });
    expect(run3.uncertainSlugs).toEqual([firstPlanned.outputSlug]);
    const midState = JSON.parse(await readFile(statePath, 'utf8')) as PreviewStateFile;
    expect(midState.receipts[firstPlanned.outputSlug]?.jobId).toBe('job_recovered_1');
    expect(midState.receipts[firstPlanned.outputSlug]?.status).toBe('submitted');

    // 4. Restarting resumes GET /v1/generations/job_recovered_1 (zero POSTs), saves file, marks completed.
    const resumeCompleteFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      expect(init?.method ?? 'GET').toBe('GET');
      if (url === `${origin}/v1/generations/job_recovered_1`) {
        return new Response(JSON.stringify(makeJob('succeeded', 'available')), { status: 200 });
      }
      if (url === `${origin}/outputs/job_recovered_1.png`) {
        return new Response(pngBytes, { status: 200 });
      }
      throw new Error(`Unexpected fetch ${url}`);
    };

    const run4 = await runLivePreviewGeneration(singlePlan, {
      origin,
      apiKey: 'og_test_key',
      outDir,
      statePath,
      fetchImpl: resumeCompleteFetch,
      pollIntervalMs: 0,
      maxPollAttempts: 2,
    });
    expect(run4.completedSlugs).toEqual([firstPlanned.outputSlug]);
    expect(run4.recoveredSlugs).toEqual([firstPlanned.outputSlug]);
    expect(existsSync(join(outDir, `${firstPlanned.outputSlug}.png`))).toBe(true);

    // 5. Restarting again with both items skips the completed preview completely (0 POST for item 1).
    const twoItemPlan: PreviewGenerationPlan = {
      budgetMicros: 5_000_000,
      totalEstimatedMicros: firstPlanned.estimatedCostMicros! + secondPlanned.estimatedCostMicros!,
      totalReservationMicros: firstPlanned.reservationMicros! + secondPlanned.reservationMicros!,
      items: [firstPlanned, secondPlanned],
    };
    const postedSlugs: string[] = [];
    const secondRunFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url === `${origin}/v1/generations` && init?.method === 'POST') {
        const key = (init.headers as Record<string, string>)['idempotency-key'] ?? '';
        postedSlugs.push(key);
        return new Response(
          JSON.stringify({
            id: 'job_second_2',
            status: 'succeeded',
            deliveryStatus: 'available',
            settledMicros: 12000,
            outputs: [
              { outputIndex: 0, url: `${origin}/outputs/job_second_2.png`, mediaType: 'image/png' },
            ],
          }),
          { status: 200 },
        );
      }
      if (url === `${origin}/outputs/job_second_2.png`) {
        return new Response(pngBytes, { status: 200 });
      }
      throw new Error(`Unexpected fetch ${url}`);
    };

    const run5 = await runLivePreviewGeneration(twoItemPlan, {
      origin,
      apiKey: 'og_test_key',
      outDir,
      statePath,
      fetchImpl: secondRunFetch,
      pollIntervalMs: 0,
      maxPollAttempts: 2,
    });
    expect(run5.skippedSlugs).toEqual([firstPlanned.outputSlug]);
    expect(run5.completedSlugs).toEqual([secondPlanned.outputSlug]);
    expect(postedSlugs).toHaveLength(1);
    expect(postedSlugs[0]).toContain(`preview-${secondPlanned.outputSlug}-`);
    expect(run5.committedMicros).toBe(20000);
  });
});

describe('output gallery', () => {
  const modelId = 'bria/remove-background';
  const sample: GalleryExample = {
    id: 'one',
    modelId,
    operation: 'background-remove',
    title: 'Cutout',
    settings: 'PNG',
    kind: 'image',
    src: '/playground-examples/billboard-sunset.webp',
  };
  it('rejects ambiguous IDs within the edition and across starter results', () => {
    expect(() => collectExamples(catalog, [sample, { ...sample, title: 'Duplicate' }])).toThrow(
      'Duplicate gallery example ID: one',
    );
    const id = 'google/nano-banana-3:text-to-image';
    expect(() => collectExamples(catalog, [{ ...sample, id }])).toThrow(
      'Duplicate gallery example ID: ' + id,
    );
    expect(() => collectExamples(catalog, [{ ...sample, id: ' ' }])).toThrow('non-empty ID');
  });

  it('keeps distinct media-only results and drops mismatched and absent media', () => {
    const entries = collectExamples(catalog, [
      sample,
      { ...sample, id: 'two' },
      { ...sample, id: 'empty', src: '' },
      { ...sample, id: 'bad', operation: 'text-to-video' },
    ]);
    expect(matchingExamples(entries, modelId, 'background-remove').map((x) => x.id)).toEqual([
      'one',
      'two',
    ]);
    expect(matchingExamples(entries, modelId, 'text-to-video')).toEqual([]);
    expect(promptIdeas(catalog, entries, modelId, 'background-remove')).toEqual([]);
  });
  it('keeps prompt ideas operation-specific and excludes incompatible prompt fields', () => {
    const entry: GalleryExample = {
      ...sample,
      modelId: 'clarity/clarity-upscaler',
      operation: 'image-upscale',
      prompt: 'Restore fine detail.',
    };
    expect(promptIdeas(catalog, [entry], 'google/nano-banana-3', 'image-upscale')).toEqual([]);
    const entries = collectExamples(catalog);
    const ideas = promptIdeas(catalog, entries, 'openai/gpt-image-2', 'text-to-image');
    expect(ideas.some((i) => i.model.id === 'google/nano-banana-3')).toBe(true);
    expect(
      ideas.every(
        (i) => i.model.id !== 'openai/gpt-image-2' && i.example.operation === 'text-to-image',
      ),
    ).toBe(true);
    expect(matchingExamples(entries, 'bytedance/seedance-2.5-flash', 'image-to-video')).toEqual([]);
  });
});
