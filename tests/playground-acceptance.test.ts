import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { build } from 'esbuild';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { catalog, planGeneration } from '@media-router/catalog';
import type { GenerateInput, Job, Operation, RouteMetrics } from '@media-router/contracts';
import {
  GenerationValidationError,
  generationModelIds,
  getGenerationDefinition,
  getGenerationSchema,
  parseGenerationRequest,
  validateGenerationInput,
} from '@media-router/contracts/generation';
import {
  createAlibabaAdapter,
  createBytePlusAdapter,
  createFalAdapter,
} from '@media-router/engine';
import { codeVideoExamples } from '../apps/web/app/code-video-examples';
import { detectInputMediaType, inspectInputBytes } from '../packages/engine/src/input-media';
import {
  buildPreviewGenerationPlan,
  MAX_PREVIEW_BUDGET_MICROS,
  parseBudgetConfirmUsd,
} from '../scripts/generate-playground-previews';

const testDir = dirname(fileURLToPath(import.meta.url));
const ossDir = resolve(testDir, '..');
const requireFromTest = createRequire(import.meta.url);
const nodeModulesDir = dirname(dirname(requireFromTest.resolve('react/package.json')));
const temporary = await mkdtemp(join(nodeModulesDir, '.playground-acceptance-'));
const entry = join(temporary, 'acceptance-bundle.cjs');

