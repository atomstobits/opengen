import { build } from 'esbuild';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { OwnedAssetView } from '@media-router/contracts';

// Next preserves JSX in its local tsconfig. Compile the actual client components with the
// production JSX runtime for SSR fixtures, without changing the monorepo/Vitest configuration.
const requireFromTest = createRequire(import.meta.url);
const nodeModulesDir = dirname(dirname(requireFromTest.resolve('react/package.json')));
const temporary = await mkdtemp(join(nodeModulesDir, '.playground-media-widgets-'));
const entry = join(temporary, 'components.cjs');
await build({
  stdin: {
    contents: [
      "export { ACCEPT_BY_MEDIA_KIND, ReferenceUpload, normalizeUploadMediaType, uploadFileToWorkspaceAssets } from './apps/web/app/reference-upload';",
      "export { WorkspaceAssetPicker, formatAssetBytes, formatAssetExpiry, parseWorkspaceAssetListResponse, shortenAssetKey } from './apps/web/app/workspace-asset-picker';",
      "export { CORS_MASK_NOTICE, DEFAULT_MASK_SIZE, MaskBrushModal, createMaskRgbaPixels, isCanvasSecurityError } from './apps/web/app/mask-brush-modal';",
      "export { AudioRecorderControl, formatRecordingDuration, hasAudioRecordingSupport, normalizeRecordedAudioMimeType, recordingFilenameForMime, selectSupportedAudioMimeType } from './apps/web/app/audio-recorder-control';",
    ].join('\n'),
    resolveDir: resolve(import.meta.dirname, '..'),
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
});

const {
  ACCEPT_BY_MEDIA_KIND,
  ReferenceUpload,
  normalizeUploadMediaType,
  uploadFileToWorkspaceAssets,
  WorkspaceAssetPicker,
  formatAssetBytes,
  formatAssetExpiry,
  parseWorkspaceAssetListResponse,
  shortenAssetKey,
  CORS_MASK_NOTICE,
  DEFAULT_MASK_SIZE,
  MaskBrushModal,
  createMaskRgbaPixels,
  isCanvasSecurityError,
  AudioRecorderControl,
  formatRecordingDuration,
  hasAudioRecordingSupport,
  normalizeRecordedAudioMimeType,
  recordingFilenameForMime,
  selectSupportedAudioMimeType,
} = requireFromTest(entry) as typeof import('../apps/web/app/reference-upload') &
  typeof import('../apps/web/app/workspace-asset-picker') &
  typeof import('../apps/web/app/mask-brush-modal') &
  typeof import('../apps/web/app/audio-recorder-control');

afterAll(() => rm(temporary, { recursive: true, force: true }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('ReferenceUpload and uploadFileToWorkspaceAssets', () => {
  it('supports document (PDF) accept attribute alongside image, video, and audio', () => {
    expect(ACCEPT_BY_MEDIA_KIND.document).toBe('application/pdf,.pdf');

    const docHtml = renderToStaticMarkup(
      createElement(ReferenceUpload, {
        authenticated: true,
        media: 'document',
        label: 'Reference 1',
        dropZoneLabel: 'Drop PDF brief',
        multiple: true,
        onAttach: () => {},
      }),
    );
    expect(docHtml).toContain('accept="application/pdf,.pdf"');
    expect(docHtml).toContain('multiple=""');
    expect(docHtml).toContain('Drop PDF brief');
    expect(docHtml).toContain('aria-label="Upload reference 1 document"');

    const imgHtml = renderToStaticMarkup(
      createElement(ReferenceUpload, {
        authenticated: false,
        media: 'image',
        label: 'First frame',
        showHint: true,
        onAttach: () => {},
      }),
    );
    expect(imgHtml).toContain('accept="image/png,image/jpeg,image/webp"');
    expect(imgHtml).toContain('disabled=""');
    expect(imgHtml).toContain('Sign in with generate access');
  });

  it('normalizes MIME parameters and infers PDF fallback cleanly', () => {
    expect(
      normalizeUploadMediaType(new File(['abc'], 'voice.webm', { type: 'audio/webm;codecs=opus' })),
    ).toBe('audio/webm');
    expect(normalizeUploadMediaType(new File(['abc'], 'clip.wav', { type: 'audio/x-wav' }))).toBe(
      'audio/wav',
    );
    expect(
      normalizeUploadMediaType(new File(['%PDF-1.7'], 'brief.pdf', { type: '' }), 'document'),
    ).toBe('application/pdf');
    expect(
      normalizeUploadMediaType(
        new File(['qt'], 'iphone-clip.mov', { type: 'video/quicktime' }),
        'video',
      ),
    ).toBe('video/quicktime');
    expect(
      normalizeUploadMediaType(new File(['qt'], 'iphone-clip.MOV', { type: '' }), 'video'),
    ).toBe('video/quicktime');
    expect(ACCEPT_BY_MEDIA_KIND.video).toContain('video/quicktime');
  });

  it('uploads QuickTime MOV clips via /api/assets prepare, PUT, and /api/assets/complete', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            key: 'inputs/ws_1/clip-123.mov',
            uploadUrl: 'https://uploads.example.invalid/put-mov',
            headers: { 'content-type': 'video/quicktime' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            assetKey: 'inputs/ws_1/clip-123.mov',
            state: 'ready',
            mediaType: 'video/quicktime',
            byteLength: 16,
            sha256: 'cafebabe',
            expiresAt: '2099-01-01T00:00:00.000Z',
            deletionPending: false,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:https://opengen.test/mov-1');

    const movFile = new File([new Uint8Array(16)], 'apple-clip.mov', { type: 'video/quicktime' });
    const uploaded = await uploadFileToWorkspaceAssets(movFile, { expectedMedia: 'video' });

    expect(uploaded).toEqual({
      key: 'inputs/ws_1/clip-123.mov',
      filename: 'apple-clip.mov',
      mediaType: 'video/quicktime',
      previewUrl: 'blob:https://opengen.test/mov-1',
    });
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]?.body))).toEqual({
      mediaType: 'video/quicktime',
      size: 16,
    });
    expect(fetchMock.mock.calls[1]![0]).toBe('https://uploads.example.invalid/put-mov');
    expect(fetchMock.mock.calls[2]![0]).toBe('/api/assets/complete');
  });

  it('uploads via /api/assets prepare, PUT, and /api/assets/complete and creates session previewUrl', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            key: 'inputs/ws_1/abc-123.pdf',
            uploadUrl: 'https://uploads.example.invalid/put-target',
            headers: { 'content-type': 'application/pdf' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            assetKey: 'inputs/ws_1/abc-123.pdf',
            state: 'ready',
            mediaType: 'application/pdf',
            byteLength: 10,
            sha256: 'deadbeef',
            expiresAt: '2099-01-01T00:00:00.000Z',
            deletionPending: false,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);
    const createObjectUrlSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:https://opengen.test/pdf-1');

    const pdfFile = new File(['%PDF-1.7\n'], 'storyboard.pdf', { type: 'application/pdf' });
    const uploaded = await uploadFileToWorkspaceAssets(pdfFile, { expectedMedia: 'document' });

    expect(uploaded).toEqual({
      key: 'inputs/ws_1/abc-123.pdf',
      filename: 'storyboard.pdf',
      mediaType: 'application/pdf',
      previewUrl: 'blob:https://opengen.test/pdf-1',
    });
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/assets');
    expect(fetchMock.mock.calls[1]![0]).toBe('https://uploads.example.invalid/put-target');
    expect(fetchMock.mock.calls[2]![0]).toBe('/api/assets/complete');
  });

  it('cleans up prepared key with DELETE /api/assets when completion fails', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            key: 'inputs/ws_1/bad.png',
            uploadUrl: 'https://uploads.example.invalid/put',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            assetKey: 'inputs/ws_1/bad.png',
            state: 'failed',
            mediaType: 'image/png',
            byteLength: 4,
            sha256: null,
            expiresAt: null,
            deletionPending: false,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ deleted: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const pngFile = new File([new Uint8Array([1, 2, 3, 4])], 'bad.png', { type: 'image/png' });
    await expect(uploadFileToWorkspaceAssets(pngFile, { expectedMedia: 'image' })).rejects.toThrow(
      /failed/i,
    );
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[3]![0]).toBe('/api/assets');
    expect(fetchMock.mock.calls[3]![1]).toMatchObject({ method: 'DELETE' });
  });

  it('stops drop event propagation on ReferenceUpload so parent dropzones do not double-handle single-slot drops', async () => {
    const source = await readFile(
      resolve(import.meta.dirname, '../apps/web/app/reference-upload.tsx'),
      'utf8',
    );
    const onDropMatch = source.match(/onDrop=\{\(event\)\s*=>\s*\{[\s\S]*?\}\}/);
    expect(onDropMatch?.[0]).toBeDefined();
    expect(onDropMatch![0]).toContain('event.preventDefault()');
    expect(onDropMatch![0]).toContain('event.stopPropagation()');
  });
});

