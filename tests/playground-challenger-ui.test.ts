import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { build } from 'esbuild';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { catalog, generationProfiles, planGeneration } from '@media-router/catalog';
import type { Job, Operation, OwnedAssetView } from '@media-router/contracts';
import {
  getGenerationDefinition,
  parseGenerationRequest,
} from '@media-router/contracts/generation';

const execFileAsync = promisify(execFile);
const testDir = dirname(fileURLToPath(import.meta.url));
const ossDir = resolve(testDir, '..');
const requireFromTest = createRequire(import.meta.url);
const nodeModulesDir = dirname(dirname(requireFromTest.resolve('react/package.json')));
const temporary = await mkdtemp(join(nodeModulesDir, '.playground-challenger-ui-'));
const entry = join(temporary, 'challenger-ui.cjs');

await build({
  stdin: {
    contents: [
      "export { CanonicalControls } from './apps/web/app/playground-controls';",
      "export { MediaAssetSlot, SizeInput, ShotsEditor, ElementsEditor, KeyframesEditor, snapKeyframeSeconds } from './apps/web/app/structured-inputs';",
      "export { pruneGenerationInput, validatePlaygroundRequest, initialPlaygroundRequest } from './apps/web/app/playground-request';",
      "export { insertPromptToken, promptContainsReferenceToken, getPlaygroundFields } from './apps/web/app/playground-fields';",
      "export { CORS_MASK_NOTICE, MaskBrushModal, createMaskRgbaPixels, isCanvasSecurityError } from './apps/web/app/mask-brush-modal';",
      "export { WorkspaceAssetPicker, parseWorkspaceAssetListResponse } from './apps/web/app/workspace-asset-picker';",
      "export { AudioRecorderControl, hasAudioRecordingSupport, normalizeRecordedAudioMimeType, selectSupportedAudioMimeType } from './apps/web/app/audio-recorder-control';",
      "export { PlaygroundResult, extractLastFrameFromVideoUrl } from './apps/web/app/playground-result';",
      "export { PlaygroundHistory, parseGenerationsHistoryResponse } from './apps/web/app/playground-history';",
      "export { buildSeedanceDraftFinalizationRequest, isSeedanceDraftFinalizable } from './apps/web/app/playground-reuse';",
      "export { PlaygroundPricing, computePlaygroundCostSummary, resolveCompareCheapestVsFastest } from './apps/web/app/playground-pricing';",
      "export { ComparisonWorkspace, parseComparisonPrefillSearch, shouldAutoRestoreSavedComparisonRun, areComparisonRoutesDistinct } from './apps/web/app/playground/compare/private-comparison';",
      "export { playgroundExamples, getPlaygroundExample } from './apps/web/app/playground-example';",
    ].join('\n'),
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

const ui = requireFromTest(entry) as typeof import('../apps/web/app/playground-controls') &
  typeof import('../apps/web/app/structured-inputs') &
  typeof import('../apps/web/app/playground-request') &
  typeof import('../apps/web/app/playground-fields') &
  typeof import('../apps/web/app/mask-brush-modal') &
  typeof import('../apps/web/app/workspace-asset-picker') &
  typeof import('../apps/web/app/audio-recorder-control') &
  typeof import('../apps/web/app/playground-result') &
  typeof import('../apps/web/app/playground-history') &
  typeof import('../apps/web/app/playground-reuse') &
  typeof import('../apps/web/app/playground-pricing') &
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
    workspaceId: 'ws-challenger',
    status: 'succeeded',
    deliveryStatus: 'available',
    input: {
      modelId: 'bytedance/seedream-5.5',
      operation: 'text-to-image',
      input: { prompt: 'Studio ceramic portrait', resolution: '1K', aspectRatio: '1:1' },
      billing: 'managed',
    },
    routeId: 'fal-undisclosed/bytedance-seedream-5.5',
    deploymentId: 'fal-undisclosed',
    upstreamId: 'up-1',
    outputs: [
      {
        outputIndex: 0,
        url: 'https://private-storage.example/out.png',
        mediaType: 'image/png',
        fidelity: 'unverified',
        expiresAt: futureIso(),
      },
    ],
    error: null,
    createdAt: '2026-12-07T08:00:00.000Z',
    updatedAt: '2026-12-07T08:00:05.000Z',
    reservedMicros: 30_000,
    settledMicros: 30_000,
    attemptCount: 1,
    ...overrides,
  };
}

describe('1. Challenger UI probes: structured widgets & pruning', () => {
  it('renders zero raw JSON <textarea> across ALL catalog models with size, shots, elements, or keyframes', () => {
    const profiles = catalog.models.flatMap((model) => generationProfiles(model.id));
    const structuredPairs = profiles.filter((profile) => {
      const def = getGenerationDefinition(profile.modelId, profile.operation);
      if (!def) return false;
      const args = new Set([...def.commonArguments, ...def.modelSpecificArguments]);
      return args.has('size') || args.has('shots') || args.has('elements') || args.has('keyframes');
    });

    expect(structuredPairs.length).toBeGreaterThanOrEqual(40);

    for (const pair of structuredPairs) {
      const modelRoutes = catalog.routes.filter(
        (r) => r.modelId === pair.modelId && r.status !== 'retired',
      );
      const def = getGenerationDefinition(pair.modelId, pair.operation)!;
      const args = new Set([...def.commonArguments, ...def.modelSpecificArguments]);
      const sampleInput: Record<string, unknown> = { prompt: 'Probe prompt' };
      if (args.has('size')) sampleInput.size = { width: 1024, height: 1024 };
      if (args.has('shots')) sampleInput.shots = [{ prompt: 'Opening shot', duration: 4 }];
      if (args.has('elements')) {
        sampleInput.elements = [
          { id: 'Element1', images: [{ url: 'https://example.com/el.png' }] },
        ];
      }
      if (args.has('keyframes')) {
        sampleInput.keyframes = [
          {
            image: { url: 'https://example.com/kf.png' },
            at: pair.modelId === 'xai/grok-imagine-video-1.5' ? 1 / 3 : 'start',
          },
        ];
      }

      const html = renderToStaticMarkup(
        createElement(ui.CanonicalControls, {
          modelId: pair.modelId,
          operation: pair.operation,
          routes: modelRoutes,
          value: sampleInput,
          authenticated: true,
          onChange: () => {},
        }),
      );

      const textareas = [...html.matchAll(/<textarea\b[^>]*>/g)].map((m) => m[0]);
      for (const tag of textareas) {
        expect(
          tag,
          `Unexpected non-prompt <textarea> in ${pair.modelId}:${pair.operation}: ${tag}`,
        ).toMatch(
          /aria-label="(Prompt|Negative prompt|System prompt|Text to speak|Shot \d+ prompt)"/,
        );
      }
      expect(html).not.toContain('Apply exact output size');
      expect(html).not.toContain('Apply shots');
      expect(html).not.toContain('Apply elements');
      expect(html).not.toContain('Apply keyframes');
    }
  });

  it('SizeInput pruning: setting size clears resolution & aspectRatio; invalid/zero dimensions prune cleanly before parseGenerationRequest', () => {
    const withSize = ui.pruneGenerationInput({
      prompt: 'Studio bottle',
      resolution: '1K',
      aspectRatio: '16:9',
      size: { width: 1024.4, height: 1535.6 },
    });
    expect(withSize).toEqual({
      prompt: 'Studio bottle',
      size: { width: 1024, height: 1536 },
    });
    expect(() =>
      parseGenerationRequest({
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        input: withSize,
      }),
    ).not.toThrow();

    for (const invalidSize of [
      { width: 0, height: 0 },
      { width: 0, height: 1024 },
      { width: 1024, height: 0 },
      { width: -512, height: 1024 },
      { width: Number.NaN, height: 1024 },
    ]) {
      const pruned = ui.pruneGenerationInput({
        prompt: 'Studio bottle',
        resolution: '1K',
        size: invalidSize,
      });
      expect(pruned.size).toBeUndefined();
      expect(pruned.resolution).toBe('1K');
      expect(() =>
        parseGenerationRequest({
          modelId: 'bytedance/seedream-5.0-pro',
          operation: 'text-to-image',
          input: pruned,
        }),
      ).not.toThrow();
    }

    const gptSizeHtml = renderToStaticMarkup(
      createElement(ui.SizeInput, {
        modelId: 'openai/gpt-image-2',
        value: { width: 1024, height: 1536 },
        onChange: () => {},
      }),
    );
    expect(gptSizeHtml).toContain('step="16"');
    expect(gptSizeHtml).toContain('1024 × 1536 px · 1.57 MP');
  });

  it('ElementsEditor: never emits images and video together, prunes empty rows, persists voice, and inserts @ElementN cleanly', () => {
    // Images mode vs Video mode mutual exclusivity in rendered markup
    const imagesModeHtml = renderToStaticMarkup(
      createElement(ui.ElementsEditor, {
        authenticated: true,
        prompt: 'Follow @Element1.',
        value: [
          {
            id: 'Element1',
            images: [{ assetKey: 'inputs/ws/hero.png' }],
            voice: { assetKey: 'inputs/ws/voice.wav' },
          },
        ],
        onRememberFile: () => {},
        onInsertPromptTag: () => {},
        onChange: () => {},
      }),
    );
    expect(imagesModeHtml).toContain('Element 1 image 1');
    expect(imagesModeHtml).not.toContain('Element 1 video');
    expect(imagesModeHtml).toContain('Element 1 voice');
    expect(imagesModeHtml).toContain('inputs/ws/voice.wav');

    const videoModeHtml = renderToStaticMarkup(
      createElement(ui.ElementsEditor, {
        authenticated: true,
        prompt: 'Follow @Element1.',
        value: [
          {
            id: 'Element1',
            video: { assetKey: 'inputs/ws/hero.mp4' },
            voice: { assetKey: 'inputs/ws/voice.wav' },
          },
        ],
        onRememberFile: () => {},
        onInsertPromptTag: () => {},
        onChange: () => {},
      }),
    );
    expect(videoModeHtml).toContain('Element 1 video');
    expect(videoModeHtml).not.toContain('Element 1 image 1');
    expect(videoModeHtml).toContain('inputs/ws/voice.wav');

    // Pruning: empty element rows & empty voice drop cleanly; populated voice persists
    const prunedElements = ui.pruneGenerationInput({
      prompt: 'Action scene with @Element1',
      elements: [
        { id: 'Element1', images: [{ url: '' }] },
        { id: '   ', images: [{ url: 'https://example.com/ignored.png' }] },
        {
          id: 'Element2',
          description: 'Lead',
          images: [{ url: '' }, { assetKey: 'inputs/ws/actor.png' }],
          voice: { assetKey: 'inputs/ws/actor-voice.wav' },
        },
        {
          id: 'Element3',
          video: { url: '' },
          voice: { url: '' },
        },
      ],
    });
    expect(prunedElements.elements).toEqual([
      {
        id: 'Element2',
        description: 'Lead',
        images: [{ assetKey: 'inputs/ws/actor.png' }],
        voice: { assetKey: 'inputs/ws/actor-voice.wav' },
      },
    ]);
    expect('video' in prunedElements.elements![0]!).toBe(false);
    expect(() =>
      parseGenerationRequest({
        modelId: 'kling/kling-4.0',
        operation: 'reference-to-video',
        input: prunedElements,
      }),
    ).not.toThrow();

    // If an object somehow carried both video and images, pruneGenerationInput emits only one
    const mixed = ui.pruneGenerationInput({
      prompt: 'Scene with @Element1',
      elements: [
        {
          id: 'Element1',
          video: { assetKey: 'inputs/ws/v.mp4' },
          images: [{ assetKey: 'inputs/ws/i.png' }],
        } as never,
      ],
    });
    expect(mixed.elements).toEqual([{ id: 'Element1', video: { assetKey: 'inputs/ws/v.mp4' } }]);
    expect('images' in mixed.elements![0]!).toBe(false);

    // @ElementN tag insertion and whole-token boundary matching
    const appended = ui.insertPromptToken('Wide dolly toward', '@Element1');
    expect(appended.text).toBe('Wide dolly toward @Element1');
    const insertedMid = ui.insertPromptToken('Follow across the hall', '@Element10', {
      start: 6,
      end: 6,
    });
    expect(insertedMid.text).toBe('Follow @Element10 across the hall');
    expect(ui.promptContainsReferenceToken(insertedMid.text, '@Element1')).toBe(false);
    expect(ui.promptContainsReferenceToken(insertedMid.text, '@Element10')).toBe(true);
  });

  it('KeyframesEditor: kling/kling-4.0 disallows numeric seconds; the timed editor snaps to a 1/3s grid', () => {
    const klingHtml = renderToStaticMarkup(
      createElement(ui.KeyframesEditor, {
        authenticated: true,
        timed: false,
        snapOneThirdSecond: false,
        value: [{ image: { url: 'https://example.com/start.png' }, at: 'start' }],
        onRememberFile: () => {},
        onChange: () => {},
      }),
    );
    expect(klingHtml).not.toContain('Seconds…');
    expect(klingHtml).not.toContain('timestamp (seconds)');

    const xaiHtml = renderToStaticMarkup(
      createElement(ui.KeyframesEditor, {
        authenticated: true,
        timed: true,
        snapOneThirdSecond: true,
        duration: 6,
        value: [
          { image: { url: 'https://example.com/mid.png' }, at: ui.snapKeyframeSeconds(1.3, true) },
        ],
        onRememberFile: () => {},
        onChange: () => {},
      }),
    );
    expect(xaiHtml).toContain('Timed (1/3s grid)');
    expect(xaiHtml).toContain('step="any"');

    // Verify 1/3s snapping formula across edge timestamps
    for (const raw of [0, 0.1, 0.2, 0.5, 1.33, 1.66, 2.9, 5.84]) {
      const snapped = ui.snapKeyframeSeconds(raw, true);
      expect(snapped).toBeCloseTo(Math.round(raw * 3) / 3, 10);
    }

    // Empty keyframes prune cleanly
    const prunedEmpty = ui.pruneGenerationInput({
      prompt: 'Video',
      keyframes: [{ image: { url: '' }, at: 1 / 3 }],
    });
    expect(prunedEmpty.keyframes).toBeUndefined();
  });

  it('ShotsEditor: empty-prompt shots prune cleanly and non-empty shots always emit numeric duration > 0', () => {
    const pruned = ui.pruneGenerationInput({
      prompt: 'Multi-shot sequence',
      shots: [
        { prompt: '   ', duration: 5 },
        { prompt: '\n\t', duration: 0 },
        { prompt: 'Wide aerial reveal', duration: 0 },
        { prompt: 'Long continuous take', duration: 999 },
      ],
    });
    expect(pruned.shots).toEqual([
      { prompt: 'Wide aerial reveal', duration: 5 },
      { prompt: 'Long continuous take', duration: 300 },
    ]);
    for (const shot of pruned.shots!) {
      expect(typeof shot.duration).toBe('number');
      expect(shot.duration).toBeGreaterThan(0);
    }
    expect(() =>
      parseGenerationRequest({
        modelId: 'kling/kling-4.0',
        operation: 'text-to-video',
        input: pruned,
      }),
    ).not.toThrow();

    // Probe validatePlaygroundRequest when an empty-prompt shot has transient duration: 0 (before blur)
    const validated = ui.validatePlaygroundRequest(
      {
        modelId: 'kling/kling-4.0',
        operation: 'text-to-video',
        input: {
          prompt: 'Multi-shot sequence',
          shots: [{ prompt: '   ', duration: 0 }],
        },
      },
      catalog,
      'kling/kling-4.0',
    );
    expect(validated.input.shots).toBeUndefined();
  });
});

describe('2. Challenger UI probes: Mask Brush, Frame Extractor & Workspace Assets', () => {
  it('createMaskRgbaPixels sets alpha=0 on painted region, alpha=255 on preserved region, and inverts exactly', () => {
    // 4 pixels: unpainted(0), below-threshold(127), at-threshold(128), fully-painted(255)
    const strokeRgba = new Uint8ClampedArray([
      0, 0, 0, 0, 255, 255, 255, 127, 255, 255, 255, 128, 255, 255, 255, 255,
    ]);

    const normal = ui.createMaskRgbaPixels(strokeRgba, 2, 2, { inverted: false });
    expect([normal[3], normal[7], normal[11], normal[15]]).toEqual([255, 255, 0, 0]);
    // RGBA channels on preserved=[255,255,255,255] and painted=[0,0,0,0]
    expect(Array.from(normal.slice(0, 4))).toEqual([255, 255, 255, 255]);
    expect(Array.from(normal.slice(8, 12))).toEqual([0, 0, 0, 0]);

    const inverted = ui.createMaskRgbaPixels(strokeRgba, 2, 2, { inverted: true });
    expect([inverted[3], inverted[7], inverted[11], inverted[15]]).toEqual([0, 0, 255, 255]);

    // Degenerate zero-area canvas never throws
    expect(ui.createMaskRgbaPixels(new Uint8ClampedArray(0), 0, 0)).toHaveLength(0);
  });

  it('isCanvasSecurityError handles DOMException(SecurityError) and CORS taint notices cleanly', () => {
    const domSecurityErr = new DOMException(
      'Failed to execute "toBlob" on "HTMLCanvasElement": Tainted canvases may not be exported.',
      'SecurityError',
    );
    expect(ui.isCanvasSecurityError(domSecurityErr)).toBe(true);
    expect(ui.isCanvasSecurityError(new DOMException('Aborted', 'AbortError'))).toBe(false);
    expect(ui.isCanvasSecurityError(new Error('SecurityError while exporting canvas'))).toBe(true);
    expect(ui.isCanvasSecurityError(new Error('Tainted canvases may not be exported'))).toBe(true);
    expect(ui.isCanvasSecurityError(null)).toBe(false);
    expect(ui.isCanvasSecurityError('SecurityError')).toBe(false);
    expect(ui.CORS_MASK_NOTICE).toContain('CORS');
  });

  it('extracts last frame safely and catches DOMException SecurityError from cross-origin canvas.toBlob without unhandled rejection', async () => {
    const makeVideo = () => {
      const listeners: Record<string, Array<() => void>> = {};
      let _currentTime = 0;
      return {
        crossOrigin: null as string | null,
        muted: false,
        playsInline: false,
        preload: '',
        duration: 4,
        get currentTime() {
          return _currentTime;
        },
        set currentTime(val: number) {
          _currentTime = val;
          queueMicrotask(() => listeners.seeked?.forEach((fn) => fn()));
        },
        videoWidth: 1280,
        videoHeight: 720,
        addEventListener(event: string, handler: () => void) {
          listeners[event] ??= [];
          listeners[event]!.push(handler);
        },
        set src(_value: string) {
          queueMicrotask(() => listeners.loadedmetadata?.forEach((fn) => fn()));
        },
        load() {},
      };
    };

    const throwingCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: vi.fn() }),
      toBlob: () => {
        throw new DOMException('Tainted canvases may not be exported.', 'SecurityError');
      },
    };

    await expect(
      ui.extractLastFrameFromVideoUrl({
        videoUrl: 'https://cross-origin.example/video.mp4',
        fetchFn: vi.fn(),
        createVideo: makeVideo,
        createCanvas: () => throwingCanvas,
      }),
    ).rejects.toThrow(/Video host blocks frame export \(CORS\)/);

    const nullBlobCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: vi.fn() }),
      toBlob: (cb: (b: Blob | null) => void) => cb(null),
    };

    await expect(
      ui.extractLastFrameFromVideoUrl({
        videoUrl: 'https://cross-origin.example/video.mp4',
        fetchFn: vi.fn(),
        createVideo: makeVideo,
        createCanvas: () => nullBlobCanvas,
      }),
    ).rejects.toThrow(/Video host blocks frame export \(CORS\)/);
  });

  it('parseWorkspaceAssetListResponse handles OwnedAssetView[] + x-next-cursor without undefined key/createdAt', () => {
    const assets: OwnedAssetView[] = [
      {
        assetKey: 'inputs/ws-1/photo.png',
        state: 'ready',
        mediaType: 'image/png',
        byteLength: 4096,
        sha256: 'deadbeef',
        expiresAt: '2099-01-01T00:00:00.000Z',
        deletionPending: false,
      },
      {
        assetKey: 'inputs/ws-1/brief.pdf',
        state: 'ready',
        mediaType: null,
        byteLength: null,
        sha256: null,
        expiresAt: null,
        deletionPending: false,
      },
    ];
    const parsed = ui.parseWorkspaceAssetListResponse(
      [...assets, { key: 'legacy', createdAt: '2025-01-01' }],
      new Headers({ 'X-Next-Cursor': 'cursor-page-2' }),
    );
    expect(parsed.items).toEqual(assets);
    expect(parsed.nextCursor).toBe('cursor-page-2');

    const html = renderToStaticMarkup(
      createElement(ui.WorkspaceAssetPicker, {
        open: true,
        initialItems: parsed.items,
        initialNextCursor: parsed.nextCursor,
        onSelect: () => {},
        onClose: () => {},
      }),
    );
    expect(html).not.toContain('undefined');
    expect(html).toContain('photo.png');
    expect(html).toContain('brief.pdf');
    expect(html).toContain('Unknown size');
    expect(html).toContain('Retained in workspace');
    expect(html).toContain('Load more');
  });
});