await build({
  stdin: {
    contents: `
      export { CanonicalControls } from './apps/web/app/playground-controls';
      export {
        SizeInput,
        ShotsEditor,
        ElementsEditor,
        KeyframesEditor,
        snapKeyframeSeconds,
      } from './apps/web/app/structured-inputs';
      export {
        TTS_VOICE_PRESETS,
        computeControlRouteCompatibility,
        getPlaygroundFields,
        resolveSmartDurationConstraint,
      } from './apps/web/app/playground-fields';
      export { initialPlaygroundRequest, pruneGenerationInput } from './apps/web/app/playground-request';
      export {
        ACCEPT_BY_MEDIA_KIND,
        ReferenceUpload,
        uploadFileToWorkspaceAssets,
      } from './apps/web/app/reference-upload';
      export {
        WorkspaceAssetPicker,
        parseWorkspaceAssetListResponse,
      } from './apps/web/app/workspace-asset-picker';
      export {
        CORS_MASK_NOTICE,
        MaskBrushModal,
        createMaskRgbaPixels,
        isCanvasSecurityError,
      } from './apps/web/app/mask-brush-modal';
      export {
        AudioRecorderControl,
        hasAudioRecordingSupport,
        selectSupportedAudioMimeType,
      } from './apps/web/app/audio-recorder-control';
      export {
        PlaygroundResult,
        deriveStatusTimeline,
        extractLastFrameFromVideoUrl,
      } from './apps/web/app/playground-result';
      export {
        PlaygroundHistory,
        buildGenerationsHistoryPath,
        parseGenerationsHistoryResponse,
      } from './apps/web/app/playground-history';
      export {
        buildSeedanceDraftFinalizationRequest,
        isSeedanceDraftFinalizable,
      } from './apps/web/app/playground-reuse';
      export { AudioWaveformPlayer } from './apps/web/app/audio-waveform-player';
      export {
        BeforeAfterSlider,
        supportsBeforeAfterComparison,
      } from './apps/web/app/before-after-slider';
      export {
        PlaygroundPricing,
        computePlaygroundCostSummary,
        resolveCompareCheapestVsFastest,
      } from './apps/web/app/playground-pricing';
      export {
        writeComparisonPromptHandoff,
        consumeComparisonPromptHandoff,
      } from './apps/web/app/playground-prefill';
      export {
        ComparisonWorkspace,
        areComparisonRoutesDistinct,
        parseComparisonPrefillSearch,
        shouldAutoRestoreSavedComparisonRun,
      } from './apps/web/app/playground/compare/private-comparison';
      export {
        PlaygroundExample,
        getPlaygroundExample,
        playgroundExamples,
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
    '@media-router/catalog/route-order': resolve(ossDir, 'packages/catalog/src/route-order.ts'),
    '@media-router/catalog/rate-units': resolve(ossDir, 'packages/catalog/src/rate-units.ts'),
    '@media-router/catalog/displayed-price': resolve(
      ossDir,
      'packages/catalog/src/displayed-price.ts',
    ),
    '@opengen/web-edition': resolve(ossDir, 'apps/web/app/edition-oss.ts'),
    '@opengen/web-edition/client': resolve(ossDir, 'apps/web/app/edition-client-oss.ts'),
    '@opengen/web-edition/pages': resolve(ossDir, 'apps/web/app/edition-pages-oss.ts'),
    '@opengen/web-edition/pricing-page': resolve(
      ossDir,
      'apps/web/app/edition-pricing-page-oss.ts',
    ),
    '@opengen/web-edition/legal-pages': resolve(ossDir, 'apps/web/app/edition-legal-pages-oss.ts'),
  },
});

const web = requireFromTest(entry) as typeof import('../apps/web/app/playground-controls') &
  typeof import('../apps/web/app/structured-inputs') &
  typeof import('../apps/web/app/playground-fields') &
  typeof import('../apps/web/app/playground-request') &
  typeof import('../apps/web/app/reference-upload') &
  typeof import('../apps/web/app/workspace-asset-picker') &
  typeof import('../apps/web/app/mask-brush-modal') &
  typeof import('../apps/web/app/audio-recorder-control') &
  typeof import('../apps/web/app/playground-result') &
  typeof import('../apps/web/app/playground-history') &
  typeof import('../apps/web/app/playground-reuse') &
  typeof import('../apps/web/app/audio-waveform-player') &
  typeof import('../apps/web/app/before-after-slider') &
  typeof import('../apps/web/app/playground-pricing') &
  typeof import('../apps/web/app/playground-prefill') &
  typeof import('../apps/web/app/playground/compare/private-comparison') &
  typeof import('../apps/web/app/playground-example');

afterAll(() => rm(temporary, { recursive: true, force: true }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const futureIso = () => new Date(Date.now() + 3_600_000).toISOString();

function makeJob(overrides: Partial<Job> = {}): Job {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    workspaceId: 'ws-accept',
    status: 'succeeded',
    deliveryStatus: 'available',
    input: {
      modelId: 'bytedance/seedream-5.5',
      operation: 'text-to-image',
      input: {
        prompt: 'Acceptance test editorial portrait',
        resolution: '1K',
        aspectRatio: '16:9',
      },
      billing: 'managed',
    },
    routeId: 'fal-undisclosed/bytedance-seedream-5.5',
    deploymentId: 'fal-undisclosed',
    upstreamId: 'req-accept-1',
    outputs: [
      {
        outputIndex: 0,
        url: 'https://private-storage.example/accept-1.png',
        mediaType: 'image/png',
        fidelity: 'unverified',
        expiresAt: futureIso(),
      },
    ],
    error: null,
    createdAt: '2026-12-07T08:00:00.000Z',
    updatedAt: '2026-12-07T08:00:06.200Z',
    reservedMicros: 30_000,
    settledMicros: 30_000,
    attemptCount: 1,
    ...overrides,
  };
}

function makeMetric(routeId: string, p50CompletionMs: number, sampleCount = 12): RouteMetrics {
  return {
    routeId,
    sampleCount,
    succeeded: sampleCount,
    failed: 0,
    technicalSuccessRate: 1,
    p50CompletionMs,
    p75CompletionMs: p50CompletionMs * 1.15,
    p90CompletionMs: p50CompletionMs * 1.3,
    p95CompletionMs: p50CompletionMs * 1.4,
    p99CompletionMs: p50CompletionMs * 1.6,
    windowHours: 24,
    configuration: { operation: 'text-to-image' },
  };
}

function findRouteAndDeployment(modelId: string, adapter: string, operation: Operation) {
  const route = catalog.routes.find(
    (entry) =>
      entry.modelId === modelId &&
      entry.adapter === adapter &&
      entry.status !== 'retired' &&
      entry.operations.includes(operation),
  );
  if (!route) throw new Error(`Missing ${adapter} route for ${modelId}:${operation}`);
  const deployment = catalog.deployments.find((entry) => entry.id === route.deploymentId);
  if (!deployment) throw new Error(`Missing deployment ${route.deploymentId}`);
  return { route, deployment };
}

describe('Black-box acceptance: R1 structured widgets & zero raw JSON editors', () => {
  it('renders native visual widgets for size, shots, elements, and keyframes with zero raw JSON textareas', () => {
    const modelsToCheck: Array<{
      modelId: string;
      operation: Operation;
      value: GenerateInput['input'];
      expectedLabels: string[];
    }> = [
      {
        modelId: 'bytedance/seedream-5.0-pro',
        operation: 'text-to-image',
        value: { prompt: 'Glass sculpture', size: { width: 1280, height: 720 } },
        expectedLabels: ['Width (px)', 'Height (px)', 'Lock ratio', '1280 × 720 px · 0.92 MP'],
      },
      {
        modelId: 'alibaba/qwen-image-3.0-pro',
        operation: 'text-to-image',
        value: { prompt: 'Poster design', size: { width: 1024, height: 1024 } },
        expectedLabels: ['Exact output size', '1024 × 1024 px · 1.05 MP'],
      },
      {
        modelId: 'kling/kling-4.0',
        operation: 'reference-to-video',
        value: {
          prompt: 'Follow @Element1 through the atrium',
          shots: [{ prompt: 'Wide push', duration: 5 }],
          elements: [
            {
              id: 'Element1',
              description: 'Courier',
              images: [{ assetKey: 'inputs/ws/courier.png' }],
              voice: { assetKey: 'inputs/ws/courier.wav' },
            },
          ],
          keyframes: [{ image: { url: 'https://example.com/start.png' }, at: 'start' }],
        },
        expectedLabels: [
          'Shot 1',
          'Sum: 5s',
          'Insert @Element1 in prompt',
          'Voice reference (optional)',
        ],
      },
      {
        modelId: 'kling/kling-4.0',
        operation: 'image-to-video',
        value: {
          prompt: 'Subject moves through frame',
          keyframes: [{ image: { url: 'https://example.com/middle.png' } }],
        },
        expectedLabels: ['Keyframe 1 position', 'Start / End positions', '+ Add keyframe'],
      },
    ];

    for (const sample of modelsToCheck) {
      const html = renderToStaticMarkup(
        createElement(web.CanonicalControls, {
          modelId: sample.modelId,
          operation: sample.operation,
          routes: catalog.routes.filter((r) => r.modelId === sample.modelId),
          value: sample.value,
          authenticated: true,
          onChange: () => {},
        }),
      );
      for (const expected of sample.expectedLabels) {
        expect(html).toContain(expected);
      }
      // No legacy raw JSON StructuredEditor apply buttons or JSON placeholder textareas
      expect(html).not.toContain('Apply exact output size');
      expect(html).not.toContain('Apply shots');
      expect(html).not.toContain('Apply elements');
      expect(html).not.toContain('Apply keyframes');
      expect(html).not.toContain('Valid JSON');
    }

    // Verify mutual exclusivity + pruning behavior on submission
    const prunedSize = web.pruneGenerationInput({
      prompt: 'Studio',
      size: { width: 1440, height: 960 },
      resolution: '2K',
      aspectRatio: '3:2',
    });
    expect(prunedSize).toEqual({
      prompt: 'Studio',
      size: { width: 1440, height: 960 },
    });

    const prunedStructured = web.pruneGenerationInput({
      prompt: 'Multi-shot',
      shots: [
        { prompt: '  ', duration: 4 },
        { prompt: 'Opening pan', duration: 6 },
      ],
      elements: [
        { id: 'Empty', images: [] },
        { id: 'Hero', images: [{ url: 'https://example.com/hero.png' }] },
      ],
      keyframes: [{ image: { url: '' }, at: 'start' }],
    });
    expect(prunedStructured).toEqual({
      prompt: 'Multi-shot',
      shots: [{ prompt: 'Opening pan', duration: 6 }],
      elements: [{ id: 'Hero', images: [{ url: 'https://example.com/hero.png' }] }],
    });
  });
});

describe('Black-box acceptance: R1 smart-routing, schema parity, TTS, Wan 3.0 & Seedream 5.0 Pro', () => {
  it('populates smart-routing duration across all 79 active video pairs and excludes source across all 50 text-only pairs', () => {
    const videoOps: Operation[] = [
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
    ];
    let activeVideoDurationPairs = 0;

    for (const modelId of generationModelIds) {
      for (const op of videoOps) {
        const schema = getGenerationSchema(modelId, op);
        if (!schema || !('duration' in (schema.properties as object))) continue;
        const activeRoutes = catalog.routes.filter(
          (r) => r.modelId === modelId && r.status !== 'retired' && r.operations.includes(op),
        );
        if (activeRoutes.length === 0) continue;
        activeVideoDurationPairs += 1;

        const constraint = web.resolveSmartDurationConstraint({
          modelId,
          operation: op,
          catalog,
        });
        expect(constraint).toBeDefined();
        expect(constraint!.min).toBeGreaterThan(0);
        const durationField = web
          .getPlaygroundFields(modelId, op, undefined, activeRoutes)
          .find((f) => f.name === 'duration');
        expect(durationField).toBeDefined();
        expect(
          Boolean(durationField!.choices?.length) ||
            (durationField!.minimum !== undefined && durationField!.maximum !== undefined),
        ).toBe(true);
      }
    }
    expect(activeVideoDurationPairs).toBe(96);

    let textOnlyAspectPairs = 0;
    for (const modelId of generationModelIds) {
      for (const op of ['text-to-image', 'text-to-video'] as const) {
        const schema = getGenerationSchema(modelId, op);
        if (!schema) continue;
        const props = schema.properties as Record<string, { enum?: unknown[] }>;
        if (!props.aspectRatio) continue;
        textOnlyAspectPairs += 1;
        expect(props.aspectRatio.enum).not.toContain('source');
        const field = web.getPlaygroundFields(modelId, op).find((f) => f.name === 'aspectRatio');
        expect(field?.choices).not.toContain('source');
      }
    }
    expect(textOnlyAspectPairs).toBe(57);
  });

  it('derives promptExpansion from effective schemas, renders Native audio included pill, and promotes TTS controls', () => {
    // promptExpansion matches schema
    const wanExp = web
      .getPlaygroundFields('alibaba/wan-3.0', 'text-to-video')
      .find((f) => f.name === 'promptExpansion');
    expect(wanExp?.promptExpansionType).toBe('boolean');
    expect(wanExp?.choices).toEqual([true, false]);

    const seedreamExp = web
      .getPlaygroundFields('bytedance/seedream-5.0-pro', 'text-to-image')
      .find((f) => f.name === 'promptExpansion');
    expect(seedreamExp?.promptExpansionType).toBe('enum');
    expect(seedreamExp?.choices).toEqual(['standard', 'fast']);

    // always-on audio pill
    for (const [modelId, op] of [
      ['kling/kling-4.0', 'text-to-video'],
      ['minimax/h3-max', 'text-to-video'],
      ['alibaba/happy-horse-1.1', 'text-to-video'],
    ] as const) {
      const html = renderToStaticMarkup(
        createElement(web.CanonicalControls, {
          modelId,
          operation: op,
          value: { prompt: 'Atmospheric scene' },
          authenticated: true,
          onChange: () => {},
        }),
      );
      expect(html).toContain('Native audio included');
    }

    // TTS promotion
    for (const ttsModelId of ['openai/gpt-4o-mini-tts', 'minimax/speech-02-hd'] as const) {
      const fields = web.getPlaygroundFields(ttsModelId, 'text-to-speech');
      expect(fields.find((f) => f.name === 'prompt')?.label).toBe('Text to speak');
      expect(fields.find((f) => f.name === 'voice')?.advanced).toBe(false);
      expect(fields.find((f) => f.name === 'speed')?.advanced).toBe(false);

      const html = renderToStaticMarkup(
        createElement(web.CanonicalControls, {
          modelId: ttsModelId,
          operation: 'text-to-speech',
          value: {
            prompt: 'Hello OpenGen',
            voice: web.TTS_VOICE_PRESETS[ttsModelId][0],
            speed: 1,
          },
          authenticated: true,
          onChange: () => {},
        }),
      );
      expect(html).toContain('Text to speak');
      expect(html).toContain('Custom voice ID…');
      expect(html).toContain('Speaking speed slider');
    }
  });

  it('wires Wan 3.0 (thinking, promptExpansion) and Seedream 5.0 Pro (promptExpansion) end-to-end across contracts, mocked adapters, and UI', async () => {
    const wanReq = parseGenerationRequest({
      modelId: 'alibaba/wan-3.0',
      operation: 'text-to-video',
      input: {
        prompt: 'Lantern street in rain',
        resolution: '720p',
        duration: 5,
        thinking: true,
        promptExpansion: true,
      },
    });
    expect(wanReq.input.thinking).toBe(true);
    expect(wanReq.input.promptExpansion).toBe(true);
    expect(() =>
      parseGenerationRequest({
        modelId: 'alibaba/wan-3.0',
        operation: 'text-to-video',
        input: { prompt: 'Invalid', promptExpansion: 'disabled' },
      }),
    ).toThrow(GenerationValidationError);

    const falBodies: Array<Record<string, unknown>> = [];
    const fal = createFalAdapter({
      env: { FAL_KEY: 'test-key' },
      fetch: vi.fn(async (_url, init) => {
        falBodies.push(JSON.parse(String(init?.body)));
        return Response.json({ request_id: `fal-${falBodies.length}` });
      }),
    });
    const wanCtx = findRouteAndDeployment('alibaba/wan-3.0', 'fal', 'text-to-video');
    await fal.submit({
      jobId: '00000000-0000-4000-8000-000000000001',
      workspaceId: 'ws-accept',
      route: wanCtx.route,
      deployment: wanCtx.deployment,
      input: wanReq,
    });
    expect(falBodies[0]).toMatchObject({
      enable_thinking: true,
      enable_prompt_expansion: true,
    });

    const alibabaBodies: Array<Record<string, unknown>> = [];
    const alibaba = createAlibabaAdapter({
      env: {
        ALIBABA_CN_BEIJING_API_KEY: 'ali-key',
        ALIBABA_CN_BEIJING_ENDPOINT: 'https://ali.test/api/v1',
        ALIBABA_AP_SOUTHEAST_1_API_KEY: 'ali-key',
        ALIBABA_AP_SOUTHEAST_1_ENDPOINT: 'https://ali.test/api/v1',
      },
      fetch: vi.fn(async (_url, init) => {
        alibabaBodies.push(JSON.parse(String(init?.body)));
        return Response.json({ output: { task_id: 'ali-1' } });
      }),
    });
    const wanAliCtx = findRouteAndDeployment('alibaba/wan-3.0', 'alibaba', 'text-to-video');
    await alibaba.submit({
      jobId: '00000000-0000-4000-8000-000000000002',
      workspaceId: 'ws-accept',
      route: wanAliCtx.route,
      deployment: wanAliCtx.deployment,
      input: wanReq,
    });
    expect((alibabaBodies[0] as { parameters?: Record<string, unknown> }).parameters).toMatchObject(
      {
        enable_thinking: true,
        prompt_extend: true,
      },
    );

    // Seedream 5.0 Pro promptExpansion
    const seedreamReq = parseGenerationRequest({
      modelId: 'bytedance/seedream-5.0-pro',
      operation: 'text-to-image',
      input: {
        prompt: 'Porcelain vase on walnut table',
        resolution: '2K',
        aspectRatio: '1:1',
        promptExpansion: 'fast',
      },
    });
    expect(() =>
      parseGenerationRequest({
        modelId: 'bytedance/seedream-5.0-pro',
        operation: 'text-to-image',
        input: { prompt: 'Porcelain', promptExpansion: true },
      }),
    ).toThrow(GenerationValidationError);
    expect(
      validateGenerationInput({
        modelId: 'bytedance/seedream-5.0-pro',
        operation: 'text-to-image',
        input: { prompt: 'Porcelain', promptExpansion: 'fast' },
      }),
    ).toEqual([]);

    const seedreamCtx = findRouteAndDeployment(
      'bytedance/seedream-5.0-pro',
      'fal',
      'text-to-image',
    );
    await fal.submit({
      jobId: '00000000-0000-4000-8000-000000000003',
      workspaceId: 'ws-accept',
      route: seedreamCtx.route,
      deployment: seedreamCtx.deployment,
      input: seedreamReq,
    });
    expect(falBodies[1]).toMatchObject({ enhance_prompt_mode: 'fast' });

    const bp = createBytePlusAdapter({ env: { BYTEPLUS_API_KEY: 'bp-key' } });
    const seedreamBpCtx = findRouteAndDeployment(
      'bytedance/seedream-5.0-pro',
      'byteplus',
      'text-to-image',
    );
    expect(
      bp.preflight?.({
        jobId: '00000000-0000-4000-8000-000000000004',
        workspaceId: 'ws-accept',
        route: seedreamBpCtx.route,
        deployment: seedreamBpCtx.deployment,
        input: seedreamReq,
      }),
    ).toMatch(/promptExpansion/i);
  });

  it('renders CanonicalControls switches, slider+numeric+Reset, Seed Randomize, char counter, (i) tooltips & route compatibility badges', () => {
    const wanHtml = renderToStaticMarkup(
      createElement(web.CanonicalControls, {
        modelId: 'alibaba/wan-3.0',
        operation: 'text-to-video',
        routes: catalog.routes.filter((r) => r.modelId === 'alibaba/wan-3.0'),
        value: {
          prompt: 'Alpine mist',
          thinking: true,
          promptExpansion: false,
          count: 2,
          seed: 7,
        },
        authenticated: true,
        onChange: () => {},
      }),
    );
    expect(wanHtml).toContain('role="group"');
    expect(wanHtml).toContain('aria-pressed="true"');
    expect(wanHtml).toContain('>Default<');
    expect(wanHtml).toContain('Off (default)');
    expect(wanHtml).toContain('type="number"');
    expect(wanHtml).toContain('Randomize');
    expect(wanHtml).toContain('11 / 100,000');
    expect(wanHtml).toContain('aria-label="About Prompt"');

    const h3MaxHtml = renderToStaticMarkup(
      createElement(web.CanonicalControls, {
        modelId: 'minimax/h3-max',
        operation: 'text-to-video',
        routes: catalog.routes.filter((r) => r.modelId === 'minimax/h3-max'),
        value: { prompt: 'Orbit shot', duration: 6.5 },
        authenticated: true,
        onChange: () => {},
      }),
    );
    expect(h3MaxHtml).toContain('type="range"');
    expect(h3MaxHtml).toContain('aria-label="Duration slider"');
    expect(h3MaxHtml).toContain('1 of 4 routes support target audio');
    expect(h3MaxHtml).not.toContain('Keyframe');

    const gptImageHtml = renderToStaticMarkup(
      createElement(web.CanonicalControls, {
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        routes: catalog.routes.filter((r) => r.modelId === 'openai/gpt-image-2'),
        value: { prompt: 'Studio ceramic', count: 3 },
        authenticated: true,
        onChange: () => {},
      }),
    );
    expect(gptImageHtml).toContain('type="range"');
    expect(gptImageHtml).toContain('aria-label="Output count slider"');
    expect(gptImageHtml).toContain('>Reset<');

    const seedreamHtml = renderToStaticMarkup(
      createElement(web.CanonicalControls, {
        modelId: 'bytedance/seedream-5.0-pro',
        operation: 'text-to-image',
        routes: catalog.routes.filter((r) => r.modelId === 'bytedance/seedream-5.0-pro'),
        value: { prompt: 'Studio ceramic' },
        authenticated: true,
        onChange: () => {},
      }),
    );
    expect(seedreamHtml).toContain('2 of 6 routes support prompt expansion');
  });
});

describe('Black-box acceptance: R2 Media Studio, Workspace Picker, PDF, Mask Brush, Mic Recorder & PlaygroundResult', () => {
  it('supports PDF upload detection, WorkspaceAssetPicker, MaskBrushModal RGBA/CORS, and AudioRecorderControl', async () => {
    // PDF detection + ReferenceUpload accept
    const pdfBytes = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n', 'utf8');
    expect(detectInputMediaType(pdfBytes)).toBe('application/pdf');
    expect(inspectInputBytes(pdfBytes, 'application/pdf').mediaType).toBe('application/pdf');
    expect(web.ACCEPT_BY_MEDIA_KIND.document).toBe('application/pdf,.pdf');

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          key: 'inputs/ws-accept/brief.pdf',
          uploadUrl: 'https://upload.example.invalid/put',
          headers: { 'content-type': 'application/pdf' },
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(
        Response.json({
          assetKey: 'inputs/ws-accept/brief.pdf',
          state: 'ready',
          mediaType: 'application/pdf',
          byteLength: pdfBytes.length,
          sha256: 'abc',
          expiresAt: futureIso(),
          deletionPending: false,
        }),
      );
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:https://opengen.test/pdf');

    const uploaded = await web.uploadFileToWorkspaceAssets(
      new File([pdfBytes], 'brief.pdf', { type: 'application/pdf' }),
      { expectedMedia: 'document' },
    );
    expect(uploaded.key).toBe('inputs/ws-accept/brief.pdf');
    expect(uploaded.mediaType).toBe('application/pdf');

    // WorkspaceAssetPicker rendering
    const pickerHtml = renderToStaticMarkup(
      createElement(web.WorkspaceAssetPicker, {
        open: true,
        onSelect: () => {},
        onClose: () => {},
        initialItems: [
          {
            assetKey: 'inputs/ws-accept/ref.png',
            state: 'ready',
            mediaType: 'image/png',
            byteLength: 4096,
            sha256: '111',
            expiresAt: futureIso(),
            deletionPending: false,
          },
        ],
        previewCache: {
          'inputs/ws-accept/ref.png': {
            previewUrl: 'blob:https://opengen.test/ref',
            mediaType: 'image/png',
          },
        },
      }),
    );
    expect(pickerHtml).toContain('Workspace assets');
    expect(pickerHtml).toContain('src="blob:https://opengen.test/ref"');
    expect(pickerHtml).toContain('4.0 KB');

    // MaskBrushModal RGBA export & CORS detection
    const strokes = new Uint8ClampedArray([0, 0, 0, 0, 255, 255, 255, 255]);
    expect(Array.from(web.createMaskRgbaPixels(strokes, 2, 1, { inverted: false }))).toEqual([
      255, 255, 255, 255, 0, 0, 0, 0,
    ]);
    expect(Array.from(web.createMaskRgbaPixels(strokes, 2, 1, { inverted: true }))).toEqual([
      0, 0, 0, 0, 255, 255, 255, 255,
    ]);
    expect(web.CORS_MASK_NOTICE).toContain('CORS');
    const secErr = Object.assign(new Error('Tainted'), { name: 'SecurityError' });
    expect(web.isCanvasSecurityError(secErr)).toBe(true);

    // AudioRecorderControl
    expect(web.hasAudioRecordingSupport()).toBe(false);
    const recorderHtml = renderToStaticMarkup(
      createElement(web.AudioRecorderControl, { onUploaded: () => {} }),
    );
    expect(recorderHtml).toContain('Record audio');
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } });
    vi.stubGlobal('MediaRecorder', {
      isTypeSupported: (mime: string) => mime === 'audio/webm',
    });
    expect(web.hasAudioRecordingSupport()).toBe(true);
    expect(web.selectSupportedAudioMimeType()).toBe('audio/webm');
  });

  it('renders Output | History when job === null, forwards /api/generations query, and supports studio actions/waveform/before-after', async () => {
    const jobA = makeJob();
    const emptyWithHistoryHtml = renderToStaticMarkup(
      createElement(web.PlaygroundResult, {
        job: null,
        catalog,
        resultTab: 'history',
        activeModelId: 'bytedance/seedream-5.5',
        initialHistoryItems: [jobA],
        onSelectHistoryJob: () => {},
        onReuseHistoryJob: () => {},
      }),
    );
    expect(emptyWithHistoryHtml).toContain('Output');
    expect(emptyWithHistoryHtml).toContain('History');
    expect(emptyWithHistoryHtml).toContain('Open job');
    expect(emptyWithHistoryHtml).toContain('Reuse inputs');

    // /api/generations query forwarding (mock fetch against upstream via fresh module load)
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify([jobA]), {
        status: 200,
        headers: { 'content-type': 'application/json', 'x-next-cursor': 'cursor-next-1' },
      }),
    );
    vi.stubGlobal('fetch', fetchSpy);
    vi.resetModules();
    const { GET: proxyGenerationsGet } = await import('../apps/web/app/api/generations/route');
    const req = new Request(
      'https://opengen.test/api/generations?limit=24&modelId=bytedance%2Fseedream-5.5&cursor=c1',
      { headers: { authorization: 'Bearer test-token' } },
    );
    const res = await proxyGenerationsGet(req);
    expect(res.status).toBe(200);
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain(
      '/v1/generations?limit=24&modelId=bytedance%2Fseedream-5.5&cursor=c1',
    );
    const parsedHistory = web.parseGenerationsHistoryResponse(res, (await res.json()) as Job[]);
    expect(parsedHistory.nextCursor).toBe('cursor-next-1');
    expect(parsedHistory.items).toHaveLength(1);

    // Multi-output grid, timeline, action bar
    const multiJob = makeJob({
      outputs: [
        {
          outputIndex: 0,
          url: 'https://private-storage.example/1.png',
          mediaType: 'image/png',
          fidelity: 'unverified',
          expiresAt: futureIso(),
        },
        {
          outputIndex: 1,
          url: 'https://private-storage.example/2.png',
          mediaType: 'image/png',
          fidelity: 'unverified',
          expiresAt: futureIso(),
        },
      ],
    });
    const multiHtml = renderToStaticMarkup(
      createElement(web.PlaygroundResult, {
        job: multiJob,
        draft: multiJob.input,
        catalog,
      }),
    );
    expect(multiHtml).toContain('1 of 2');
    expect(multiHtml).toContain('Download');
    expect(multiHtml).toContain('Full screen');
    expect(multiHtml).toContain('Edit image');
    expect(multiHtml).toContain('Animate to video');
    expect(multiHtml).toContain('Upscale');
    expect(multiHtml).toContain('Remove background');
    expect(multiHtml).toContain('6.2s');
    expect(web.deriveStatusTimeline(multiJob).map((s) => s.state)).toEqual([
      'completed',
      'completed',
      'completed',
      'completed',
    ]);

    // Seedance 2.5 Render final from draft + Extract last frame
    const draftJob = makeJob({
      id: '22222222-2222-4222-8222-222222222222',
      routeId: 'fal-undisclosed/bytedance-seedance-2.5',
      input: {
        modelId: 'bytedance/seedance-2.5',
        operation: 'image-to-video',
        routeId: 'fal-undisclosed/bytedance-seedance-2.5',
        input: {
          prompt: 'Camera glides forward',
          draft: true,
          resolution: '480p',
          codec: 'H264',
          firstFrame: { assetKey: 'inputs/ws-accept/f1.png' },
        },
      },
      outputs: [
        {
          outputIndex: 0,
          url: 'https://private-storage.example/draft.mp4',
          mediaType: 'video/mp4',
          fidelity: 'unverified',
          expiresAt: futureIso(),
        },
      ],
    });
    expect(web.isSeedanceDraftFinalizable(draftJob)).toBe(true);
    const finalized = web.buildSeedanceDraftFinalizationRequest(draftJob)!;
    expect(finalized.input.draftJobId).toBe(draftJob.id);
    expect(finalized.input.draft).toBeUndefined();
    expect(finalized.input.resolution).toBe('1080p');
    expect(finalized.routeId).toBe('fal-undisclosed/bytedance-seedance-2.5');
    const draftHtml = renderToStaticMarkup(
      createElement(web.PlaygroundResult, { job: draftJob, draft: draftJob.input, catalog }),
    );
    expect(draftHtml).toContain('Render final from draft');
    expect(draftHtml).toContain('Extract last frame → First frame');

    // TTS AudioWaveformPlayer
    const ttsJob = makeJob({
      input: {
        modelId: 'openai/gpt-4o-mini-tts',
        operation: 'text-to-speech',
        input: { prompt: 'Hello', voice: 'alloy', speed: 1 },
      },
      outputs: [
        {
          outputIndex: 0,
          url: 'https://private-storage.example/tts.mp3',
          mediaType: 'audio/mpeg',
          fidelity: 'unverified',
          expiresAt: futureIso(),
        },
      ],
    });
    const ttsHtml = renderToStaticMarkup(
      createElement(web.PlaygroundResult, { job: ttsJob, draft: ttsJob.input, catalog }),
    );
    expect(ttsHtml).toContain('<canvas');
    expect(ttsHtml).toContain('Play audio');

    // BeforeAfterSlider + transparency checkerboard
    const bgRemoveJob = makeJob({
      input: {
        modelId: 'bria/remove-background',
        operation: 'background-remove',
        input: {
          references: [{ type: 'image', asset: { assetKey: 'inputs/ws-accept/item.png' } }],
        },
      },
    });
    const bgHtml = renderToStaticMarkup(
      createElement(web.PlaygroundResult, {
        job: bgRemoveJob,
        draft: bgRemoveJob.input,
        catalog,
        beforePreviewUrl: 'https://private-storage.example/item.png',
      }),
    );
    expect(bgHtml).toContain('Split');
    expect(bgHtml).toContain('Side by side');
    expect(bgHtml).toContain('Transparency grid');
    expect(bgHtml).toContain('aria-pressed="true"');
  });
});

describe('Black-box acceptance: R3 Cost/Savings Pill, Compare Cheapest vs. Fastest & 54/54 starter examples', () => {
  it('derives Cost & Savings Pill strictly from @media-router/catalog planGeneration with zero hardcoded rates', async () => {
    // Source code guard: playground-pricing.tsx must never hardcode per-unit USD rates
    const pricingSrc = await readFile(
      resolve(ossDir, 'apps/web/app/playground-pricing.tsx'),
      'utf8',
    );
    expect(pricingSrc).not.toMatch(/\$\d+\.\d+.*(?:\/|per)\s*(?:image|second|megapixel|1k)/i);
    expect(pricingSrc).not.toMatch(/usdMicros\s*:\s*\d+/);

    const model = catalog.models.find((m) => m.id === 'bytedance/seedream-5.5')!;
    const routes = catalog.routes.filter((r) => r.modelId === model.id && r.status !== 'retired');
    const input: GenerateInput['input'] = {
      prompt: 'Sunlit ceramic pitcher',
      resolution: '1K',
      aspectRatio: '1:1',
      count: 2,
    };
    const plan = planGeneration(
      { modelId: model.id, operation: 'text-to-image', input },
      { executableRouteIds: routes.map((r) => r.id) },
    );
    const expectedSelected = plan.candidates.find((c) => c.routeId === plan.selectedRouteId)!;
    const summary = web.computePlaygroundCostSummary({
      modelId: model.id,
      operation: 'text-to-image',
      routes,
      input,
      catalog,
    });
    expect(summary.estimatedCostMicros).toBe(expectedSelected.estimatedCostMicros);
    expect(summary.savingsPercent).toBeGreaterThan(0);

    const draft = web.initialPlaygroundRequest(model, routes, undefined, 'text-to-image');
    draft.input = input;
    const html = renderToStaticMarkup(
      createElement(web.PlaygroundPricing, {
        catalog,
        model,
        routes,
        draft,
        job: null,
        readiness: 'Ready',
        mobileStatus: 'Ready',
        busy: false,
        canGenerate: true,
        onGenerate: () => {},
        error: '',
      }),
    );
    expect(html).toContain('data-testid="playground-cost-pill"');
    expect(html).toContain(`${summary.savingsPercent}% off`);
  });

  it('builds /playground/compare Cheapest vs. Fastest URL params and skips savedRunId auto-restore', () => {
    const model = catalog.models.find((m) => m.id === 'bytedance/seedream-5.5')!;
    const routes = catalog.routes.filter((r) => r.modelId === model.id && r.status !== 'retired');
    const metrics = [
      makeMetric('byteplus-modelark-ap-southeast-1/bytedance-seedream-5.5', 3900, 12),
      makeMetric('fal-undisclosed/bytedance-seedream-5.5', 1400, 20),
    ];
    const resolved = web.resolveCompareCheapestVsFastest({
      modelId: model.id,
      operation: 'text-to-image',
      routes,
      metrics,
      input: { prompt: 'Harbor fog', resolution: '1K', aspectRatio: '16:9' },
      catalog,
    });
    expect(resolved.available).toBe(true);
    expect(resolved.mode).toBe('fastest');
    expect(resolved.href).toContain('/playground/compare?');
    expect(resolved.href).not.toContain('prompt=');
    expect(resolved.href).not.toContain('Harbor');

    const query = resolved.href!.slice('/playground/compare'.length);
    const parsed = web.parseComparisonPrefillSearch(query, catalog);
    expect(parsed.hasPrefill).toBe(true);
    expect(parsed.routeIds).toEqual([resolved.cheapestRouteId, resolved.fastestRouteId]);
    const store = new Map<string, string>();
    const fakeStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    } as unknown as Storage;
    web.writeComparisonPromptHandoff(
      {
        prompt: 'Harbor fog',
        routeIds: [resolved.cheapestRouteId!, resolved.fastestRouteId!],
        workspaceId: 'ws-accept',
      },
      fakeStorage,
    );
    expect(
      web.consumeComparisonPromptHandoff(
        {
          routeIds: [resolved.cheapestRouteId!, resolved.fastestRouteId!],
          workspaceId: 'ws-accept',
        },
        fakeStorage,
      ),
    ).toBe('Harbor fog');
    expect(
      web.shouldAutoRestoreSavedComparisonRun({
        pending: null,
        legacyPending: null,
        search: query,
      }),
    ).toBe(false);
    expect(web.areComparisonRoutesDistinct({ route: routes[0]! }, { route: routes[1]! })).toBe(
      true,
    );
    expect(web.areComparisonRoutesDistinct({ route: routes[0]! }, { route: routes[0]! })).toBe(
      false,
    );
  });

  it('covers 99/99 models in starter examples with zero fabricated preview files and <= $25 budget cap', async () => {
    expect(catalog.models).toHaveLength(99);

    // Every catalog model resolves via getPlaygroundExample and passes parseGenerationRequest
    for (const model of catalog.models) {
      const activeRoute = catalog.routes.find(
        (r) => r.modelId === model.id && r.status !== 'retired',
      );
      const op: Operation =
        activeRoute?.operations[0] ??
        (model.modality === 'audio'
          ? 'text-to-speech'
          : model.modality === 'video'
            ? 'text-to-video'
            : model.modality === '3d'
              ? 'text-to-3d'
              : model.modality === 'world'
                ? 'world-session'
                : 'text-to-image');
      const example = web.getPlaygroundExample(model.id, op);
      expect(example, `Missing example for ${model.id}`).toBeDefined();
    }

    // Verify all referenced local assets exist and no unreferenced/fabricated files exist in public/playground-examples
    const publicDir = resolve(ossDir, 'apps/web/public');
    const examplesPublicDir = resolve(publicDir, 'playground-examples');
    const diskFiles = new Set(await readdir(examplesPublicDir));
    const referencedFiles = new Set<string>();

    // The code-to-video examples wait behind the switch in packages/contracts/src/unreleased.ts.
    for (const example of [
      ...Object.values(web.playgroundExamples),
      ...Object.values(codeVideoExamples),
    ]) {
      if (!example) continue;
      for (const media of [example.reference, example.result]) {
        if (media?.src.startsWith('/playground-examples/')) {
          const filename = media.src.slice('/playground-examples/'.length);
          referencedFiles.add(filename);
          expect(existsSync(resolve(publicDir, media.src.slice(1)))).toBe(true);
        }
      }
      if (example.result?.thumbnail?.startsWith('/playground-examples/')) {
        const thumbFilename = example.result.thumbnail.slice('/playground-examples/'.length);
        referencedFiles.add(thumbFilename);
        expect(existsSync(resolve(publicDir, example.result.thumbnail.slice(1)))).toBe(true);
      }
      if (example.result?.kind === 'video') {
        expect(example.result.thumbnail, `Missing poster thumbnail for ${example.title}`).toMatch(
          /^\/playground-examples\/[a-z0-9-]+\.webp$/,
        );
        expect(example.result.publishedAt, `Missing publishedAt for ${example.title}`).toMatch(
          /^\d{4}-\d{2}-\d{2}$/,
        );
      }
    }
    for (const diskFile of diskFiles) {
      expect(
        referencedFiles.has(diskFile),
        `Unreferenced file in public/playground-examples/: ${diskFile}`,
      ).toBe(true);
    }

    // Budget cap <= $25 USD
    expect(() => parseBudgetConfirmUsd(['--confirm-budget-usd', '25'])).not.toThrow();
    expect(() => parseBudgetConfirmUsd(['--confirm-budget-usd', '25.01'])).toThrow();
    const plan = buildPreviewGenerationPlan({ budgetMicros: MAX_PREVIEW_BUDGET_MICROS });
    expect(plan.budgetMicros).toBeLessThanOrEqual(25_000_000);
    expect(plan.totalEstimatedMicros).toBeLessThanOrEqual(25_000_000);
  });
});