describe('WorkspaceAssetPicker', () => {
  const sampleAssets: OwnedAssetView[] = [
    {
      assetKey: 'inputs/ws_1/11111111-2222-3333-4444-555555555555.png',
      state: 'ready',
      mediaType: 'image/png',
      byteLength: 204800,
      sha256: 'abc123',
      expiresAt: '2099-05-01T00:00:00.000Z',
      deletionPending: false,
    },
    {
      assetKey: 'inputs/ws_1/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.pdf',
      state: 'ready',
      mediaType: 'application/pdf',
      byteLength: 1048576,
      sha256: 'def456',
      expiresAt: null,
      deletionPending: false,
    },
    {
      assetKey: 'inputs/ws_1/99999999-0000-0000-0000-111111111111.wav',
      state: 'ready',
      mediaType: 'audio/wav',
      byteLength: 512,
      sha256: 'ghi789',
      expiresAt: '2099-06-01T00:00:00.000Z',
      deletionPending: true,
    },
  ];

  it('renders nothing when closed and renders OwnedAssetView cards + previewCache thumbnails when open', () => {
    const closedHtml = renderToStaticMarkup(
      createElement(WorkspaceAssetPicker, {
        open: false,
        onSelect: () => {},
        onClose: () => {},
      }),
    );
    expect(closedHtml).toBe('');

    const openHtml = renderToStaticMarkup(
      createElement(WorkspaceAssetPicker, {
        open: true,
        onSelect: () => {},
        onClose: () => {},
        initialItems: sampleAssets,
        initialNextCursor: 'cursor-page-2',
        previewCache: {
          'inputs/ws_1/11111111-2222-3333-4444-555555555555.png': {
            previewUrl: 'blob:https://opengen.test/cached-thumb',
            mediaType: 'image/png',
          },
        },
      }),
    );

    expect(openHtml).toContain('role="dialog"');
    expect(openHtml).toContain('Workspace assets');
    expect(openHtml).toContain('src="blob:https://opengen.test/cached-thumb"');
    expect(openHtml).toContain('image/png');
    expect(openHtml).toContain('200.0 KB');
    expect(openHtml).toContain('Expires 2099-05-01');
    expect(openHtml).toContain('application/pdf');
    expect(openHtml).toContain('1.00 MB');
    expect(openHtml).toContain('Retained in workspace');
    expect(openHtml).toContain('Deletion pending');
    expect(openHtml).toContain('Load more');
    expect(openHtml).not.toContain('undefined');
  });

  it('parses both OwnedAssetListPage bodies and bare arrays with X-Next-Cursor', () => {
    const pageResult = parseWorkspaceAssetListResponse({
      items: [sampleAssets[0]],
      nextCursor: 'next-1',
    });
    expect(pageResult.items).toHaveLength(1);
    expect(pageResult.items[0]!.assetKey).toBe(sampleAssets[0]!.assetKey);
    expect(pageResult.nextCursor).toBe('next-1');

    const bareResult = parseWorkspaceAssetListResponse(
      [sampleAssets[1]],
      new Headers({ 'x-next-cursor': 'header-cursor' }),
    );
    expect(bareResult.items).toHaveLength(1);
    expect(bareResult.items[0]!.assetKey).toBe(sampleAssets[1]!.assetKey);
    expect(bareResult.nextCursor).toBe('header-cursor');
  });

  it('formats asset keys, bytes, and expirations cleanly', () => {
    expect(shortenAssetKey('inputs/ws/short.png')).toBe('short.png');
    expect(shortenAssetKey('inputs/ws/11111111-2222-3333-4444-555555555555.png')).toContain('…');
    expect(formatAssetBytes(null)).toBe('Unknown size');
    expect(formatAssetBytes(512)).toBe('512 B');
    expect(formatAssetExpiry(null)).toBe('Retained in workspace');
  });
});