describe('3. Challenger UI probes: Result Studio, History, Pricing, Compare & Examples', () => {
  it('PlaygroundResult renders History sub-tab cleanly when job === null and parses bare Job[] + X-Next-Cursor', () => {
    const emptyHtml = renderToStaticMarkup(
      createElement(ui.PlaygroundResult, {
        job: null,
        catalog,
        resultTab: 'history',
        initialHistoryItems: [],
      }),
    );
    expect(emptyHtml).toContain('Output');
    expect(emptyHtml).toContain('History');
    expect(emptyHtml).toContain('No workspace generations recorded yet.');

    const jobA = makeJob();
    const parsed = ui.parseGenerationsHistoryResponse(
      { headers: new Headers({ 'X-Next-Cursor': '  cur-42  ' }) },
      [jobA],
    );
    expect(parsed.items).toEqual([jobA]);
    expect(parsed.nextCursor).toBe('cur-42');

    const whitespaceCursor = ui.parseGenerationsHistoryResponse(
      { headers: new Headers({ 'X-Next-Cursor': '   ' }) },
      [jobA],
    );
    expect(whitespaceCursor.nextCursor).toBeNull();
  });

  it('marks a past prompt and an attached file as private, so a click on them is not recorded', () => {
    const job = makeJob();
    const history = renderToStaticMarkup(
      createElement(ui.PlaygroundHistory, { catalog, initialItems: [job] }),
    );
    const prompt = (job.input.input as { prompt: string }).prompt;
    expect(prompt).toBeTruthy();
    const paragraph = history.match(/<p class="([^"]*)">([^<]*)<\/p>/g) ?? [];
    const withPrompt = paragraph.filter((html) => html.includes(prompt));
    expect(withPrompt).toHaveLength(1);
    expect(withPrompt[0]).toMatch(/class="[^"]*\bog-private-content ph-no-capture\b/);

    const slot = renderToStaticMarkup(
      createElement(ui.MediaAssetSlot, {
        label: 'First frame',
        value: { url: 'https://files.example/ada-passport.png' },
        media: 'image',
        authenticated: true,
        onRememberFile: () => {},
        onChange: () => {},
      }),
    );
    // No `</div>` between the marked card and the name means that the name is inside the card.
    const insideCard =
      '<div class="[^"]*\\bog-private-content ph-no-capture\\b[^"]*">(?:(?!</div>).)*';
    expect(slot).toMatch(new RegExp(`${insideCard}<strong>ada-passport\\.png</strong>`));
    expect(slot).toMatch(new RegExp(`${insideCard}<img [^>]*ada-passport\\.png`));
  });

  it('buildSeedanceDraftFinalizationRequest omits original media, sets draftJobId, clears draft, sets 1080p, pins routeId, and passes parseGenerationRequest', () => {
    const scenarios: Array<{
      operation: Operation;
      input: Job['input']['input'];
    }> = [
      {
        operation: 'text-to-video',
        input: {
          prompt: 'Coastal cliff road',
          draft: true,
          resolution: '480p',
          aspectRatio: '16:9',
          duration: 5,
          codec: 'H264',
        },
      },
      {
        operation: 'image-to-video',
        input: {
          prompt: 'Animate billboard',
          draft: true,
          resolution: '480p',
          duration: 5,
          firstFrame: { assetKey: 'inputs/ws/first.png' },
          lastFrame: { assetKey: 'inputs/ws/last.png' },
          codec: 'H265',
        },
      },
      {
        operation: 'reference-to-video',
        input: {
          prompt: 'Follow @Image1',
          draft: true,
          resolution: '480p',
          duration: 5,
          references: [{ type: 'image', asset: { assetKey: 'inputs/ws/ref.png' } }],
          codec: 'auto',
        },
      },
    ];

    for (const scenario of scenarios) {
      const draftJob = makeJob({
        id: '33333333-3333-4333-8333-333333333333',
        routeId: 'fal-undisclosed/bytedance-seedance-2.5',
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: scenario.operation,
          routeId: 'fal-undisclosed/bytedance-seedance-2.5',
          input: scenario.input,
        },
      });
      const finalized = ui.buildSeedanceDraftFinalizationRequest(draftJob);
      expect(finalized).not.toBeNull();
      expect(finalized!.operation).toBe(scenario.operation);
      expect(finalized!.input.draftJobId).toBe(draftJob.id);
      expect(finalized!.input.draft).toBeUndefined();
      expect(finalized!.input.resolution).toBe('1080p');
      expect(finalized!.routeId).toBe('fal-undisclosed/bytedance-seedance-2.5');
      expect(finalized!.input.firstFrame).toBeUndefined();
      expect(finalized!.input.lastFrame).toBeUndefined();
      expect(finalized!.input.references).toBeUndefined();
      expect(finalized!.input.sourceVideo).toBeUndefined();
      expect(() => parseGenerationRequest(finalized)).not.toThrow();
    }
  });

  it('computePlaygroundCostSummary has zero hardcoded rates and matches planGeneration across image, video, TTS (character-1k), and unpriced mode', async () => {
    const pricingSource = await readFile(
      resolve(ossDir, 'apps/web/app/playground-pricing.tsx'),
      'utf8',
    );
    // computePlaygroundCostSummary must derive prices from planGeneration, not hardcoded USD tables
    const summaryFnSlice = pricingSource.slice(
      pricingSource.indexOf('export function computePlaygroundCostSummary'),
      pricingSource.indexOf('export interface CompareCheapestFastestResult'),
    );
    expect(summaryFnSlice).toContain('planGeneration(');
    expect(summaryFnSlice).not.toMatch(/\$\s*\d/);
    expect(summaryFnSlice).not.toMatch(/usdMicros\s*[:=]\s*\d+/);

    // 1. Image parity (count scaling)
    const seedreamRoutes = catalog.routes.filter(
      (r) => r.modelId === 'bytedance/seedream-5.5' && r.status !== 'retired',
    );
    const imgInput = { prompt: 'Portrait', resolution: '1K', aspectRatio: '1:1', count: 3 };
    const imgPlan = planGeneration(
      { modelId: 'bytedance/seedream-5.5', operation: 'text-to-image', input: imgInput },
      { executableRouteIds: seedreamRoutes.map((r) => r.id) },
    );
    const imgSummary = ui.computePlaygroundCostSummary({
      modelId: 'bytedance/seedream-5.5',
      operation: 'text-to-image',
      routes: seedreamRoutes,
      input: imgInput,
      catalog,
    });
    expect(imgSummary.estimatedCostMicros).toBe(
      imgPlan.candidates.find((c) => c.routeId === imgPlan.selectedRouteId)?.estimatedCostMicros,
    );

    // 2. Video parity (duration scaling)
    const wanRoutes = catalog.routes.filter(
      (r) => r.modelId === 'alibaba/wan-3.0' && r.status !== 'retired',
    );
    const vidInput = {
      prompt: 'Ocean glide',
      resolution: '720p',
      duration: 8,
      aspectRatio: '16:9',
    };
    const vidPlan = planGeneration(
      { modelId: 'alibaba/wan-3.0', operation: 'text-to-video', input: vidInput },
      { executableRouteIds: wanRoutes.map((r) => r.id) },
    );
    const vidSummary = ui.computePlaygroundCostSummary({
      modelId: 'alibaba/wan-3.0',
      operation: 'text-to-video',
      routes: wanRoutes,
      input: vidInput,
      catalog,
    });
    expect(vidSummary.estimatedCostMicros).toBe(
      vidPlan.candidates.find((c) => c.routeId === vidPlan.selectedRouteId)?.estimatedCostMicros,
    );

    // 3. TTS character-1k proportional parity (500 chars -> 50k micros, 1001 chars -> 100.1k micros)
    const speechRoutes = catalog.routes.filter(
      (r) => r.modelId === 'minimax/speech-02-hd' && r.status !== 'retired',
    );
    const ttsShort = { prompt: 'a'.repeat(500), voice: 'English_CalmWoman', speed: 1 };
    const ttsLong = { prompt: 'a'.repeat(1001), voice: 'English_CalmWoman', speed: 1 };
    const ttsPlanShort = planGeneration({
      modelId: 'minimax/speech-02-hd',
      operation: 'text-to-speech',
      input: ttsShort,
    });
    const ttsPlanLong = planGeneration({
      modelId: 'minimax/speech-02-hd',
      operation: 'text-to-speech',
      input: ttsLong,
    });
    const ttsSummaryShort = ui.computePlaygroundCostSummary({
      modelId: 'minimax/speech-02-hd',
      operation: 'text-to-speech',
      routes: speechRoutes,
      input: ttsShort,
      catalog,
    });
    const ttsSummaryLong = ui.computePlaygroundCostSummary({
      modelId: 'minimax/speech-02-hd',
      operation: 'text-to-speech',
      routes: speechRoutes,
      input: ttsLong,
      catalog,
    });
    expect(ttsSummaryShort.estimatedCostMicros).toBe(
      ttsPlanShort.candidates[0]?.estimatedCostMicros,
    );
    expect(ttsSummaryShort.estimatedCostMicros).toBe(50_000);
    expect(ttsSummaryLong.estimatedCostMicros).toBe(ttsPlanLong.candidates[0]?.estimatedCostMicros);
    expect(ttsSummaryLong.estimatedCostMicros).toBe(100_100);

    // 4. Unpriced mode when estimatedCostMicros === null (synthetic route with no active catalog quote)
    const speechModel = catalog.models.find((m) => m.id === 'minimax/speech-02-hd')!;
    const baseSpeechRoute = catalog.routes.find(
      (r) => r.id === 'minimax-undisclosed/minimax-speech-02-hd',
    )!;
    const unpricedRoute = {
      ...baseSpeechRoute,
      id: 'synthetic-unpriced/minimax-speech-02-hd',
      adapter: null,
      rates: [],
      publishedPricing: undefined,
    };
    const unpricedRoutes = [unpricedRoute];
    const unpricedSummary = ui.computePlaygroundCostSummary({
      modelId: speechModel.id,
      operation: 'text-to-speech',
      routes: unpricedRoutes,
      route: unpricedRoute,
      input: { prompt: 'Hello world', voice: 'English_CalmWoman', speed: 1 },
      catalog,
    });
    expect(unpricedSummary.estimatedCostMicros).toBeNull();
    const draft = ui.initialPlaygroundRequest(
      speechModel,
      unpricedRoutes,
      unpricedRoute.id,
      'text-to-speech',
    );
    draft.input.prompt = 'Hello world';
    const html = renderToStaticMarkup(
      createElement(ui.PlaygroundPricing, {
        catalog,
        model: speechModel,
        routes: unpricedRoutes,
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
    expect(html).toContain('Unpriced mode');
  });

  it('PrivateComparison skips savedRunId auto-restore when handoff prompt or ?routes= is present and allows distinct routes of same modelId', () => {
    expect(
      ui.shouldAutoRestoreSavedComparisonRun({
        pending: null,
        legacyPending: null,
        search: '',
        hasHandoffPrompt: true,
      }),
    ).toBe(false);
    expect(
      ui.shouldAutoRestoreSavedComparisonRun({
        pending: null,
        legacyPending: null,
        search: '?routes=route-a,route-b',
      }),
    ).toBe(false);
    expect(
      ui.shouldAutoRestoreSavedComparisonRun({
        pending: null,
        legacyPending: null,
        search: '?settings=1K',
      }),
    ).toBe(true);

    const seedreamRoutes = catalog.routes.filter(
      (r) =>
        r.modelId === 'bytedance/seedream-5.5' &&
        r.status !== 'retired' &&
        r.operations.includes('text-to-image'),
    );
    expect(seedreamRoutes.length).toBeGreaterThanOrEqual(2);
    const [routeA, routeB] = seedreamRoutes;
    expect(routeA!.modelId).toBe(routeB!.modelId);
    expect(ui.areComparisonRoutesDistinct({ route: routeA! }, { route: routeB! })).toBe(true);
    expect(ui.areComparisonRoutesDistinct({ route: routeA! }, { route: routeA! })).toBe(false);
    expect(ui.areComparisonRoutesDistinct(undefined, { route: routeB! })).toBe(false);
  });

  it('playground examples & preview generator have zero treg strings, valid /playground-examples/* files, and refuse live runs without dual safety gates', async () => {
    const publicRoot = resolve(ossDir, 'apps/web/public');
    for (const [key, entry] of Object.entries(ui.playgroundExamples)) {
      if (!entry) continue;
      for (const media of [entry.reference, entry.result]) {
        if (media?.src.startsWith('/playground-examples/')) {
          expect(
            existsSync(resolve(publicRoot, media.src.slice(1))),
            `Non-existent preview path ${media.src} in ${key}`,
          ).toBe(true);
        }
      }
      if (entry.result?.thumbnail?.startsWith('/playground-examples/')) {
        expect(
          existsSync(resolve(publicRoot, entry.result.thumbnail.slice(1))),
          `Non-existent poster path ${entry.result.thumbnail} in ${key}`,
        ).toBe(true);
      }
    }

    const inspectedFiles = [
      'apps/web/app/playground-example.tsx',
      'apps/web/app/playground-controls.tsx',
      'apps/web/app/playground-fields.ts',
      'apps/web/app/playground-request.ts',
      'apps/web/app/structured-inputs.tsx',
      'apps/web/app/mask-brush-modal.tsx',
      'apps/web/app/workspace-asset-picker.tsx',
      'apps/web/app/audio-recorder-control.tsx',
      'apps/web/app/playground-result.tsx',
      'apps/web/app/playground-history.tsx',
      'apps/web/app/playground-reuse.tsx',
      'apps/web/app/playground-pricing.tsx',
      'apps/web/app/before-after-slider.tsx',
      'apps/web/app/audio-waveform-player.tsx',
      'apps/web/app/playground/compare/private-comparison.tsx',
      'scripts/generate-playground-previews.ts',
    ];
    for (const relPath of inspectedFiles) {
      const content = await readFile(resolve(ossDir, relPath), 'utf8');
      expect(content, `Unexpected treg reference in ${relPath}`).not.toMatch(/\btreg\b/i);
    }

    const scriptPath = resolve(ossDir, 'scripts/generate-playground-previews.ts');
    const runScript = async (args: string[], envOverrides: Record<string, string | undefined>) => {
      const env = { ...process.env };
      delete env.OPEN_GEN_LIVE_PREVIEWS;
      for (const [k, v] of Object.entries(envOverrides)) {
        if (v === undefined) delete env[k];
        else env[k] = v;
      }
      try {
        const res = await execFileAsync(
          process.execPath,
          ['--import', 'tsx', scriptPath, ...args],
          {
            cwd: ossDir,
            env,
          },
        );
        return { code: 0, stdout: res.stdout, stderr: res.stderr };
      } catch (err) {
        const failure = err as { code?: number; stdout?: string; stderr?: string };
        return {
          code: failure.code ?? 1,
          stdout: failure.stdout ?? '',
          stderr: failure.stderr ?? '',
        };
      }
    };

    const noFlags = await runScript([], {});
    expect(noFlags.code).toBe(1);
    expect(noFlags.stderr).toContain('Refusing to execute live billable provider calls');

    const envWithoutBudget = await runScript([], { OPEN_GEN_LIVE_PREVIEWS: '1' });
    expect(envWithoutBudget.code).toBe(1);
    expect(envWithoutBudget.stderr).toContain('Refusing to execute live billable provider calls');

    const budgetWithoutEnv = await runScript(['--confirm-budget-usd', '25'], {});
    expect(budgetWithoutEnv.code).toBe(1);
    expect(budgetWithoutEnv.stderr).toContain('Refusing to execute live billable provider calls');

    const overBudget = await runScript(['--confirm-budget-usd', '26'], {
      OPEN_GEN_LIVE_PREVIEWS: '1',
    });
    expect(overBudget.code).toBe(1);
    expect(overBudget.stderr).toContain('<= 25 USD');
  });
});
