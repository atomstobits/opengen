import { afterAll, describe, expect, it, vi } from 'vitest';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { catalog } from '@media-router/catalog';
import type { GenerateInput, Job } from '@media-router/contracts';
import { validateGenerationInput } from '@media-router/contracts/generation';

const testDir = dirname(fileURLToPath(import.meta.url));
const ossDir = resolve(testDir, '..');
const requireFromTest = createRequire(import.meta.url);
const nodeModulesDir = dirname(dirname(requireFromTest.resolve('react/package.json')));
const temporary = await mkdtemp(join(nodeModulesDir, '.playground-result-studio-'));
const entry = join(temporary, 'components.cjs');

await build({
  stdin: {
    contents: `
      export {
        PlaygroundResult,
        deriveStatusTimeline,
        computeJobElapsedMs,
        formatElapsedSeconds,
        buildOutputDownloadFilename,
        buildOutputDownloadUrl,
        performOutputDownload,
        usableLink,
        canRefreshJobMedia,
        jobHasExpiredOutputs,
        jobHasExpiringOutputs,
        extractLastFrameFromVideoUrl,
      } from './apps/web/app/playground-result';
      export {
        buildReusedOutputPreview,
        shouldReuseInFlightRefresh,
      } from './apps/web/app/private-playground';
      export {
        PlaygroundHistory,
        buildGenerationsHistoryPath,
        parseGenerationsHistoryResponse,
      } from './apps/web/app/playground-history';
      export {
        OutputReuse,
        quickChainActionsForOutput,
        buildQuickChainDraft,
        buildExtractedFrameDraft,
        buildSeedanceDraftFinalizationRequest,
        isSeedanceDraftFinalizable,
        registerJobOutputAsOwnedAsset,
      } from './apps/web/app/playground-reuse';
      export {
        AudioWaveformPlayer,
        computeFallbackWaveformPeaks,
        formatAudioClock,
      } from './apps/web/app/audio-waveform-player';
      export {
        BeforeAfterSlider,
        supportsBeforeAfterComparison,
      } from './apps/web/app/before-after-slider';
      export {
        ComparisonWorkspace,
        parseComparisonPrefillSearch,
        shouldAutoRestoreSavedComparisonRun,
        areComparisonRoutesDistinct,
      } from './apps/web/app/playground/compare/private-comparison';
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

const studio = createRequire(import.meta.url)(
  entry,
) as typeof import('../apps/web/app/playground-result') &
  typeof import('../apps/web/app/private-playground') &
  typeof import('../apps/web/app/playground-history') &
  typeof import('../apps/web/app/playground-reuse') &
  typeof import('../apps/web/app/audio-waveform-player') &
  typeof import('../apps/web/app/before-after-slider') &
  typeof import('../apps/web/app/playground/compare/private-comparison');

afterAll(() => rm(temporary, { recursive: true, force: true }));

const futureIso = () => new Date(Date.now() + 3_600_000).toISOString();

function makeJob(overrides: Partial<Job> = {}): Job {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    workspaceId: 'ws-1',
    status: 'succeeded',
    deliveryStatus: 'available',
    input: {
      modelId: 'bytedance/seedream-5.5',
      operation: 'text-to-image',
      input: {
        prompt: 'Emerald forest ceramic studio in morning window light',
        resolution: '1K',
        aspectRatio: '16:9',
      },
      billing: 'managed',
    },
    routeId: 'fal-undisclosed/bytedance-seedream-5.5',
    deploymentId: 'fal-undisclosed',
    upstreamId: 'req-123',
    outputs: [
      {
        outputIndex: 0,
        url: 'https://private-storage.example/out-1.png',
        mediaType: 'image/png',
        fidelity: 'unverified',
        expiresAt: futureIso(),
      },
    ],
    error: null,
    createdAt: '2026-12-07T08:00:00.000Z',
    updatedAt: '2026-12-07T08:00:08.400Z',
    reservedMicros: 30_000,
    settledMicros: 30_000,
    attemptCount: 1,
    ...overrides,
  };
}

describe('PlaygroundResult Studio, History, Quick-Chains & Compare Preload', () => {
  it.each([
    [268_800, '$0.2688'],
    [5_980, '$0.00598'],
    [2_000_000, '$2.00'],
    [0, '$0.00'],
    [null, 'Pending'],
  ] as const)('shows the exact hold and settlement for %s micros', (settledMicros, expected) => {
    const job = makeJob({ reservedMicros: 2_123_456, settledMicros });
    const html = renderToStaticMarkup(
      createElement(studio.PlaygroundResult, { job, draft: job.input, catalog }),
    );
    expect(html).toContain('<dt>Credit hold</dt><dd>$2.123456</dd>');
    expect(html).toContain(`<dt>Settled</dt><dd>${expected}</dd>`);
  });

  it('parses bare Job[] and X-Next-Cursor pagination from /api/generations', () => {
    expect(
      studio.buildGenerationsHistoryPath({
        limit: 24,
        modelId: 'bytedance/seedance-2.5',
        cursor: 'cursor-2',
      }),
    ).toBe('/api/generations?limit=24&modelId=bytedance%2Fseedance-2.5&cursor=cursor-2');

    const jobA = makeJob({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
    const headers = new Headers({ 'x-next-cursor': 'next-cursor-token' });
    const parsed = studio.parseGenerationsHistoryResponse({ headers }, [jobA]);
    expect(parsed.items).toEqual([jobA]);
    expect(parsed.nextCursor).toBe('next-cursor-token');

    const emptyCursor = studio.parseGenerationsHistoryResponse({ headers: new Headers() }, [jobA]);
    expect(emptyCursor.nextCursor).toBeNull();
  });

  it('renders PlaygroundHistory with All/Active model filter, List/Grid toggle, Open/Reuse actions & Load more', () => {
    const jobA = makeJob({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
    const jobB = makeJob({
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      input: {
        modelId: 'bytedance/seedance-2.5',
        operation: 'text-to-video',
        input: { prompt: 'Slow tracking shot through mist', duration: 5 },
      },
      outputs: [],
    });
    const html = renderToStaticMarkup(
      createElement(studio.PlaygroundHistory, {
        catalog,
        activeModelId: 'bytedance/seedream-5.5',
        initialItems: [jobA, jobB],
        initialNextCursor: 'page-2-cursor',
        onOpenJob: () => {},
        onReuseJob: () => {},
      }),
    );
    expect(html).toContain('All models');
    expect(html).toContain('Active model');
    expect(html).toContain('List');
    expect(html).toContain('Grid');
    expect(html).toContain('Open job');
    expect(html).toContain('Reuse inputs');
    expect(html).toContain('Load more');
    expect(html).toContain('Emerald forest ceramic studio');
  });

  it('allows PlaygroundResult to render History sub-tab even when job is null', () => {
    const jobA = makeJob();
    const html = renderToStaticMarkup(
      createElement(studio.PlaygroundResult, {
        job: null,
        catalog,
        resultTab: 'history',
        activeModelId: 'bytedance/seedream-5.5',
        initialHistoryItems: [jobA],
        onSelectHistoryJob: () => {},
      }),
    );
    expect(html).toContain('Output');
    expect(html).toContain('History');
    expect(html).toContain('Open job');
    expect(html).not.toContain('No active generation selected');
  });

  it('derives 4-step status timeline and elapsed timer cleanly across job states', () => {
    const queued = makeJob({ status: 'queued', upstreamId: null, outputs: [] });
    expect(studio.deriveStatusTimeline(queued).map((step) => step.state)).toEqual([
      'active',
      'pending',
      'pending',
      'pending',
    ]);

    const running = makeJob({ status: 'running', outputs: [] });
    expect(studio.deriveStatusTimeline(running).map((step) => step.state)).toEqual([
      'completed',
      'completed',
      'active',
      'pending',
    ]);
    expect(
      studio.formatElapsedSeconds(
        studio.computeJobElapsedMs(running, Date.parse('2026-12-07T08:00:05.250Z')),
      ),
    ).toBe('5.3s');

    const succeeded = makeJob({ status: 'succeeded', deliveryStatus: 'available' });
    expect(studio.deriveStatusTimeline(succeeded).map((step) => step.state)).toEqual([
      'completed',
      'completed',
      'completed',
      'completed',
    ]);
    expect(studio.formatElapsedSeconds(studio.computeJobElapsedMs(succeeded))).toBe('8.4s');

    const failedAfterAccept = makeJob({ status: 'failed', upstreamId: 'up-1', outputs: [] });
    expect(studio.deriveStatusTimeline(failedAfterAccept).map((step) => step.state)).toEqual([
      'completed',
      'completed',
      'failed',
      'pending',
    ]);
  });

  it('renders multi-output grid, 1 of N badge, Download, Full screen & image quick-chain action bar', () => {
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
        {
          outputIndex: 2,
          url: 'https://private-storage.example/3.png',
          mediaType: 'image/png',
          fidelity: 'unverified',
          expiresAt: futureIso(),
        },
      ],
    });
    const html = renderToStaticMarkup(
      createElement(studio.PlaygroundResult, {
        job: multiJob,
        draft: multiJob.input,
        catalog,
        expectedHeaders: { 'x-opengen-workspace': 'ws-1' },
      }),
    );
    expect(html).toContain('1 of 3');
    expect(html).toContain('Download');
    expect(html).toContain('Full screen');
    expect(html).toContain('Edit image');
    expect(html).toContain('Animate to video');
    expect(html).toContain('Upscale');
    expect(html).toContain('Remove background');
    expect(html).toContain('8.4s');
    expect(html).toContain('Queued');
    expect(html).toContain('Provider accepted');
    expect(html).toContain('Rendering');
    expect(html).toContain('Delivering');
  });

  it('supports Seedance 2.5 Render final from draft while preserving operation media and pinning route', () => {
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
          codec: 'H265',
          firstFrame: { assetKey: 'inputs/ws-1/frame-1.png' },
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

    expect(studio.isSeedanceDraftFinalizable(draftJob)).toBe(true);
    const finalized = studio.buildSeedanceDraftFinalizationRequest(draftJob);
    expect(finalized).not.toBeNull();
    expect(finalized?.modelId).toBe('bytedance/seedance-2.5');
    expect(finalized?.operation).toBe('image-to-video');
    expect(finalized?.routeId).toBe('fal-undisclosed/bytedance-seedance-2.5');
    expect(finalized?.input.draft).toBeUndefined();
    expect(finalized?.input.draftJobId).toBe(draftJob.id);
    expect(finalized?.input.resolution).toBe('1080p');
    expect(finalized?.input.codec).toBe('H265');
    // Original source media and immutable draft settings must be omitted on draft finalization.
    expect(finalized?.input.firstFrame).toBeUndefined();
    expect(finalized?.input.lastFrame).toBeUndefined();
    expect(finalized?.input.references).toBeUndefined();
    expect(finalized?.input.sourceVideo).toBeUndefined();
    expect(finalized?.input.duration).toBeUndefined();
    expect(finalized?.input.aspectRatio).toBeUndefined();
    expect(finalized?.input.audio).toBeUndefined();
    expect(finalized?.input.bitrateMode).toBeUndefined();
    expect(finalized?.input.seed).toBeUndefined();
    expect(validateGenerationInput(finalized!)).toEqual([]);

    const r2vDraftJob = makeJob({
      ...draftJob,
      input: {
        modelId: 'bytedance/seedance-2.5',
        operation: 'reference-to-video',
        routeId: 'fal-undisclosed/bytedance-seedance-2.5',
        input: {
          prompt: 'Subject walks through rain',
          draft: true,
          resolution: '480p',
          references: [{ type: 'image', asset: { assetKey: 'inputs/ws-1/ref-1.png' } }],
        },
      },
    });
    const finalizedR2v = studio.buildSeedanceDraftFinalizationRequest(r2vDraftJob, catalog);
    expect(finalizedR2v).not.toBeNull();
    expect(finalizedR2v?.input.draftJobId).toBe(r2vDraftJob.id);
    expect(finalizedR2v?.input.references).toBeUndefined();
    expect(validateGenerationInput(finalizedR2v!)).toEqual([]);

    const html = renderToStaticMarkup(
      createElement(studio.PlaygroundResult, {
        job: draftJob,
        draft: draftJob.input,
        catalog,
      }),
    );
    expect(html).toContain('Render final from draft');
    expect(html).toContain('Extend video');
    expect(html).toContain('Edit video');
    expect(html).toContain('Extract last frame → First frame');

    const nonDraftJob = makeJob({
      ...draftJob,
      input: {
        ...draftJob.input,
        modelId: 'bytedance/seedance-2.5-flash',
        input: { prompt: 'Flash run', resolution: '720p' },
      },
    });
    expect(studio.isSeedanceDraftFinalizable(nonDraftJob, catalog)).toBe(false);

    // Native BytePlus Seedance 2.5 drafts do not support fal draft/complete finalization.
    const byteplusDraftJob = makeJob({
      ...draftJob,
      routeId: 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5',
      deploymentId: 'byteplus-modelark-ap-southeast-1',
    });
    expect(studio.isSeedanceDraftFinalizable(byteplusDraftJob, catalog)).toBe(false);
    expect(studio.buildSeedanceDraftFinalizationRequest(byteplusDraftJob, catalog)).toBeNull();
    const byteplusHtml = renderToStaticMarkup(
      createElement(studio.PlaygroundResult, {
        job: byteplusDraftJob,
        draft: byteplusDraftJob.input,
        catalog,
      }),
    );
    expect(byteplusHtml).not.toContain('Render final from draft');
  });

  it('extracts last video frame via canvas PNG upload and surfaces CORS SecurityError gracefully', async () => {
    const makeMockVideo = () => {
      const events: Record<string, Array<() => void>> = {};
      let _src = '';
      let _seekedTo = -1;
      return {
        getSeekedTo: () => _seekedTo,
        video: {
          crossOrigin: null as string | null,
          muted: false,
          playsInline: false,
          preload: '',
          duration: 6,
          videoWidth: 1280,
          videoHeight: 720,
          get src() {
            return _src;
          },
          set src(val: string) {
            _src = val;
            queueMicrotask(() => {
              events.loadeddata?.forEach((fn) => fn());
            });
          },
          get currentTime() {
            return _seekedTo;
          },
          set currentTime(val: number) {
            _seekedTo = val;
            queueMicrotask(() => {
              events.seeked?.forEach((fn) => fn());
            });
          },
          addEventListener(name: string, handler: () => void) {
            events[name] ??= [];
            events[name]!.push(handler);
          },
        },
      };
    };
    const primaryMock = makeMockVideo();
    const mockVideo = primaryMock.video;
    const drawImage = vi.fn();
    const mockCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage }),
      toBlob: (cb: (b: Blob | null) => void) => {
        cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }));
      },
    };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            key: 'inputs/ws-1/extracted.png',
            uploadUrl: 'https://upload.example/put',
            headers: { 'content-type': 'image/png' },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            assetKey: 'inputs/ws-1/extracted.png',
            state: 'ready',
            expiresAt: '2026-12-08T00:00:00.000Z',
          }),
          { status: 200 },
        ),
      );

    const extracted = await studio.extractLastFrameFromVideoUrl({
      videoUrl: 'https://private-storage.example/clip.mp4',
      expectedHeaders: { 'x-opengen-workspace': 'ws-1' },
      fetchFn: fetchMock,
      createVideo: () => mockVideo,
      createCanvas: () => mockCanvas,
      createObjectUrl: () => 'blob:preview-frame',
    });

    expect(mockVideo.crossOrigin).toBe('anonymous');
    expect(primaryMock.getSeekedTo()).toBeCloseTo(5.95, 2);
    expect(drawImage).toHaveBeenCalledWith(mockVideo, 0, 0, 1280, 720);
    expect(extracted).toEqual({
      assetKey: 'inputs/ws-1/extracted.png',
      previewUrl: 'blob:preview-frame',
      expiresAt: '2026-12-08T00:00:00.000Z',
    });

    // Tainted canvas SecurityError handling
    const taintedCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: vi.fn() }),
      toBlob: () => {
        const err = new Error('Tainted canvases may not be exported.');
        err.name = 'SecurityError';
        throw err;
      },
    };
    await expect(
      studio.extractLastFrameFromVideoUrl({
        videoUrl: 'https://private-storage.example/clip.mp4',
        fetchFn: fetchMock,
        createVideo: () => makeMockVideo().video,
        createCanvas: () => taintedCanvas,
      }),
    ).rejects.toThrow(/Video host blocks frame export \(CORS\)/);

    // Seeking timeout must reject rather than exporting an unseeked frame
    const drawAfterTimeout = vi.fn();
    const neverSeeksVideo = () => {
      const listeners: Record<string, Array<() => void>> = {};
      let src = '';
      return {
        crossOrigin: null as string | null,
        muted: false,
        playsInline: false,
        preload: '',
        duration: 6,
        videoWidth: 1280,
        videoHeight: 720,
        readyState: 4,
        get src() {
          return src;
        },
        set src(val: string) {
          src = val;
          queueMicrotask(() => listeners.loadedmetadata?.forEach((fn) => fn()));
        },
        currentTime: 0,
        addEventListener(name: string, handler: () => void) {
          listeners[name] ??= [];
          listeners[name]!.push(handler);
        },
        removeEventListener(name: string, handler: () => void) {
          listeners[name] = (listeners[name] ?? []).filter((fn) => fn !== handler);
        },
      };
    };
    const timeoutFetch = vi.fn<typeof fetch>();
    await expect(
      studio.extractLastFrameFromVideoUrl({
        videoUrl: 'https://private-storage.example/slow.mp4',
        fetchFn: timeoutFetch,
        seekTimeoutMs: 30,
        createVideo: neverSeeksVideo,
        createCanvas: () => ({
          width: 0,
          height: 0,
          getContext: () => ({ drawImage: drawAfterTimeout }),
          toBlob: (cb: (b: Blob | null) => void) => cb(new Blob([new Uint8Array([1, 2, 3])])),
        }),
      }),
    ).rejects.toThrow(/Timed out waiting for the video to seek/i);
    expect(drawAfterTimeout).not.toHaveBeenCalled();
    expect(timeoutFetch).not.toHaveBeenCalled();

    // Unready decoded frame (readyState < HAVE_CURRENT_DATA) must also reject on timeout without drawing
    const unreadyVideo = () => {
      const base = neverSeeksVideo();
      base.readyState = 1;
      const listeners: Record<string, Array<() => void>> = {};
      let currentTime = 0;
      return {
        ...base,
        get currentTime() {
          return currentTime;
        },
        set currentTime(val: number) {
          currentTime = val;
          queueMicrotask(() => listeners.seeked?.forEach((fn) => fn()));
        },
        addEventListener(name: string, handler: () => void) {
          listeners[name] ??= [];
          listeners[name]!.push(handler);
          base.addEventListener(name, handler);
        },
        removeEventListener(name: string, handler: () => void) {
          listeners[name] = (listeners[name] ?? []).filter((fn) => fn !== handler);
          base.removeEventListener(name, handler);
        },
      };
    };
    await expect(
      studio.extractLastFrameFromVideoUrl({
        videoUrl: 'https://private-storage.example/unready.mp4',
        fetchFn: timeoutFetch,
        seekTimeoutMs: 30,
        createVideo: unreadyVideo,
        createCanvas: () => ({
          width: 0,
          height: 0,
          getContext: () => ({ drawImage: drawAfterTimeout }),
          toBlob: (cb: (b: Blob | null) => void) => cb(new Blob([new Uint8Array([1, 2, 3])])),
        }),
      }),
    ).rejects.toThrow(/Timed out waiting for the video to seek/i);
    expect(drawAfterTimeout).not.toHaveBeenCalled();
  });

  it('renders AudioWaveformPlayer with canvas, deterministic fallback peaks, clock & download', () => {
    const peaksA = studio.computeFallbackWaveformPeaks('https://private.example/audio.mp3', 24);
    const peaksB = studio.computeFallbackWaveformPeaks('https://private.example/audio.mp3', 24);
    expect(peaksA).toHaveLength(24);
    expect(peaksA).toEqual(peaksB);
    expect(peaksA.every((value) => value >= 0.18 && value <= 0.96)).toBe(true);
    expect(studio.formatAudioClock(65)).toBe('1:05');

    const ttsJob = makeJob({
      input: {
        modelId: 'openai/gpt-4o-mini-tts',
        operation: 'text-to-speech',
        input: { prompt: 'Hello OpenGen', voice: 'alloy', speed: 1 },
      },
      outputs: [
        {
          outputIndex: 0,
          url: 'https://private-storage.example/speech.mp3',
          mediaType: 'audio/mpeg',
          fidelity: 'unverified',
          expiresAt: futureIso(),
        },
      ],
    });
    const html = renderToStaticMarkup(
      createElement(studio.PlaygroundResult, {
        job: ttsJob,
        draft: ttsJob.input,
        catalog,
      }),
    );
    expect(html).toContain('<canvas');
    expect(html).toContain('Play audio');
    expect(html).toContain('0:00 / 0:00');
    expect(html).toContain('Download');
  });

  it('renders BeforeAfterSlider with Split/Side-by-side and Transparency grid default ON for background-remove', () => {
    expect(studio.supportsBeforeAfterComparison('image-edit')).toBe(true);
    expect(studio.supportsBeforeAfterComparison('image-upscale')).toBe(true);
    expect(studio.supportsBeforeAfterComparison('background-remove')).toBe(true);
    expect(studio.supportsBeforeAfterComparison('text-to-image')).toBe(false);

    const bgJob = makeJob({
      input: {
        modelId: 'bria/remove-background',
        operation: 'background-remove',
        input: { references: [{ type: 'image', asset: { assetKey: 'inputs/ws-1/photo.png' } }] },
      },
    });
    const html = renderToStaticMarkup(
      createElement(studio.PlaygroundResult, {
        job: bgJob,
        draft: bgJob.input,
        catalog,
        beforePreviewUrl: 'https://private-storage.example/input-photo.png',
      }),
    );
    expect(html).toContain('Split');
    expect(html).toContain('Side by side');
    expect(html).toContain('Transparency grid');
    expect(html).toContain('aria-valuenow="50"');
    expect(html).toContain('aria-pressed="true"');

    const editSliderHtml = renderToStaticMarkup(
      createElement(studio.BeforeAfterSlider, {
        beforeUrl: 'https://private-storage.example/before.png',
        afterUrl: 'https://private-storage.example/after.png',
        operation: 'image-edit',
      }),
    );
    expect(editSliderHtml).toContain('aria-pressed="false"');
  });

  it('handles PrivateComparison URL query prefill, skips savedRunId auto-restore, and validates distinct exact routes', () => {
    const seedreamRoutes = catalog.routes.filter(
      (route) =>
        route.modelId === 'bytedance/seedream-5.5' &&
        route.status !== 'retired' &&
        route.operations.includes('text-to-image'),
    );
    expect(seedreamRoutes.length).toBeGreaterThanOrEqual(2);
    const [routeA, routeB] = seedreamRoutes;

    // Even if a legacy query contains prompt=, parseComparisonPrefillSearch only reads non-sensitive routes/settings
    const search = `?prompt=Sunset+harbor&routes=${encodeURIComponent(routeA!.id)},${encodeURIComponent(routeB!.id)}&settings=1K+%C2%B7+16%3A9`;
    const parsed = studio.parseComparisonPrefillSearch(search, catalog);
    expect(parsed).toEqual({
      hasPrefill: true,
      routeIds: [routeA!.id, routeB!.id],
      settingsNote: '1K · 16:9',
    });

    expect(
      studio.shouldAutoRestoreSavedComparisonRun({
        pending: null,
        legacyPending: null,
        search,
      }),
    ).toBe(false);
    expect(
      studio.shouldAutoRestoreSavedComparisonRun({
        pending: null,
        legacyPending: null,
        search: '',
        hasHandoffPrompt: true,
      }),
    ).toBe(false);
    expect(
      studio.shouldAutoRestoreSavedComparisonRun({
        pending: null,
        legacyPending: null,
        search: '',
      }),
    ).toBe(true);
    expect(
      studio.shouldAutoRestoreSavedComparisonRun({
        pending: { idempotencyKey: 'k1', prompt: 'x', routeIds: [routeA!.id, routeB!.id] },
        legacyPending: null,
        search: '',
      }),
    ).toBe(false);

    // Same model, two distinct routes MUST pass distinct check; identical route MUST fail.
    expect(studio.areComparisonRoutesDistinct({ route: routeA! }, { route: routeB! })).toBe(true);
    expect(studio.areComparisonRoutesDistinct({ route: routeA! }, { route: routeA! })).toBe(false);

    const choices = catalog.routes
      .filter(
        (route) =>
          route.status !== 'retired' && route.adapter && route.operations.includes('text-to-image'),
      )
      .map((route) => ({
        route,
        modelName: catalog.models.find((m) => m.id === route.modelId)?.name ?? route.modelId,
        providerLabel: route.deploymentId,
        region: undefined,
        rate: route.rates[0],
        resolution: '1K',
        official: false,
      }))
      .filter((choice) => choice.rate !== undefined);

    const workspaceHtml = renderToStaticMarkup(
      createElement(studio.ComparisonWorkspace, {
        catalog,
        context: {
          workspaceId: 'ws-1',
          recoveryScope: 'scope-1',
          scopes: ['read', 'generate'],
          modelId: 'comparison',
          operation: 'text-to-image',
        },
        choices,
        active: true,
        initialSearch: search,
      }),
    );
    expect(workspaceHtml).not.toContain('Sunset harbor');
    expect(workspaceHtml).toContain('data-testid="comparison-settings-note"');
    expect(workspaceHtml).toContain('1K · 16:9');
    expect(workspaceHtml).not.toContain(
      'Choose two different exact routes with priced text-to-image support.',
    );

    const duplicateSearch = `?prompt=Duplicate&routes=${encodeURIComponent(routeA!.id)},${encodeURIComponent(routeA!.id)}`;
    const duplicateHtml = renderToStaticMarkup(
      createElement(studio.ComparisonWorkspace, {
        catalog,
        context: {
          workspaceId: 'ws-1',
          recoveryScope: 'scope-1',
          scopes: ['read', 'generate'],
          modelId: 'comparison',
          operation: 'text-to-image',
        },
        choices,
        active: true,
        initialSearch: duplicateSearch,
      }),
    );
    expect(duplicateHtml).toContain(
      'Choose two different exact routes with priced text-to-image support.',
    );
  });

  it('normalizes same-model quick-chain drafts against destination operation constraints', async () => {
    const { validateGenerationInput } = await import('@media-router/contracts/generation');

    // 1. xai/grok-imagine-video text-to-video -> video-extend drops forbidden resolution and incompatible 16:9 aspectRatio
    const xaiDraft: GenerateInput = {
      modelId: 'xai/grok-imagine-video',
      operation: 'text-to-video',
      input: {
        prompt: 'Cinematic desert drone shot',
        resolution: '720p',
        aspectRatio: '16:9',
        duration: 5,
      },
      billing: 'managed',
      routing: { preference: 'cost', fallback: false },
    };
    const xaiExtend = studio
      .quickChainActionsForOutput('video/mp4', xaiDraft.modelId, catalog)
      .find((action: { id: string }) => action.id === 'extend-video');
    expect(xaiExtend).toBeDefined();
    const xaiNext = studio.buildQuickChainDraft({
      catalog,
      draft: xaiDraft,
      action: xaiExtend!,
      assetKey: 'inputs/ws-1/grok-out.mp4',
    });
    expect(xaiNext).not.toBeNull();
    expect(xaiNext!.input.resolution).toBeUndefined();
    expect(xaiNext!.input.aspectRatio).toBe('source');
    expect(xaiNext!.input.sourceVideo).toEqual({ assetKey: 'inputs/ws-1/grok-out.mp4' });
    expect(validateGenerationInput(xaiNext!)).toEqual([]);

    // 2. bfl/flux-3-video text-to-video -> video-edit drops forbidden resolution, duration, aspectRatio, audio
    const bflDraft: GenerateInput = {
      modelId: 'bfl/flux-3-video',
      operation: 'text-to-video',
      input: {
        prompt: 'Rain-slick neon boulevard',
        resolution: '1080p',
        aspectRatio: '16:9',
        duration: 10,
        audio: true,
      },
      billing: 'managed',
      routing: { preference: 'cost', fallback: false },
    };
    const bflEdit = studio
      .quickChainActionsForOutput('video/mp4', bflDraft.modelId, catalog)
      .find((action: { id: string }) => action.id === 'edit-video');
    expect(bflEdit).toBeDefined();
    const bflNext = studio.buildQuickChainDraft({
      catalog,
      draft: bflDraft,
      action: bflEdit!,
      assetKey: 'inputs/ws-1/bfl-out.mp4',
    });
    expect(bflNext).not.toBeNull();
    expect(bflNext!.input.resolution).toBeUndefined();
    expect(bflNext!.input.duration).toBeUndefined();
    expect(bflNext!.input.aspectRatio).toBeUndefined();
    expect(bflNext!.input.audio).toBeUndefined();
    expect(bflNext!.input.sourceVideo).toEqual({ assetKey: 'inputs/ws-1/bfl-out.mp4' });
    expect(validateGenerationInput(bflNext!)).toEqual([]);

    // 3. google/gemini-omni-1.2-flash 15s text-to-video -> video-extend reconciles 10s ceiling & source aspectRatio
    const omniDraft: GenerateInput = {
      modelId: 'google/gemini-omni-1.2-flash',
      operation: 'text-to-video',
      input: {
        prompt: 'Coastal lighthouse at dawn',
        resolution: '1080p',
        aspectRatio: '16:9',
        duration: 15,
      },
      billing: 'managed',
      routing: { preference: 'cost', fallback: false },
    };
    const omniExtend = studio
      .quickChainActionsForOutput('video/mp4', omniDraft.modelId, catalog)
      .find((action: { id: string }) => action.id === 'extend-video');
    expect(omniExtend).toBeDefined();
    const omniNext = studio.buildQuickChainDraft({
      catalog,
      draft: omniDraft,
      action: omniExtend!,
      assetKey: 'inputs/ws-1/omni-out.mp4',
    });
    expect(omniNext).not.toBeNull();
    expect(omniNext!.input.aspectRatio).toBe('source');
    expect(typeof omniNext!.input.duration).toBe('number');
    expect((omniNext!.input.duration as number) <= 10).toBe(true);
    expect(validateGenerationInput(omniNext!)).toEqual([]);

    // 4. Exhaustive sweep across every catalog model's quick-chain actions produces zero canonical issues
    const { getGenerationDefinition } = await import('@media-router/contracts/generation');
    for (const model of catalog.models) {
      const mediaType =
        model.modality === 'image' ? 'image/png' : model.modality === 'video' ? 'video/mp4' : null;
      if (!mediaType) continue;
      const sourceOp = model.modality === 'image' ? 'text-to-image' : 'text-to-video';
      const sourceDef = getGenerationDefinition(model.id, sourceOp);
      if (!sourceDef) continue;
      const sourceDraft: GenerateInput = {
        modelId: model.id,
        operation: sourceOp,
        input: { ...sourceDef.defaults, prompt: 'Test prompt' },
        billing: 'managed',
        routing: { preference: 'cost', fallback: false },
      };
      const actions = studio.quickChainActionsForOutput(mediaType, model.id, catalog);
      for (const action of actions) {
        const chained = studio.buildQuickChainDraft({
          catalog,
          draft: sourceDraft,
          action,
          assetKey: mediaType === 'image/png' ? 'inputs/ws-1/out.png' : 'inputs/ws-1/out.mp4',
        });
        expect(chained).not.toBeNull();
        expect(validateGenerationInput(chained!)).toEqual([]);
      }
    }
    // 5. Attaching an extracted last frame from Seedance 2.5 T2V (16:9) normalizes to i2v source aspectRatio
    const seedanceT2vDraft: GenerateInput = {
      modelId: 'bytedance/seedance-2.5',
      operation: 'text-to-video',
      input: {
        prompt: 'Lantern-lit wet cobblestones',
        resolution: '720p',
        aspectRatio: '16:9',
        duration: 5,
        draft: true,
      },
      billing: 'managed',
      routing: { preference: 'cost', fallback: false },
    };
    const extractedNext = studio.buildExtractedFrameDraft({
      catalog,
      draft: seedanceT2vDraft,
      currentModelId: 'bytedance/seedance-2.5',
      extractedAssetKey: 'inputs/ws-1/extracted-last-frame.png',
    });
    expect(extractedNext).not.toBeNull();
    expect(extractedNext!.operation).toBe('image-to-video');
    expect(extractedNext!.input.aspectRatio).toBe('source');
    expect(extractedNext!.input.draft).toBeUndefined();
    expect(extractedNext!.input.firstFrame).toEqual({
      assetKey: 'inputs/ws-1/extracted-last-frame.png',
    });
    expect(validateGenerationInput(extractedNext!)).toEqual([]);

    // 6. Kling 4.0 image-to-video with elements -> video-edit preserves supported elements
    const klingDraft: GenerateInput = {
      modelId: 'kling/kling-4.0',
      operation: 'image-to-video',
      input: {
        prompt: 'Keep @Element1 walking into the atrium',
        resolution: '720p',
        aspectRatio: 'source',
        duration: 5,
        firstFrame: { assetKey: 'inputs/ws-1/start.png' },
        elements: [{ id: 'Element1', images: [{ assetKey: 'inputs/ws-1/el1.png' }] }],
      },
      billing: 'managed',
      routing: { preference: 'cost', fallback: false },
    };
    const klingEditVideo = studio
      .quickChainActionsForOutput('video/mp4', klingDraft.modelId, catalog)
      .find((action: { id: string }) => action.id === 'edit-video');
    expect(klingEditVideo).toBeDefined();
    const klingNext = studio.buildQuickChainDraft({
      catalog,
      draft: klingDraft,
      action: klingEditVideo!,
      assetKey: 'inputs/ws-1/kling-out.mp4',
    });
    expect(klingNext).not.toBeNull();
    expect(klingNext!.input.elements).toEqual(klingDraft.input.elements);
    expect(validateGenerationInput(klingNext!)).toEqual([]);

    // 7. Quick-chain refuses to prepare a draft when routing restrictions exclude every destination route
    const restrictedDraft: GenerateInput = {
      modelId: 'openai/gpt-image-2',
      operation: 'text-to-image',
      input: { prompt: 'Studio ceramic vase', resolution: '1K' },
      billing: 'managed',
      routing: { preference: 'cost', fallback: false, deploymentIds: ['openai-undisclosed'] },
    };
    const upscaleAction = studio
      .quickChainActionsForOutput('image/png', restrictedDraft.modelId, catalog)
      .find((action: { id: string }) => action.id === 'upscale');
    expect(upscaleAction).toBeDefined();
    expect(
      studio.buildQuickChainDraft({
        catalog,
        draft: restrictedDraft,
        action: upscaleAction!,
        assetKey: 'inputs/ws-1/gpt-out.png',
      }),
    ).toBeNull();
  });

  it('derives first-party /media/:token/download URLs and executes native attachment vs blob fallback downloads cleanly', async () => {
    const validToken = `v1.${'A'.repeat(50)}.${'B'.repeat(43)}.mp4`;
    const capabilityUrl = `https://opengen.co/media/${validToken}`;
    expect(studio.buildOutputDownloadUrl(capabilityUrl)).toBe(`${capabilityUrl}/download`);
    expect(
      studio.buildOutputDownloadUrl(`https://opengen.co/media/${validToken}?utm_source=test`),
    ).toBeNull();
    expect(studio.buildOutputDownloadUrl(`https://opengen.co/media/${validToken}#frag`)).toBeNull();
    expect(studio.buildOutputDownloadUrl(`http://opengen.co/media/${validToken}`)).toBeNull();
    expect(
      studio.buildOutputDownloadUrl(`https://user:pass@opengen.co/media/${validToken}`),
    ).toBeNull();
    expect(studio.buildOutputDownloadUrl('https://opengen.co/media/short.mp4')).toBeNull();
    expect(studio.buildOutputDownloadUrl('https://private-storage.example/video.mp4')).toBeNull();

    // First-party capability URL triggers native attachment download synchronously without fetch().
    const fetchSpy = vi.fn<typeof fetch>();
    const clicked: Array<{
      href: string;
      download: string;
      rel: string;
      className: string;
      target?: string;
      clicked: boolean;
      removed: boolean;
    }> = [];
    const makeAnchor = () => {
      const record = {
        href: '',
        download: '',
        rel: '',
        className: '',
        target: undefined as string | undefined,
        clicked: false,
        removed: false,
        click() {
          this.clicked = true;
        },
        remove() {
          this.removed = true;
        },
      };
      clicked.push(record);
      return record;
    };
    const attachmentMode = await studio.performOutputDownload({
      outputUrl: capabilityUrl,
      filename: 'seedance-video.mp4',
      fetchFn: fetchSpy,
      createAnchor: makeAnchor,
    });
    expect(attachmentMode).toBe('attachment');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(clicked).toHaveLength(1);
    expect(clicked[0]).toMatchObject({
      href: `${capabilityUrl}/download`,
      download: 'seedance-video.mp4',
      rel: 'noreferrer',
      className: 'ph-no-capture',
      target: undefined,
      clicked: true,
      removed: true,
    });

    // Non-capability HTTPS URL uses blob download with ph-no-capture and 60s objectURL revocation.
    const scheduled: Array<{ fn: () => void; ms: number }> = [];
    const revoked: string[] = [];
    fetchSpy.mockResolvedValueOnce(
      new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { 'content-type': 'video/mp4' },
      }),
    );
    const blobMode = await studio.performOutputDownload({
      outputUrl: 'https://private-storage.example/clip.mp4',
      filename: 'clip.mp4',
      fetchFn: fetchSpy,
      createAnchor: makeAnchor,
      createObjectUrl: () => 'blob:https://opengen.co/clip-1',
      revokeObjectUrl: (url) => revoked.push(url),
      schedule: (fn, ms) => scheduled.push({ fn, ms }),
    });
    expect(blobMode).toBe('blob');
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(clicked[1]).toMatchObject({
      href: 'blob:https://opengen.co/clip-1',
      download: 'clip.mp4',
      className: 'ph-no-capture',
      target: undefined,
      clicked: true,
      removed: true,
    });
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]!.ms).toBe(60_000);
    scheduled[0]!.fn();
    expect(revoked).toEqual(['blob:https://opengen.co/clip-1']);

    // Failed blob download throws cleanly without synthesizing a popup anchor.
    fetchSpy.mockResolvedValueOnce(new Response('gone', { status: 410 }));
    await expect(
      studio.performOutputDownload({
        outputUrl: 'https://private-storage.example/expired.mp4',
        filename: 'expired.mp4',
        fetchFn: fetchSpy,
        createAnchor: makeAnchor,
      }),
    ).rejects.toThrow(/Download unavailable/);
    expect(clicked).toHaveLength(2);
  });

  it('renders actionable inline refresh for expired previews, hides expired media actions, and guards reused previews', () => {
    const nowMs = Date.UTC(2026, 11, 16, 22, 30, 0);
    const expiredIso = new Date(nowMs - 60_000).toISOString();
    const expiringSoonIso = new Date(nowMs + 30_000).toISOString();
    const freshIso = new Date(nowMs + 3_600_000).toISOString();
    const validToken = `v1.${'A'.repeat(50)}.${'B'.repeat(43)}.mp4`;
    const mediaUrl = `https://opengen.co/media/${validToken}`;

    const expiredJob = makeJob({
      input: {
        modelId: 'bytedance/seedance-2.5',
        operation: 'text-to-video',
        input: { prompt: 'Rainy street', resolution: '720p', aspectRatio: '16:9', duration: 5 },
      },
      outputs: [
        {
          outputIndex: 0,
          url: mediaUrl,
          mediaType: 'video/mp4',
          fidelity: 'unverified',
          expiresAt: expiredIso,
        },
      ],
    });
    const expiringSoonJob = makeJob({
      outputs: [{ ...expiredJob.outputs[0]!, expiresAt: expiringSoonIso }],
    });
    const freshJob = makeJob({
      outputs: [{ ...expiredJob.outputs[0]!, expiresAt: freshIso }],
    });
    const purgedJob = makeJob({
      deliveryStatus: 'expired',
      outputsPurgedAt: expiredIso,
      outputs: [{ ...expiredJob.outputs[0]!, expiresAt: expiredIso }],
    });

    expect(studio.canRefreshJobMedia(expiredJob)).toBe(true);
    expect(studio.canRefreshJobMedia(purgedJob)).toBe(false);
    expect(studio.jobHasExpiredOutputs(expiredJob, nowMs)).toBe(true);
    expect(studio.jobHasExpiredOutputs(expiringSoonJob, nowMs)).toBe(false);
    expect(studio.jobHasExpiringOutputs(expiringSoonJob, 60_000, nowMs)).toBe(true);
    expect(studio.jobHasExpiringOutputs(freshJob, 60_000, nowMs)).toBe(false);

    // Reused output previews must never store expired media URLs.
    expect(
      studio.buildReusedOutputPreview(expiredJob.outputs[0], 'inputs/ws-1/clip.mp4', nowMs),
    ).toBeUndefined();
    expect(
      studio.buildReusedOutputPreview(freshJob.outputs[0], 'inputs/ws-1/clip.mp4', nowMs),
    ).toEqual({
      'inputs/ws-1/clip.mp4': { previewUrl: mediaUrl, mediaType: 'video/mp4' },
    });

    // In-flight refresh dedupe must require matching jobId, epoch, AND workspace boundary.
    const inFlight = { jobId: 'job-a', epoch: 1, boundary: 'ws-a' };
    expect(
      studio.shouldReuseInFlightRefresh(inFlight, { jobId: 'job-a', epoch: 1, boundary: 'ws-a' }),
    ).toBe(true);
    expect(
      studio.shouldReuseInFlightRefresh(inFlight, { jobId: 'job-a', epoch: 3, boundary: 'ws-a' }),
    ).toBe(false);
    expect(
      studio.shouldReuseInFlightRefresh(inFlight, { jobId: 'job-a', epoch: 1, boundary: 'ws-b' }),
    ).toBe(false);
    expect(
      studio.shouldReuseInFlightRefresh(inFlight, { jobId: 'job-b', epoch: 1, boundary: 'ws-a' }),
    ).toBe(false);
    expect(
      studio.shouldReuseInFlightRefresh(null, { jobId: 'job-a', epoch: 1, boundary: 'ws-a' }),
    ).toBe(false);

    // Expired output renders inline Refresh preview link CTA and hides stale Download / Full screen / Extract buttons.
    const expiredHtml = renderToStaticMarkup(
      createElement(studio.PlaygroundResult, {
        job: expiredJob,
        draft: expiredJob.input,
        catalog,
        onRefresh: () => {},
      }),
    );
    expect(expiredHtml).toContain('Refresh preview link');
    expect(expiredHtml).not.toContain('<video');
    expect(expiredHtml).not.toContain('>Download<');
    expect(expiredHtml).not.toContain('Full screen');
    expect(expiredHtml).not.toContain('Extract last frame');

    // Refreshing state disables both Refresh preview link and Refresh existing job with aria-busy.
    const refreshingHtml = renderToStaticMarkup(
      createElement(studio.PlaygroundResult, {
        job: expiredJob,
        draft: expiredJob.input,
        catalog,
        refreshing: true,
        onRefresh: () => {},
      }),
    );
    expect(refreshingHtml).toContain('Refreshing preview…');
    expect(refreshingHtml).toContain('Refreshing…');
    expect(refreshingHtml).toContain('aria-busy="true"');

    // Purged jobs explain that outputs are gone and omit the Refresh preview link CTA.
    const purgedHtml = renderToStaticMarkup(
      createElement(studio.PlaygroundResult, {
        job: purgedJob,
        draft: purgedJob.input,
        catalog,
        onRefresh: () => {},
      }),
    );
    expect(purgedHtml).toContain('purged or are no longer stored');
    expect(purgedHtml).not.toContain('Refresh preview link');

    // AudioWaveformPlayer reflects downloading state and derives first-party attachment href without target=_blank.
    const audioToken = `v1.${'A'.repeat(50)}.${'B'.repeat(43)}.mp3`;
    const audioUrl = `https://opengen.co/media/${audioToken}`;
    const audioDownloadingHtml = renderToStaticMarkup(
      createElement(studio.AudioWaveformPlayer, {
        src: audioUrl,
        downloading: true,
        onDownload: () => {},
      }),
    );
    expect(audioDownloadingHtml).toContain('Downloading…');
    expect(audioDownloadingHtml).toContain('disabled=""');
    expect(audioDownloadingHtml).toContain('aria-busy="true"');

    const audioStandaloneCapabilityHtml = renderToStaticMarkup(
      createElement(studio.AudioWaveformPlayer, { src: audioUrl }),
    );
    expect(audioStandaloneCapabilityHtml).toContain(`href="${audioUrl}/download"`);
    expect(audioStandaloneCapabilityHtml).toContain('ph-no-deadclick');
    expect(audioStandaloneCapabilityHtml).not.toContain('target="_blank"');

    const audioStandaloneExternalHtml = renderToStaticMarkup(
      createElement(studio.AudioWaveformPlayer, { src: 'https://private-storage.example/out.mp3' }),
    );
    expect(audioStandaloneExternalHtml).toContain('target="_blank"');
    expect(audioStandaloneExternalHtml).toContain('ph-no-deadclick');
  });
});