describe('MaskBrushModal', () => {
  it('renders null when closed and renders canvas + brush controls when open', () => {
    expect(
      renderToStaticMarkup(
        createElement(MaskBrushModal, {
          open: false,
          onComplete: () => {},
          onClose: () => {},
        }),
      ),
    ).toBe('');

    const html = renderToStaticMarkup(
      createElement(MaskBrushModal, {
        open: true,
        referencePreviewUrl: 'blob:https://opengen.test/ref.png',
        onComplete: () => {},
        onClose: () => {},
      }),
    );

    expect(html).toContain('role="dialog"');
    expect(html).toContain('<canvas');
    expect(html).toContain(`width="${DEFAULT_MASK_SIZE}"`);
    expect(html).toContain(`height="${DEFAULT_MASK_SIZE}"`);
    expect(html).toContain('crossorigin="anonymous"');
    expect(html).toContain('>Brush<');
    expect(html).toContain('>Eraser<');
    expect(html).toContain('min="4"');
    expect(html).toContain('max="96"');
    expect(html).toContain('>Invert mask<');
    expect(html).toContain('>Undo<');
    expect(html).toContain('>Clear<');
    expect(html).toContain('>Save mask<');
  });

  it('exports OpenAI/fal-compatible RGBA mask pixels (unpainted alpha=255, painted alpha=0, inverted flips)', () => {
    // 2x1 canvas: pixel 0 unpainted (alpha 0), pixel 1 painted (alpha 255)
    const strokes = new Uint8ClampedArray([0, 0, 0, 0, 255, 255, 255, 255]);

    const normal = createMaskRgbaPixels(strokes, 2, 1, { inverted: false });
    expect(Array.from(normal)).toEqual([255, 255, 255, 255, 0, 0, 0, 0]);

    const inverted = createMaskRgbaPixels(strokes, 2, 1, { inverted: true });
    expect(Array.from(inverted)).toEqual([0, 0, 0, 0, 255, 255, 255, 255]);
  });

  it('identifies canvas SecurityError for graceful CORS handling', () => {
    const domErr = new Error('Tainted canvases may not be exported.');
    domErr.name = 'SecurityError';
    expect(isCanvasSecurityError(domErr)).toBe(true);
    expect(isCanvasSecurityError(new Error('Network error'))).toBe(false);
    expect(CORS_MASK_NOTICE).toContain('CORS');
  });

  it('keeps renderPreview and initCanvases stable across inverted toggles so Invert mask does not wipe strokes or dimensions', async () => {
    const source = await readFile(
      resolve(import.meta.dirname, '../apps/web/app/mask-brush-modal.tsx'),
      'utf8',
    );
    expect(source).toContain('const invertedRef = useRef(inverted);');
    expect(source).toMatch(/const renderPreview = useCallback\([\s\S]*?\n\s*\}, \[\]\);/);
    expect(source).not.toMatch(/const renderPreview = useCallback\([\s\S]*?\[inverted\]\s*\);/);
    expect(source).toMatch(
      /useEffect\(\(\) => \{\s*if \(!open\) return;\s*renderPreview\(inverted\);\s*\}, \[open, inverted, renderPreview\]\);/,
    );
  });

  it('aborts and invalidates pending mask saves when the modal closes or workspace authority changes', async () => {
    const source = await readFile(
      resolve(import.meta.dirname, '../apps/web/app/mask-brush-modal.tsx'),
      'utf8',
    );
    expect(source).toContain('const authorityKey = JSON.stringify(authority);');
    expect(source).toContain('const saveAbortRef = useRef<AbortController | null>(null);');
    expect(source).toContain('saveAbortRef.current?.abort();');
    expect(source).toContain('signal: controller.signal,');
    expect(source).toContain('revokeLocalPreviewUrl(uploaded.previewUrl);');
  });
});

describe('AudioRecorderControl', () => {
  it('renders graceful unsupported/disabled fallback markup under SSR', () => {
    const html = renderToStaticMarkup(
      createElement(AudioRecorderControl, {
        onUploaded: () => {},
      }),
    );
    expect(html).toContain('Record audio');
    expect(html).toContain('disabled=""');
    expect(html).toContain('Microphone recording is unavailable in this browser');

    const disabledHtml = renderToStaticMarkup(
      createElement(AudioRecorderControl, {
        disabled: true,
        onUploaded: () => {},
      }),
    );
    expect(disabledHtml).toContain('Sign in with generate access to record private audio');
  });

  it('detects MediaRecorder support and selects normalized audio MIME types cleanly', () => {
    expect(hasAudioRecordingSupport()).toBe(false);

    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia: vi.fn() },
    });
    vi.stubGlobal('MediaRecorder', {
      isTypeSupported: (mime: string) => mime === 'audio/ogg',
    });

    expect(hasAudioRecordingSupport()).toBe(true);
    expect(selectSupportedAudioMimeType()).toBe('audio/ogg');
    expect(normalizeRecordedAudioMimeType('audio/webm;codecs=opus')).toBe('audio/webm');
    expect(recordingFilenameForMime('audio/ogg')).toBe('recording.ogg');
    expect(recordingFilenameForMime('audio/mp4')).toBe('recording.m4a');
    expect(formatRecordingDuration(15_400)).toBe('0:15');
  });

  it('tracks mount and attempt lifetime so late getUserMedia resolutions after unmount stop tracks without starting recording', async () => {
    const source = await readFile(
      resolve(import.meta.dirname, '../apps/web/app/audio-recorder-control.tsx'),
      'utf8',
    );
    expect(source).toContain('const mountedRef = useRef(true);');
    expect(source).toContain('const attemptIdRef = useRef(0);');
    expect(source).toContain('mountedRef.current = false;');
    expect(source).toContain('attemptIdRef.current += 1;');
    expect(source).toMatch(
      /const stream = await navigator\.mediaDevices\.getUserMedia\(\{ audio: true \}\);\s*if \(!mountedRef\.current \|\| attemptIdRef\.current !== attemptId\) \{\s*stopTracks\(stream\);\s*return;\s*\}/,
    );
  });

  it('invokes latest async upload completion callbacks via refs across AudioRecorderControl, MaskBrushModal, and ReferencesEditor', async () => {
    const audioSource = await readFile(
      resolve(import.meta.dirname, '../apps/web/app/audio-recorder-control.tsx'),
      'utf8',
    );
    expect(audioSource).toContain('const onUploadedRef = useRef(onUploaded);');
    expect(audioSource).toContain('onUploadedRef.current = onUploaded;');
    expect(audioSource).toContain('onUploadedRef.current(uploaded);');

    const maskSource = await readFile(
      resolve(import.meta.dirname, '../apps/web/app/mask-brush-modal.tsx'),
      'utf8',
    );
    expect(maskSource).toContain('const onCompleteRef = useRef(onComplete);');
    expect(maskSource).toContain('onCompleteRef.current(uploaded);');
    expect(maskSource).toContain('onCloseRef.current();');

    const controlsSource = await readFile(
      resolve(import.meta.dirname, '../apps/web/app/playground-controls.tsx'),
      'utf8',
    );
    expect(controlsSource).toContain('const onChangeRef = useRef(onChange);');
    expect(controlsSource).toContain('onChangeRef.current(next.length ? next : undefined);');

    const resultSource = await readFile(
      resolve(import.meta.dirname, '../apps/web/app/playground-result.tsx'),
      'utf8',
    );
    expect(resultSource).toContain('latestDraftVersionRef.current !== startDraftVersion');
    expect(resultSource).not.toContain('onChainActionRef');

    const structuredSource = await readFile(
      resolve(import.meta.dirname, '../apps/web/app/structured-inputs.tsx'),
      'utf8',
    );
    expect(structuredSource).toContain("useStableRowKeys(value, 'element')");
    expect(structuredSource).toContain("useStableRowKeys(value, 'keyframe')");
    expect(structuredSource).toContain('key={rowKey}');
    expect(controlsSource).toContain("useStableRowKeys(value, 'ref')");

    const historySource = await readFile(
      resolve(import.meta.dirname, '../apps/web/app/playground-history.tsx'),
      'utf8',
    );
    expect(historySource).toContain('const abortRef = useRef<AbortController | null>(null);');
    expect(historySource).toContain('const requestIdRef = useRef(0);');
    expect(historySource).toContain('abortRef.current?.abort();');
  });
});
