import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { catalog, getModelRoutes, listCollections, listedModels } from '@media-router/catalog';
import type { GenerateInput, Job, Operation, WorldSessionView } from '@media-router/contracts';
import { generationOperations } from '@media-router/contracts/generation';
import {
  isPublicCdnCacheablePath,
  isWorldSessionPath,
  publicCorsAllowMethods,
  registeredBackendPath,
  worldSessionPaths,
} from '../apps/web/app/registered-http';
import {
  formatRateUnitShort,
  formatRouteUnitPrice,
} from '../apps/web/app/route-pricing-comparison';
import { formatCompactUnitPrice } from '../apps/web/app/series-pricing-summary';
import { buildPrecomputedModelsCatalog } from '../apps/web/app/catalog-slice';
import { homePriceModels } from '../apps/web/app/home-price-data';
import { settingsLabel, unitLabel } from '../apps/web/app/series-estimates';

const testDir = dirname(fileURLToPath(import.meta.url));
const ossDir = resolve(testDir, '..');
const requireFromTest = createRequire(import.meta.url);
const nodeModulesDir = dirname(dirname(requireFromTest.resolve('react/package.json')));
const temporary = await mkdtemp(join(nodeModulesDir, '.web-3d-world-ui-'));
const entry = join(temporary, 'web-3d-world-bundle.cjs');

await build({
  stdin: {
    contents: `
      export {
        ACCEPT_BY_MEDIA_KIND,
        normalizeUploadMediaType,
      } from './apps/web/app/reference-upload';
      export {
        mediaTypeBadgeLabel,
        WorkspaceAssetPicker,
      } from './apps/web/app/workspace-asset-picker';
      export { buildMediaDownloadUrl } from './apps/web/app/audio-waveform-player';
      export {
        PlaygroundResult,
        buildOutputDownloadFilename,
        buildOutputDownloadUrl,
      } from './apps/web/app/playground-result';
      export { PlaygroundHistory } from './apps/web/app/playground-history';
      export { PlaygroundPricing } from './apps/web/app/playground-pricing';
      export {
        CANVAS_TAP_MAX_TRAVEL_PX,
        Model3dViewer,
        Model3dFallbackCard,
        disposeThreeObjectTree,
        formatGlbByteSize,
        isAllowedGlbSourceUrl,
        isCanvasTapGesture,
        model3dHintText,
      } from './apps/web/app/model-3d-viewer';
      export {
        FAL_WMA_CONTROL_CHANNEL_LABEL,
        WorldSessionPlayer,
        buildFalConfigurePayloadFromSession,
        buildGoogleGenieBrowserWsUrl,
        buildGoogleInteractionConnectEvent,
        buildGoogleWorldSetupEvent,
        buildWorldPricingDraft,
        buildWorldSessionCreatePayload,
        canRetryWorldConnection,
        canStartWorldSession,
        clearPendingWorldCreate,
        computeWorldSessionPreStartQuote,
        decodeBase64Bytes,
        formatSessionClock,
        formatSessionUsd,
        isDefinitiveCreateRejectionStatus,
        isResearchOnlyLicense,
        parseGoogleWorldEvent,
        parseGoogleWorldEvents,
        pcm16StereoToFloat32Channels,
        readPendingWorldCreate,
        reconcilePendingWorldCreateLookup,
        resolveEffectiveWorldModel,
        resolveGoogleFrameMimeType,
        resolveWorldSessionDurationSeconds,
        shouldCaptureCanvasKeyEvent,
        shouldEndWorldSessionOnUnload,
        worldSessionCreateFingerprint,
        writePendingWorldCreate,
      } from './apps/web/app/world-session-player';
      export {
        ModelsCatalogView,
        modalityLabel,
        parseCatalogModalityParam,
      } from './apps/web/app/models-catalog-view';
      export { CanonicalControls } from './apps/web/app/playground-controls';
      export { getPlaygroundFields } from './apps/web/app/playground-fields';
      export {
        initialPlaygroundRequest,
        isPlaygroundDraft,
      } from './apps/web/app/playground-request';
      export {
        quickChainActionsForOutput,
        reuseDestinations,
      } from './apps/web/app/playground-reuse';
      export {
        buildAgentBrief,
        buildCurlSnippet,
        buildMcpSnippet,
      } from './apps/web/app/playground-code-tabs';
      export { getPlaygroundExample } from './apps/web/app/playground-example';
      export { resolvePromptlessExampleFallback } from './apps/web/app/playground-example-disclosure';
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
  external: [
    'react',
    'react-dom',
    'react/jsx-runtime',
    'next/link',
    'next/navigation',
    'next/dynamic',
    'three',
  ],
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
    '@media-router/catalog/displayed-price': resolve(
      ossDir,
      'packages/catalog/src/displayed-price.ts',
    ),
    '@media-router/catalog/expected-costs': resolve(
      ossDir,
      'packages/catalog/src/expected-costs.ts',
    ),
    '@media-router/catalog/series-meta': resolve(ossDir, 'packages/catalog/src/series-meta.ts'),
    '@media-router/catalog/route-order': resolve(ossDir, 'packages/catalog/src/route-order.ts'),
    '@media-router/catalog/rate-units': resolve(ossDir, 'packages/catalog/src/rate-units.ts'),
    '@media-router/catalog/preview-models': resolve(
      ossDir,
      'packages/catalog/src/preview-models.ts',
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

const web = requireFromTest(entry) as typeof import('../apps/web/app/reference-upload') &
  typeof import('../apps/web/app/workspace-asset-picker') &
  typeof import('../apps/web/app/audio-waveform-player') &
  typeof import('../apps/web/app/playground-result') &
  typeof import('../apps/web/app/playground-history') &
  typeof import('../apps/web/app/playground-pricing') &
  typeof import('../apps/web/app/model-3d-viewer') &
  typeof import('../apps/web/app/world-session-player') &
  typeof import('../apps/web/app/models-catalog-view') &
  typeof import('../apps/web/app/playground-controls') &
  typeof import('../apps/web/app/playground-fields') &
  typeof import('../apps/web/app/playground-request') &
  typeof import('../apps/web/app/playground-reuse') &
  typeof import('../apps/web/app/playground-code-tabs') &
  typeof import('../apps/web/app/playground-example') &
  typeof import('../apps/web/app/playground-example-disclosure');

afterAll(async () => {
  await rm(temporary, { recursive: true, force: true });
});

afterEach(() => {
  vi.restoreAllMocks();
});

const VALID_CAPABILITY_GLB_URL = `https://opengen.dev/media/v1.${'a'.repeat(50)}.${'b'.repeat(43)}.glb`;

describe('3D .glb upload MIME normalization & asset labels', () => {
  it('normalizes .glb uploads across empty, octet-stream, and vendor glTF MIME types', () => {
    expect(web.ACCEPT_BY_MEDIA_KIND.mesh).toBe('model/gltf-binary,.glb');
    expect(web.normalizeUploadMediaType({ name: 'character.glb', type: '' }, 'mesh')).toBe(
      'model/gltf-binary',
    );
    expect(
      web.normalizeUploadMediaType({ name: 'mesh.GLB', type: 'application/octet-stream' }, 'mesh'),
    ).toBe('model/gltf-binary');
    expect(
      web.normalizeUploadMediaType({ name: 'model.glb', type: 'model/gltf-binary' }, 'mesh'),
    ).toBe('model/gltf-binary');
    expect(
      web.normalizeUploadMediaType({ name: 'model.glb', type: 'model/gltf+binary' }, 'mesh'),
    ).toBe('model/gltf-binary');
    expect(
      web.normalizeUploadMediaType({ name: 'model.glb', type: 'application/gltf-binary' }, 'mesh'),
    ).toBe('model/gltf-binary');
    // Unverified JSON .gltf or .obj files must never be coerced into model/gltf-binary.
    expect(
      web.normalizeUploadMediaType({ name: 'scene.gltf', type: 'model/gltf+json' }, 'mesh'),
    ).toBe('model/gltf+json');
    expect(web.normalizeUploadMediaType({ name: 'mesh.obj', type: '' }, 'mesh')).toBe('');
    expect(web.mediaTypeBadgeLabel('model/gltf-binary')).toBe('3D');
  });
});

describe('3D .glb capability download URLs & filenames', () => {
  it('derives first-party /download URLs strictly for verified .glb capability URLs', () => {
    expect(web.buildMediaDownloadUrl(VALID_CAPABILITY_GLB_URL)).toBe(
      `${VALID_CAPABILITY_GLB_URL}/download`,
    );
    expect(web.buildOutputDownloadUrl(VALID_CAPABILITY_GLB_URL)).toBe(
      `${VALID_CAPABILITY_GLB_URL}/download`,
    );
    // Reject non-HTTPS, external/unverified URLs, query strings, or non-GLB 3D extensions.
    expect(
      web.buildMediaDownloadUrl(VALID_CAPABILITY_GLB_URL.replace('https://', 'http://')),
    ).toBeNull();
    expect(web.buildMediaDownloadUrl(`${VALID_CAPABILITY_GLB_URL}?sig=1`)).toBeNull();
    expect(
      web.buildMediaDownloadUrl(VALID_CAPABILITY_GLB_URL.replace(/\.glb$/, '.gltf')),
    ).toBeNull();
    expect(web.buildMediaDownloadUrl('https://storage.googleapis.com/bucket/model.glb')).toBeNull();

    expect(
      web.buildOutputDownloadFilename(
        {
          input: {
            modelId: 'tripo/tripo-h3.5',
            operation: 'text-to-3d',
            input: { prompt: 'ceramic mug' },
          },
        },
        { mediaType: 'model/gltf-binary' },
        0,
      ),
    ).toBe('tripo-tripo-h3-5-text-to-3d-1.glb');

    expect(web.isAllowedGlbSourceUrl(VALID_CAPABILITY_GLB_URL)).toBe(true);
    expect(web.isAllowedGlbSourceUrl('/media/v1.abc.def.glb')).toBe(true);
    expect(web.isAllowedGlbSourceUrl('javascript:alert(1)')).toBe(false);
    expect(web.isAllowedGlbSourceUrl('http://example.com/a.glb')).toBe(false);
  });
});

describe('Model3dViewer SSR / WebGL-unavailable fallback & GPU disposal', () => {
  it('renders a clean fallback card with .glb download link under SSR / when WebGL is unavailable', () => {
    const html = renderToStaticMarkup(
      createElement(web.Model3dViewer, {
        src: VALID_CAPABILITY_GLB_URL,
        title: 'Ceramic mug 3D output',
        downloadName: 'ceramic-mug.glb',
        byteLength: 4_520_000,
        webglAvailable: false,
      }),
    );
    expect(html).toContain('data-testid="model-3d-fallback"');
    expect(html).toContain('glTF 2.0 Binary · .glb');
    expect(html).toContain('Ceramic mug 3D output');
    expect(html).toContain('4.31 MB');
    expect(html).toContain(`${VALID_CAPABILITY_GLB_URL}/download`);
    expect(html).toContain('Download .glb');

    // Embedded contexts (PlaygroundResult, Lightbox, JobDetailDrawer) pass showDownload={false}.
    const embeddedHtml = renderToStaticMarkup(
      createElement(web.Model3dViewer, {
        src: VALID_CAPABILITY_GLB_URL,
        title: 'Ceramic mug 3D output',
        downloadName: 'ceramic-mug.glb',
        byteLength: 4_520_000,
        showDownload: false,
        webglAvailable: false,
      }),
    );
    expect(embeddedHtml).toContain('data-testid="model-3d-fallback"');
    expect(embeddedHtml).not.toContain('Download .glb');
  });

  it('uses shared semantic design tokens with zero hardcoded hex or rgba values in 3D & World stylesheets', () => {
    const globalsCss = readFileSync(resolve(ossDir, 'apps/web/app/globals.css'), 'utf8');
    expect(globalsCss).toContain('--panel-world: #9cc9ff;');
    expect(globalsCss).toContain('--surface-world: #102436;');
    expect(globalsCss).toContain('--surface-3d: #0c2f24;');
    expect(globalsCss).toContain('.model-glyph.\\33 d');
    expect(globalsCss).toContain('.model-glyph.world');

    const selectorsCss = readFileSync(
      resolve(ossDir, 'apps/web/app/playground-selectors.module.css'),
      'utf8',
    );
    expect(selectorsCss).toContain('.modality3d');
    expect(selectorsCss).toContain('.modalityWorld');

    for (const rel of [
      'apps/web/app/world-session-player.module.css',
      'apps/web/app/model-3d-viewer.module.css',
    ]) {
      const css = readFileSync(resolve(ossDir, rel), 'utf8');
      expect(css, `${rel} must not contain hardcoded hex colors`).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      expect(css, `${rel} must not contain hardcoded rgba() values`).not.toMatch(/\brgba\s*\(/i);
      expect(css).toContain('prefers-reduced-motion: reduce');
    }
  });

  it('disposes geometries, materials, and textures once during Three.js teardown', () => {
    const disposeGeo = vi.fn();
    const disposeMat = vi.fn();
    const disposeTex = vi.fn();
    const sharedTexture = { dispose: disposeTex };
    const sharedMaterial = {
      map: sharedTexture,
      roughnessMap: sharedTexture,
      dispose: disposeMat,
    };
    const fakeRoot = {
      traverse(cb: (obj: unknown) => void) {
        cb({ geometry: { dispose: disposeGeo }, material: sharedMaterial });
        cb({ geometry: { dispose: disposeGeo }, material: [sharedMaterial] });
      },
    };
    web.disposeThreeObjectTree(fakeRoot as never);
    expect(disposeGeo).toHaveBeenCalledTimes(2);
    expect(disposeMat).toHaveBeenCalledTimes(1);
    expect(disposeTex).toHaveBeenCalledTimes(1);
  });
});

describe('Pricing formatters & catalog estimates for model and session-second units', () => {
  it('formats model and session-second rate units across short, full, and compact helpers', () => {
    expect(formatRateUnitShort('model')).toBe('model');
    expect(formatRateUnitShort('session-second')).toBe('session sec');
    expect(formatRouteUnitPrice(300_000, 'model')).toBe('$0.30 / model');
    expect(formatRouteUnitPrice(100_800, 'session-second', true)).toBe('≈$0.10 / session sec');
    expect(formatCompactUnitPrice(300_000, 'model')).toBe('$0.30/model');
    expect(formatCompactUnitPrice(100_800, 'session-second', true)).toBe('≈$0.10/s');
  });

  it('populates homePriceModels() with 3D (model) and World (session-second) presets from catalog', () => {
    const models = homePriceModels();
    const threeD = models.filter((m) => m.operation === 'text-to-3d');
    const worlds = models.filter((m) => m.operation === 'world-session');
    expect(threeD.length).toBeGreaterThanOrEqual(4);
    expect(worlds.length).toBeGreaterThanOrEqual(2);
    expect(threeD[0]!.unit).toBe('model');
    expect(unitLabel(threeD[0]!)).toBe('3D model');
    expect(worlds[0]!.unit).toBe('session-second');
    expect(unitLabel(worlds[0]!)).toBe('session');
    expect(settingsLabel(worlds[0]!.presets[0]!)).toContain('up to ');
  });
});

describe('WorldSessionPlayer consent gates, keyboard scoping, license notice, CSP & HTTP registry', () => {
  it('computes accurate pre-start hold quotes and enforces explicit non-auto-start consent gates', () => {
    const genie = catalog.models.find((m) => m.id === 'google/genie-4')!;
    const genieRoutes = getModelRoutes(genie.id, catalog);
    const draft: GenerateInput = {
      modelId: genie.id,
      operation: 'world-session',
      input: { prompt: 'A sunlit coastal village', maxDurationSeconds: 60 },
      billing: 'managed',
    };
    const quote = web.computeWorldSessionPreStartQuote({
      model: genie,
      routes: genieRoutes,
      draft,
      maxDurationSeconds: 60,
    });
    expect(quote.minBillableSeconds).toBe(1);
    expect(quote.maxAllowedSeconds).toBe(120);
    expect(quote.effectiveDurationSeconds).toBe(60);
    expect(quote.rateLabel).toContain('/ s');
    expect(quote.rateLabel).not.toContain('session sec');
    expect(quote.presets).toContain(120);
    expect(quote.estimatedCostMicros).toBeGreaterThan(5_000_000);
    expect(quote.maxHoldMicros).toBeGreaterThanOrEqual(quote.estimatedCostMicros!);

    // Full cap presets must reach 300s on models with 300s max duration (e.g. lingbot-world-2).
    const lingbotModel = catalog.models.find((m) => m.id === 'robbyant/lingbot-world-2')!;
    const lingbotQuote = web.computeWorldSessionPreStartQuote({
      model: lingbotModel,
      routes: getModelRoutes(lingbotModel.id, catalog),
      draft: web.initialPlaygroundRequest(lingbotModel, getModelRoutes(lingbotModel.id, catalog)),
    });
    expect(lingbotQuote.presets).toContain(lingbotQuote.maxAllowedSeconds);

    // Resetting maxDurationSeconds to undefined in draft must immediately revert to model default
    // (60s) rather than staying stuck at an earlier higher duration (120s/300s).
    expect(
      web.resolveWorldSessionDurationSeconds({
        session: null,
        draft: { input: { prompt: 'Quiet stone garden', maxDurationSeconds: 300 } },
        defaultDurationSeconds: 60,
      }),
    ).toBe(300);
    expect(
      web.resolveWorldSessionDurationSeconds({
        session: null,
        draft: { input: { prompt: 'Quiet stone garden' } },
        defaultDurationSeconds: 60,
      }),
    ).toBe(60);
    const resetDraftHtml = renderToStaticMarkup(
      createElement(web.WorldSessionPlayer, {
        catalog,
        model: lingbotModel,
        routes: getModelRoutes(lingbotModel.id, catalog),
        draft: {
          modelId: lingbotModel.id,
          operation: 'world-session',
          input: { prompt: 'Quiet stone garden' },
          billing: 'managed',
        },
        authenticated: true,
        canGenerate: true,
        authorityHeaders: {},
      }),
    );
    expect(resetDraftHtml).toContain('up to <strong>60s</strong>');

    // Signed out / missing scope / missing prompt / already live must be blocked cleanly.
    expect(
      web.canStartWorldSession({
        phase: 'idle',
        authenticated: false,
        canGenerate: false,
        existingSession: null,
        promptRequired: true,
        prompt: 'coastal village',
      }).allowed,
    ).toBe(false);
    expect(
      web.canStartWorldSession({
        phase: 'idle',
        authenticated: true,
        canGenerate: true,
        existingSession: null,
        promptRequired: true,
        prompt: '   ',
      }).allowed,
    ).toBe(false);
    expect(
      web.canStartWorldSession({
        phase: 'live',
        authenticated: true,
        canGenerate: true,
        existingSession: null,
        promptRequired: true,
        prompt: 'coastal village',
      }).allowed,
    ).toBe(false);
    expect(
      web.canStartWorldSession({
        phase: 'idle',
        authenticated: true,
        canGenerate: true,
        existingSession: null,
        promptRequired: true,
        prompt: 'coastal village',
      }),
    ).toEqual({ allowed: true, reason: null });
  });

  it('scopes WASD/Arrow steering strictly to focused canvas and never hijacks text inputs', () => {
    const wKeyOnCanvas = {
      code: 'KeyW',
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      target: { tagName: 'DIV' },
    };
    expect(web.shouldCaptureCanvasKeyEvent(wKeyOnCanvas, false)).toBe(false);
    expect(web.shouldCaptureCanvasKeyEvent(wKeyOnCanvas, true)).toBe(true);
    expect(
      web.shouldCaptureCanvasKeyEvent(
        {
          code: 'KeyW',
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          target: { tagName: 'INPUT' },
        },
        true,
      ),
    ).toBe(false);
    expect(
      web.shouldCaptureCanvasKeyEvent(
        {
          code: 'ArrowUp',
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          target: { tagName: 'TEXTAREA' },
        },
        true,
      ),
    ).toBe(false);
    expect(
      web.shouldCaptureCanvasKeyEvent(
        {
          code: 'KeyA',
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          target: { tagName: 'DIV', isContentEditable: true },
        },
        true,
      ),
    ).toBe(false);
    expect(
      web.shouldCaptureCanvasKeyEvent(
        { code: 'KeyW', metaKey: true, ctrlKey: false, altKey: false, target: { tagName: 'DIV' } },
        true,
      ),
    ).toBe(false);
  });

  it('surfaces honest research-only license badge for lingbot-world-2 and never auto-starts on SSR', () => {
    const lingbot = catalog.models.find((m) => m.id === 'robbyant/lingbot-world-2')!;
    const genie = catalog.models.find((m) => m.id === 'google/genie-4')!;
    expect(web.isResearchOnlyLicense(lingbot.license)).toBe(true);
    expect(web.isResearchOnlyLicense(genie.license)).toBe(false);

    const routes = getModelRoutes(lingbot.id, catalog);
    const draft = web.initialPlaygroundRequest(lingbot, routes);
    const html = renderToStaticMarkup(
      createElement(web.WorldSessionPlayer, {
        catalog,
        model: lingbot,
        routes,
        draft,
        authenticated: true,
        canGenerate: true,
        authorityHeaders: {},
      }),
    );
    expect(html).toContain('data-testid="world-session-player"');
    expect(html).toContain('data-testid="research-only-license"');
    expect(html).toContain('Research-only license');
    expect(html).toContain('CC BY-NC-SA 4.0');
    expect(html).toContain('License terms');
    expect(html).toContain('Sessions never auto-start on page load');
    expect(html).toContain('data-phase="idle"');
    // Pricing & Start CTA live in left-column PlaygroundPricing (no duplicate range slider or CTA).
    expect(html).not.toContain('type="range"');
    expect(html).not.toContain('data-testid="start-world-session-btn"');

    // Left-column PlaygroundPricing owns the Start World Session CTA and bounded hold summary.
    const pricingHtml = renderToStaticMarkup(
      createElement(web.PlaygroundPricing, {
        catalog,
        model: lingbot,
        routes,
        draft,
        job: null,
        readiness: 'Sessions never auto-start.',
        mobileStatus: 'Ready to start session',
        busy: false,
        canGenerate: true,
        submissionLabel: 'Start World Session',
        primaryActionTestId: 'start-world-session-btn',
        holdCaption: 'Max hold · up to 60s (min 1s)',
        error: '',
        onGenerate: () => {},
      }),
    );
    expect(pricingHtml).toContain('data-testid="start-world-session-btn"');
    expect(pricingHtml).toContain('Start World Session');
    expect(pricingHtml).toContain('Max hold · up to 60s (min 1s)');
  });

  it('resolves deep-linked session models, omits local OSS maxCostMicros by default, uses fal "fal" channel, configures WMA/Genie transports, and releases failed creating holds', () => {
    expect(web.FAL_WMA_CONTROL_CHANNEL_LABEL).toBe('fal');

    // fal WMA initial configure payload builders preserve prompt, resolution, aspect_ratio, seed, preset & media URLs.
    expect(
      web.buildFalConfigurePayloadFromSession({
        modelId: 'minimax/h3-max-reference-director',
        input: {
          prompt: 'Neon rainy alley',
          resolution: '768p',
          aspectRatio: '16:9',
          seed: 42,
          firstFrame: { url: 'https://assets.example/seed.png' },
          references: [
            { type: 'image', asset: { url: 'https://assets.example/ref.png' } },
            { type: 'audio', asset: { url: 'https://assets.example/voice.mp3' } },
          ],
        },
      }),
    ).toEqual({
      type: 'configure',
      protocol_version: 1,
      prompt_version: 1,
      prompt: 'Neon rainy alley',
      resolution: '768p',
      aspect_ratio: '16:9',
      seed: 42,
      image_url: 'https://assets.example/seed.png',
      reference_image_urls: ['https://assets.example/ref.png'],
      reference_audio_urls: ['https://assets.example/voice.mp3'],
    });
    expect(
      web.buildFalConfigurePayloadFromSession({
        modelId: 'vast/eden-live-5b-game',
        input: { prompt: 'Alpine trail', worldPreset: 'snowball', seed: 9 },
      }),
    ).toEqual({
      type: 'configure',
      game: 'snowball',
      prompt: 'Alpine trail',
      seed: 9,
    });

    // Google Genie 4 browser WS URL (?auth_token), interaction.connect, world_setup & step.delta decoder.
    expect(web.buildGoogleGenieBrowserWsUrl('auth_tokens/ephem-1')).toBe(
      'wss://generativelanguage.googleapis.com/v1beta/interactions/live?auth_token=auth_tokens%2Fephem-1',
    );
    expect(web.buildGoogleInteractionConnectEvent('inter-genie-9')).toEqual({
      event_type: 'interaction.connect',
      id: 'inter-genie-9',
    });
    expect(
      web.buildGoogleWorldSetupEvent({
        worldPrompt: 'Sunlit canal bridge',
        referenceImage: { mimeType: 'image/jpeg', data: 'AQID' },
      }),
    ).toEqual({
      event_type: 'world_setup',
      world_prompt: { text: 'Sunlit canal bridge' },
      reference_image: { mime_type: 'image/jpeg', data: 'AQID' },
    });
    expect(
      web.parseGoogleWorldEvent(
        JSON.stringify({ event_type: 'step.delta', delta: { type: 'video', data: 'AQID' } }),
      ),
    ).toEqual({ kind: 'video', data: 'AQID' });
    expect(
      web.parseGoogleWorldEvent(
        JSON.stringify({ event_type: 'step.delta', delta: { type: 'audio', data: 'AAAA' } }),
      ),
    ).toEqual({ kind: 'audio', data: 'AAAA' });
    expect(
      web.parseGoogleWorldEvent(JSON.stringify({ event_type: 'interaction.completed' })),
    ).toEqual({ kind: 'completed' });
    expect(
      web.parseGoogleWorldEvent(JSON.stringify({ event_type: 'interaction.cancelled' })),
    ).toEqual({ kind: 'completed' });
    expect(
      web.parseGoogleWorldEvent(JSON.stringify({ event_type: 'interaction.canceled' })),
    ).toEqual({ kind: 'completed' });
    expect(
      web.parseGoogleWorldEvents(
        JSON.stringify({
          events: [
            {
              event_type: 'step.delta',
              delta: { type: 'video', data: 'AQID', mime_type: 'image/jpeg' },
            },
            {
              event_type: 'step.delta',
              delta: { type: 'audio', data: 'AAAA', sample_rate: 48000, channels: 2 },
            },
          ],
        }),
      ),
    ).toEqual([
      { kind: 'video', data: 'AQID', mimeType: 'image/jpeg' },
      { kind: 'audio', data: 'AAAA', sampleRate: 48000, channels: 2 },
    ]);
    expect(
      web.parseGoogleWorldEvent(
        JSON.stringify({ event_type: 'error', error: { message: 'Stream terminated' } }),
      ),
    ).toEqual({ kind: 'error', message: 'Stream terminated' });
    expect(
      web.parseGoogleWorldEvent(
        JSON.stringify({
          event_type: 'error',
          error: { code: 'steering_budget_exceeded', message: 'Budget exhausted' },
        }),
      ),
    ).toEqual({
      kind: 'error',
      code: 'steering_budget_exceeded',
      message: 'Budget exhausted',
    });

    const pcmBytes = new Uint8Array([0x00, 0x40, 0x00, 0xc0]); // +16384 (0.5), -16384 (-0.5)
    const decoded = web.pcm16StereoToFloat32Channels(pcmBytes);
    expect(decoded.frameCount).toBe(1);
    expect(decoded.left[0]).toBeCloseTo(0.5, 4);
    expect(decoded.right[0]).toBeCloseTo(-0.5, 4);

    // Source-level hygiene check: Google WS open handler never prematurely marks streamReady(true)
    // before playable video media is decoded onto the canvas.
    const playerSource = readFileSync(
      join(ossDir, 'apps/web/app/world-session-player.tsx'),
      'utf8',
    );
    const wsOpenBlock = playerSource.slice(
      playerSource.indexOf("ws.addEventListener('open'"),
      playerSource.indexOf("ws.addEventListener('message'"),
    );
    expect(wsOpenBlock).not.toContain('setStreamReady(true)');
    expect(wsOpenBlock).toContain('connectEvent');
    expect(wsOpenBlock.indexOf('connectEvent')).toBeLessThan(wsOpenBlock.indexOf('setupEvent'));
    expect(playerSource).not.toContain('InteractionService/Connect');
    expect(playerSource).not.toContain("searchParams.set('access_token'");
    expect(playerSource).toContain('renderGoogleVideoFrame');
    expect(playerSource).toContain('scheduleGoogleAudioPcm');
    expect(playerSource).toContain('transmitConfigureIfReady');
    expect(playerSource).toContain('worldSessionLookupPath');
    expect(playerSource).toContain('writePendingWorldCreate');
    expect(playerSource).toContain('server-metered');
    expect(playerSource).toContain('opengen-relay-v1');
    expect(playerSource).toContain('GENIE_MAX_STEERING_MESSAGE_BYTES');

    // A second connection try needs at least 10 s of the session besides its 1 s pause.
    const thirtySeconds = {
      activatedAt: '2026-12-27T01:00:00.000Z',
      deadlineAt: '2026-12-27T01:00:30.000Z',
    };
    expect(web.canRetryWorldConnection(thirtySeconds, 10_000)).toBe(true);
    expect(web.canRetryWorldConnection(thirtySeconds, 19_000)).toBe(true);
    expect(web.canRetryWorldConnection(thirtySeconds, 19_001)).toBe(false);
    expect(web.canRetryWorldConnection({ activatedAt: null, deadlineAt: null }, 0)).toBe(false);

    // Pending world-session creation recovery: retains idempotency key across ambiguous/lost
    // responses and clears only on definitive client rejections.
    const memory = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => memory.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memory.set(k, v);
      },
      removeItem: (k: string) => {
        memory.delete(k);
      },
    };
    const fp1 = web.worldSessionCreateFingerprint({
      modelId: 'google/genie-4',
      input: { prompt: 'Cliff path', maxDurationSeconds: 60 },
    });
    const fp2 = web.worldSessionCreateFingerprint({
      input: { maxDurationSeconds: 60, prompt: 'Cliff path' },
      modelId: 'google/genie-4',
    });
    expect(fp1).toBe(fp2);
    web.writePendingWorldCreate(fakeStorage, {
      idempotencyKey: 'ws-persist-key-1',
      payloadFingerprint: fp1,
      modelId: 'google/genie-4',
      createdAtMs: 1_000,
    });
    expect(web.readPendingWorldCreate(fakeStorage, 2_000)).toEqual({
      idempotencyKey: 'ws-persist-key-1',
      payloadFingerprint: fp1,
      modelId: 'google/genie-4',
      createdAtMs: 1_000,
    });
    expect(web.isDefinitiveCreateRejectionStatus(402)).toBe(true);
    expect(web.isDefinitiveCreateRejectionStatus(422)).toBe(true);
    expect(web.isDefinitiveCreateRejectionStatus(409)).toBe(false);
    expect(web.isDefinitiveCreateRejectionStatus(500)).toBe(false);
    expect(web.isDefinitiveCreateRejectionStatus(502)).toBe(false);
    expect(web.isDefinitiveCreateRejectionStatus(408)).toBe(false);
    web.clearPendingWorldCreate(fakeStorage);
    expect(web.readPendingWorldCreate(fakeStorage, 2_000)).toBeNull();

    const pendingRecord = {
      idempotencyKey: 'ws-persist-key-1',
      payloadFingerprint: fp1,
      modelId: 'google/genie-4',
      createdAtMs: 1_000,
    };
    const otherFp = web.worldSessionCreateFingerprint({
      modelId: 'google/genie-4',
      input: { prompt: 'Different scene', maxDurationSeconds: 90 },
    });
    const baseSession = {
      id: '11111111-1111-4111-8111-111111111111',
      workspaceId: 'ws-test',
      modelId: 'google/genie-4',
      routeId: 'google-undisclosed/google-genie-4',
      deploymentId: 'google-undisclosed',
      protocol: 'google-interactions-ws',
      maxDurationSeconds: 60,
      minBillableSeconds: 10,
      creatingExpiresAt: '2026-12-25T12:05:00.000Z',
      reservedMicros: 5_000_000,
      createdAt: '2026-12-25T12:00:00.000Z',
      updatedAt: '2026-12-25T12:00:00.000Z',
    };
    // Lookup recovery decisions cover creating/active/closing/terminal/404/401/ambiguous cases.
    expect(
      web.reconcilePendingWorldCreateLookup(pendingRecord, fp1, {
        kind: 'found',
        session: { ...baseSession, status: 'creating' },
      }),
    ).toMatchObject({ action: 'resume_creating', clearPending: true });
    expect(
      web.reconcilePendingWorldCreateLookup(pendingRecord, otherFp, {
        kind: 'found',
        session: { ...baseSession, status: 'creating' },
      }),
    ).toMatchObject({ action: 'surface_existing', clearPending: true });
    expect(
      web.reconcilePendingWorldCreateLookup(pendingRecord, fp1, {
        kind: 'found',
        session: { ...baseSession, status: 'closing' },
      }),
    ).toMatchObject({ action: 'surface_existing', clearPending: true });
    expect(
      web.reconcilePendingWorldCreateLookup(pendingRecord, fp1, {
        kind: 'found',
        session: { ...baseSession, status: 'settled' },
      }),
    ).toEqual({ action: 'mint_new', clearPending: true });
    expect(
      web.reconcilePendingWorldCreateLookup(pendingRecord, fp1, {
        kind: 'found',
        session: { ...baseSession, status: 'failed' },
      }),
    ).toEqual({ action: 'mint_new', clearPending: true });
    expect(
      web.reconcilePendingWorldCreateLookup(pendingRecord, fp1, { kind: 'not_found' }),
    ).toEqual({
      action: 'reuse_key',
      clearPending: false,
      idempotencyKey: 'ws-persist-key-1',
    });
    expect(
      web.reconcilePendingWorldCreateLookup(pendingRecord, otherFp, { kind: 'not_found' }),
    ).toEqual({ action: 'mint_new', clearPending: true });
    expect(
      web.reconcilePendingWorldCreateLookup(pendingRecord, fp1, { kind: 'auth_required' }),
    ).toEqual({ action: 'auth_error', clearPending: false });
    expect(
      web.reconcilePendingWorldCreateLookup(pendingRecord, fp1, { kind: 'ambiguous' }),
    ).toEqual({
      action: 'reuse_key',
      clearPending: false,
      idempotencyKey: 'ws-persist-key-1',
    });
    expect(
      web.reconcilePendingWorldCreateLookup(pendingRecord, otherFp, { kind: 'ambiguous' }),
    ).toEqual({ action: 'block_until_verified', clearPending: false });

    const genie = catalog.models.find((m) => m.id === 'google/genie-4')!;
    const genieRoutes = getModelRoutes(genie.id, catalog);
    const lingbot = catalog.models.find((m) => m.id === 'robbyant/lingbot-world-2')!;
    const lingbotRoutes = getModelRoutes(lingbot.id, catalog);
    const lingbotRoute = lingbotRoutes.find(
      (r) => r.status !== 'retired' && r.operations.includes('world-session'),
    )!;

    // Never clamp POST /v1/world-sessions with a local OSS maxHoldMicros (omits EE platform fee).
    const defaultPayload = web.buildWorldSessionCreatePayload({
      modelId: genie.id,
      draft: {
        modelId: genie.id,
        operation: 'world-session',
        input: { prompt: 'Sunlit coastal harbor', maxDurationSeconds: 60 },
        billing: 'managed',
      },
      effectiveDurationSeconds: 60,
    });
    expect(defaultPayload.maxCostMicros).toBeUndefined();
    expect('maxCostMicros' in defaultPayload).toBe(false);

    // Explicit draft.maxCostMicros must still be forwarded intact.
    const cappedPayload = web.buildWorldSessionCreatePayload({
      modelId: genie.id,
      draft: {
        modelId: genie.id,
        operation: 'world-session',
        input: { prompt: 'Sunlit coastal harbor', maxDurationSeconds: 60 },
        billing: 'managed',
        maxCostMicros: 12_000_000,
      },
      effectiveDurationSeconds: 60,
    });
    expect(cappedPayload.maxCostMicros).toBe(12_000_000);

    // Deep-linked ?worldSession=<uuid> for lingbot loaded while fallback model prop is genie-4:
    const loadedLingbotSession: WorldSessionView = {
      id: '11111111-2222-4333-8444-555555555555',
      workspaceId: 'ws-test',
      modelId: lingbot.id,
      operation: 'world-session',
      routeId: lingbotRoute.id,
      deploymentId: lingbotRoute.deploymentId,
      status: 'creating',
      protocol: 'fal-wma-webrtc-proxy',
      maxDurationSeconds: 45,
      minBillableSeconds: 1,
      heartbeatTimeoutSeconds: 30,
      creatingExpiresAt: '2026-12-16T20:00:00Z',
      activatedAt: null,
      deadlineAt: null,
      lastHeartbeatAt: null,
      endedAt: null,
      closedAt: null,
      settledAt: null,
      endReason: null,
      reservedMicros: 2_500_000,
      settledMicros: null,
      input: { prompt: 'A misty canyon river', maxDurationSeconds: 45 },
      error: null,
      createdAt: '2026-12-16T19:55:00Z',
      updatedAt: '2026-12-16T19:55:00Z',
    };

    const resolved = web.resolveEffectiveWorldModel(
      catalog,
      genie,
      genieRoutes,
      loadedLingbotSession,
    );
    expect(resolved.model.id).toBe('robbyant/lingbot-world-2');
    expect(resolved.routes.some((r) => r.id === lingbotRoute.id)).toBe(true);

    const deepLinkHtml = renderToStaticMarkup(
      createElement(web.WorldSessionPlayer, {
        catalog,
        model: genie,
        routes: genieRoutes,
        draft: web.initialPlaygroundRequest(genie, genieRoutes),
        authenticated: true,
        canGenerate: true,
        authorityHeaders: {},
        initialWorldSessionId: loadedLingbotSession.id,
        initialSession: loadedLingbotSession,
      }),
    );
    expect(deepLinkHtml).toContain(lingbot.name);
    expect(deepLinkHtml).not.toContain(`<h2>${genie.name}</h2>`);
    expect(deepLinkHtml).toContain('data-testid="research-only-license"');
    expect(deepLinkHtml).toContain('CC BY-NC-SA 4.0');
    expect(deepLinkHtml).toContain('Connect &amp; Start World Session');
    expect(deepLinkHtml).toContain('data-testid="release-world-session-hold-btn"');
    expect(deepLinkHtml).toContain('Release hold &amp; cancel');
    expect(deepLinkHtml).toContain('$2.50');

    // Settled world sessions reuse the Playground receipt card layout with private-content markers.
    const settledHtml = renderToStaticMarkup(
      createElement(web.WorldSessionPlayer, {
        catalog,
        model: lingbot,
        routes: lingbotRoutes,
        draft: web.initialPlaygroundRequest(lingbot, lingbotRoutes),
        authenticated: true,
        canGenerate: true,
        authorityHeaders: {},
        initialSession: {
          ...loadedLingbotSession,
          status: 'settled',
          endReason: 'user_stop',
          settledMicros: 1_200_000,
        },
      }),
    );
    expect(settledHtml).toContain('data-testid="world-session-summary"');
    expect(settledHtml).toContain('og-private-content ph-no-capture');
    expect(settledHtml).toContain('Final settled');
    expect(settledHtml).toContain('$1.20');
    expect(settledHtml).toContain('Hold released');
    expect(settledHtml).toContain('$1.30');
    expect(settledHtml).toContain('Prepare new session');

    // Deep-linked non-default world session (lingbot on fal) must realign draft modelId, routeId,
    // and routing.deploymentIds so PlaygroundPricing stays priced instead of filtering out fal.
    const staleGenieDraft: GenerateInput = {
      ...web.initialPlaygroundRequest(genie, genieRoutes),
      routing: {
        deploymentIds: ['google-undisclosed'],
        endpointRegions: ['us'],
      },
    };
    const alignedPricingDraft = web.buildWorldPricingDraft({
      draft: staleGenieDraft,
      effectiveModel: resolved.model,
      effectiveRoutes: resolved.routes,
      session: {
        ...loadedLingbotSession,
        status: 'settled',
        endReason: 'user_stop',
        settledMicros: 1_200_000,
      },
    });
    expect(alignedPricingDraft.modelId).toBe(lingbot.id);
    expect(alignedPricingDraft.routeId).toBe(lingbotRoute.id);
    expect(alignedPricingDraft.input.maxDurationSeconds).toBe(45);
    expect(alignedPricingDraft.routing?.deploymentIds).toEqual([lingbotRoute.deploymentId]);
    expect(alignedPricingDraft.routing?.endpointRegions).toBeUndefined();

    const alignedPricingHtml = renderToStaticMarkup(
      createElement(web.PlaygroundPricing, {
        catalog,
        model: resolved.model,
        routes: [...resolved.routes],
        draft: alignedPricingDraft,
        job: null,
        readiness: 'Session settled.',
        mobileStatus: 'Session settled',
        busy: false,
        canGenerate: false,
        submissionLabel: 'Start World Session',
        primaryActionTestId: 'start-world-session-btn',
        holdCaption: 'Max hold · up to 45s (min 1s)',
        error: '',
        onGenerate: () => {},
      }),
    );
    expect(alignedPricingHtml).not.toContain('Unpriced mode');
    expect(alignedPricingHtml).not.toContain('Price unavailable for these settings');
    expect(alignedPricingHtml).toContain('View route');
    expect(alignedPricingHtml).toContain('Max hold · up to 45s (min 1s)');

    // Unload teardown must also release holds when /signal fails while status === 'creating'.
    expect(web.shouldEndWorldSessionOnUnload('error', { status: 'creating' })).toBe(true);
    expect(web.shouldEndWorldSessionOnUnload('error', { status: 'active' })).toBe(true);
    expect(web.shouldEndWorldSessionOnUnload('signaling', { status: 'creating' })).toBe(true);
    expect(web.shouldEndWorldSessionOnUnload('live', { status: 'active' })).toBe(true);
    expect(web.shouldEndWorldSessionOnUnload('idle', { status: 'creating' })).toBe(false);
    expect(web.shouldEndWorldSessionOnUnload('error', { status: 'failed' })).toBe(false);
    expect(web.shouldEndWorldSessionOnUnload('settled', { status: 'settled' })).toBe(false);
    expect(web.shouldEndWorldSessionOnUnload('live', null)).toBe(false);
  });

  it('registers all 7 /v1/world-sessions* paths cleanly, keeps them private, and scopes Genie 4 WSS CSP to /playground', async () => {
    const sampleId = '11111111-2222-4333-8444-555555555555';
    const paths = worldSessionPaths(sampleId);
    expect(registeredBackendPath('/v1/world-sessions', 'POST')).toBe(true);
    expect(registeredBackendPath('/v1/world-sessions', 'GET')).toBe(true);
    expect(registeredBackendPath('/v1/world-sessions/lookup?idempotencyKey=abc', 'GET')).toBe(true);
    expect(registeredBackendPath(paths.get, 'GET')).toBe(true);
    expect(registeredBackendPath(paths.signal, 'POST')).toBe(true);
    expect(registeredBackendPath(paths.heartbeat, 'POST')).toBe(true);
    expect(registeredBackendPath(paths.end, 'POST')).toBe(true);
    expect(isWorldSessionPath(paths.signal)).toBe(true);
    expect(isPublicCdnCacheablePath('/v1/world-sessions')).toBe(false);
    expect(publicCorsAllowMethods('/v1/world-sessions')).toBeNull();

    const nextConfig = (await import('../apps/web/next.config')).default;
    const rules = (await nextConfig.headers?.()) ?? [];
    const defaultCsp = rules
      .find(
        (r) =>
          r.source !== '/playground' && r.headers.some((h) => h.key === 'Content-Security-Policy'),
      )
      ?.headers.find((h) => h.key === 'Content-Security-Policy')?.value;
    const playgroundCsp = rules
      .find((r) => r.source === '/playground')
      ?.headers.find((h) => h.key === 'Content-Security-Policy')?.value;
    const playgroundSelectionCsp = rules
      .find((r) => r.source === '/playground/selection/:selection*')
      ?.headers.find((h) => h.key === 'Content-Security-Policy')?.value;
    const deviceCsp = rules
      .find((r) => r.source === '/oauth/device')
      ?.headers.find((h) => h.key === 'Content-Security-Policy')?.value;
    const connectSrcTokens = (csp: string | undefined) =>
      csp
        ?.split(';')
        .map((part) => part.trim())
        .find((part) => part.startsWith('connect-src '))
        ?.split(/\s+/)
        .slice(1) ?? [];

    expect(defaultCsp).toBeDefined();
    expect(defaultCsp).not.toContain('wss://generativelanguage.googleapis.com');
    expect(playgroundCsp).toContain('wss://generativelanguage.googleapis.com');
    expect(playgroundSelectionCsp).toContain('wss://generativelanguage.googleapis.com');
    // Three.js GLTFLoader decodes embedded .glb textures via ImageBitmapLoader -> fetch('blob:...').
    expect(connectSrcTokens(defaultCsp)).toContain('blob:');
    expect(connectSrcTokens(playgroundCsp)).toContain('blob:');
    expect(connectSrcTokens(playgroundSelectionCsp)).toContain('blob:');
    expect(deviceCsp).toBeDefined();
    expect(deviceCsp).not.toContain('blob:');
    // Never widen CSP to wildcard wss: or wasm-unsafe-eval.
    expect(connectSrcTokens(playgroundCsp)).not.toContain('wss:');
    expect(playgroundCsp).not.toMatch(/connect-src[^;]*\bwss:\s/);
    expect(playgroundCsp).not.toContain('wasm-unsafe-eval');

    const worldReq: GenerateInput = {
      modelId: 'google/genie-4',
      operation: 'world-session',
      input: { prompt: 'Alpine valley', maxDurationSeconds: 60 },
    };
    expect(web.buildCurlSnippet('https://opengen.dev', worldReq)).toContain('/v1/world-sessions');
    expect(web.buildMcpSnippet('https://opengen.dev', worldReq)).toContain('world_session_create');
    const worldBrief = web.buildAgentBrief('https://opengen.dev', worldReq);
    expect(worldBrief).toContain('world_session_create');
    expect(worldBrief).toContain('playgroundUrl');
    expect(worldBrief).toContain('world_session_end');
    expect(worldBrief).not.toContain('poll it');
  });
});

describe('Catalog modality filtering, 3D Playground controls & reuse chaining', () => {
  it('filters 3D and World modalities accurately in ModelsCatalogView', () => {
    expect(web.modalityLabel('3d')).toBe('3D');
    expect(web.modalityLabel('world')).toBe('World');
    expect(web.parseCatalogModalityParam('3d')).toBe('3d');
    expect(web.parseCatalogModalityParam('world')).toBe('world');
    expect(web.parseCatalogModalityParam('unknown')).toBe('all');

    const precomputed = buildPrecomputedModelsCatalog(catalog, listCollections(catalog));
    const html3d = renderToStaticMarkup(
      createElement(web.ModelsCatalogView, {
        entries: precomputed.entries,
        collections: precomputed.collections,
        regions: precomputed.regions,
        initialModality: '3d',
      }),
    );
    expect(html3d).toContain('>3D<');
    expect(html3d).toContain('>World<');
    expect(html3d).toContain(
      `${listedModels().filter(({ modality }) => modality === '3d').length} exact variants`,
    );
    expect(html3d).toContain('tripo/tripo-h3.5');
    expect(html3d).not.toContain('google/genie-4');

    const htmlWorld = renderToStaticMarkup(
      createElement(web.ModelsCatalogView, {
        entries: precomputed.entries,
        collections: precomputed.collections,
        regions: precomputed.regions,
        initialModality: 'world',
      }),
    );
    expect(htmlWorld).toContain('7 exact variants');
    expect(htmlWorld).toContain('google/genie-4');
    expect(htmlWorld).not.toContain('tripo/tripo-h3.5');
  });

  it('exposes 3D fields, sourceMesh uploads, multi-view references, reuse chains, and 99/99 starter examples', () => {
    const tripoFields = web.getPlaygroundFields('tripo/tripo-h3.5', 'text-to-3d');
    expect(tripoFields.map((f) => f.name)).toEqual(
      expect.arrayContaining([
        'prompt',
        'geometryQuality',
        'faceCount',
        'texture',
        'pbr',
        'textureResolution',
      ]),
    );

    const meshyFields = web.getPlaygroundFields('meshy/meshy-7.5', 'text-to-3d');
    expect(meshyFields.map((f) => f.name)).toEqual(
      expect.arrayContaining([
        'geometryQuality',
        'topology',
        'faceCount',
        'texture',
        'pbr',
        'pose',
      ]),
    );

    const rodinMultiView = web.getPlaygroundFields('hyper3d/rodin-2.5', 'image-to-3d');
    expect(rodinMultiView.map((f) => f.name)).toContain('references');

    const retextureFields = web.getPlaygroundFields('meshy/meshy-7-retexture', '3d-retexture');
    expect(retextureFields.map((f) => f.name)).toContain('sourceMesh');

    const retextureHtml = renderToStaticMarkup(
      createElement(web.CanonicalControls, {
        modelId: 'meshy/meshy-7-retexture',
        operation: '3d-retexture',
        routes: getModelRoutes('meshy/meshy-7-retexture', catalog),
        value: { outputFormat: 'glb' },
        authenticated: true,
        onChange: () => {},
      }),
    );
    expect(retextureHtml).toContain('Source 3D mesh (.glb)');
    expect(retextureHtml).toContain('model/gltf-binary,.glb');

    // World sessions render Max session duration (s) directly in the left CanonicalControls form
    // with duration quick-pills matching Video duration controls (including full model cap).
    const worldFields = web.getPlaygroundFields('google/genie-4', 'world-session');
    expect(worldFields.map((f) => f.name)).toContain('maxDurationSeconds');
    const worldControlsHtml = renderToStaticMarkup(
      createElement(web.CanonicalControls, {
        modelId: 'google/genie-4',
        operation: 'world-session',
        routes: getModelRoutes('google/genie-4', catalog),
        value: { prompt: 'A sunlit coastal village', maxDurationSeconds: 60 },
        authenticated: true,
        onChange: () => {},
      }),
    );
    expect(worldControlsHtml).toContain('Max session duration (s)');
    expect(worldControlsHtml).toContain('type="range"');
    expect(worldControlsHtml).toContain('>120s<');
    expect(worldControlsHtml).not.toContain('not exposed as a canonical control');

    const lingbotControlsHtml = renderToStaticMarkup(
      createElement(web.CanonicalControls, {
        modelId: 'robbyant/lingbot-world-2',
        operation: 'world-session',
        routes: getModelRoutes('robbyant/lingbot-world-2', catalog),
        value: { prompt: 'Quiet stone garden', maxDurationSeconds: 60 },
        authenticated: true,
        onChange: () => {},
      }),
    );
    expect(lingbotControlsHtml).toContain('>300s<');

    // WorkspaceAssetPicker shows a friendly 3D label when filtered to model/gltf-binary.
    const meshPickerHtml = renderToStaticMarkup(
      createElement(web.WorkspaceAssetPicker, {
        open: true,
        mediaPrefix: 'model/gltf-binary',
        initialItems: [],
        onSelect: () => {},
        onClose: () => {},
      }),
    );
    expect(meshPickerHtml).toContain('3D models (.glb)');
    expect(meshPickerHtml).not.toContain('modelgltf-binary');

    // Promptless 3D examples never show the background-remove cutout fallback string.
    const seed3dExample = web.getPlaygroundExample('bytedance/seed3d-3.0', 'image-to-3d')!;
    const seed3dFallback = web.resolvePromptlessExampleFallback(seed3dExample);
    expect(seed3dFallback).not.toContain('alpha cutout');
    expect(seed3dFallback).toContain('Seed3D 3.0');

    // PlaygroundResult & PlaygroundHistory render dedicated 3D media-kind framing and thumbnails.
    const glbJob: Job = {
      id: '33333333-3333-4333-8333-333333333333',
      workspaceId: 'ws-test',
      status: 'succeeded',
      deliveryStatus: 'available',
      input: {
        modelId: 'tripo/tripo-h3.5',
        operation: 'text-to-3d',
        input: { prompt: 'Ceramic stoneware mug', outputFormat: 'glb' },
        billing: 'managed',
      },
      routeId: getModelRoutes('tripo/tripo-h3.5', catalog)[0]!.id,
      deploymentId: getModelRoutes('tripo/tripo-h3.5', catalog)[0]!.deploymentId,
      upstreamId: 'req-3d',
      outputs: [
        {
          outputIndex: 0,
          url: VALID_CAPABILITY_GLB_URL,
          mediaType: 'model/gltf-binary',
          fidelity: 'unverified',
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        },
        {
          outputIndex: 1,
          url: VALID_CAPABILITY_GLB_URL,
          mediaType: 'model/gltf-binary',
          fidelity: 'unverified',
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        },
      ],
      error: null,
      createdAt: '2026-12-20T08:00:00.000Z',
      updatedAt: '2026-12-20T08:00:12.000Z',
      reservedMicros: 300_000,
      settledMicros: 300_000,
      attemptCount: 1,
    };
    const glbResultHtml = renderToStaticMarkup(
      createElement(web.PlaygroundResult, { job: glbJob, draft: glbJob.input, catalog }),
    );
    expect(glbResultHtml).toContain('data-media-kind="3d"');
    expect(glbResultHtml).toContain('aria-label="3D model output 1"');
    expect(glbResultHtml).not.toContain('<span>#1</span>');

    const glbHistoryHtml = renderToStaticMarkup(
      createElement(web.PlaygroundHistory, {
        catalog,
        initialItems: [glbJob],
      }),
    );
    expect(glbHistoryHtml).toContain('aria-label="3D model (.glb)"');
    expect(glbHistoryHtml).not.toContain('Tap to open');

    // isPlaygroundDraft accepts every canonical generation operation (including all 3D & World ops).
    for (const op of generationOperations) {
      expect(
        web.isPlaygroundDraft({ modelId: 'tripo/tripo-h3.5', operation: op, input: {} }),
        `isPlaygroundDraft must accept ${op}`,
      ).toBe(true);
    }

    const imageChains = web.quickChainActionsForOutput('image/png', 'openai/gpt-image-2', catalog);
    expect(imageChains.map((a) => a.operation)).toContain('image-to-3d');

    const glbChains = web.quickChainActionsForOutput(
      'model/gltf-binary',
      'tripo/tripo-h3.5',
      catalog,
    );
    expect(glbChains.map((a) => a.operation)).toEqual(
      expect.arrayContaining(['3d-retexture', '3d-rig']),
    );
    expect(
      web.reuseDestinations(
        'meshy/meshy-7-retexture',
        getModelRoutes('meshy/meshy-7-retexture', catalog),
        'model/gltf-binary',
      ),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ operation: '3d-retexture', field: 'sourceMesh', type: 'mesh' }),
      ]),
    );

    // Every catalog model (including all 16 3D + 7 World models) resolves a starter example.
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
      expect(
        web.getPlaygroundExample(model.id, op),
        `Missing starter example for ${model.id}`,
      ).toBeDefined();
    }
  });

  it('supports publicPreview + poster fallback on Model3dViewer and idle verified-session preview on WorldSessionPlayer without auto-starting', () => {
    expect(web.isAllowedGlbSourceUrl('/curated-examples/mesh.glb')).toBe(true);
    expect(web.isAllowedGlbSourceUrl('/playground-examples/mesh.glb')).toBe(true);

    // Public curated 3D fallback renders the .webp poster and omits private capture-suppression markers.
    const publicFallbackHtml = renderToStaticMarkup(
      createElement(web.Model3dViewer, {
        src: '/playground-examples/tripo-h3-5-mug.glb',
        poster: '/playground-examples/tripo-h3-5-mug.webp',
        title: 'Matte stoneware mug',
        publicPreview: true,
        webglAvailable: false,
      }),
    );
    expect(publicFallbackHtml).toContain('src="/playground-examples/tripo-h3-5-mug.webp"');
    expect(publicFallbackHtml).not.toContain('og-private-content');
    expect(publicFallbackHtml).not.toContain('ph-no-capture');
    expect(publicFallbackHtml).not.toContain('data-og-private="true"');

    // Private workspace 3D fallback retains strict privacy markers.
    const privateFallbackHtml = renderToStaticMarkup(
      createElement(web.Model3dViewer, {
        src: '/media/tok-abc/download',
        title: 'Private mesh',
        webglAvailable: false,
      }),
    );
    expect(privateFallbackHtml).toContain('og-private-content');
    expect(privateFallbackHtml).toContain('ph-no-capture');
    expect(privateFallbackHtml).toContain('data-og-private="true"');

    // Interactive 3D canvas distinguishes taps from orbit drags and updates turntable state/hint on click.
    expect(web.CANVAS_TAP_MAX_TRAVEL_PX).toBe(6);
    expect(web.isCanvasTapGesture(0, 0, 0)).toBe(true);
    expect(web.isCanvasTapGesture(3, 4, 0)).toBe(true);
    expect(web.isCanvasTapGesture(6, 0, 0)).toBe(true);
    expect(web.isCanvasTapGesture(7, 0, 0)).toBe(false);
    expect(web.isCanvasTapGesture(5, 5, 0)).toBe(false);
    expect(web.isCanvasTapGesture(0, 0, 2)).toBe(false);
    expect(web.isCanvasTapGesture(Number.NaN, 0, 0)).toBe(false);
    expect(web.model3dHintText(false)).toContain('Click to spin');
    expect(web.model3dHintText(true)).toContain('Spinning · Click to pause');
    const model3dViewerSrc = readFileSync(
      resolve(ossDir, 'apps/web/app/model-3d-viewer.tsx'),
      'utf8',
    );
    expect(model3dViewerSrc).toContain('data-rotating={autoRotate ?');
    expect(model3dViewerSrc).toContain('data-orbit-interactions={orbitInteractionCount}');
    expect(model3dViewerSrc).toContain('onClick={handleCanvasClick}');
    expect(model3dViewerSrc).toContain('onPointerMove={handleCanvasPointerMove}');

    // WorldSessionPlayer idle pre-start renders verified session preview above disclosure without auto-starting.
    const genieModel = catalog.models.find((m) => m.id === 'google/genie-4')!;
    const genieRoutes = getModelRoutes('google/genie-4', catalog);
    const idleWorldHtml = renderToStaticMarkup(
      createElement(web.WorldSessionPlayer, {
        catalog,
        model: genieModel,
        routes: genieRoutes,
        draft: {
          modelId: 'google/genie-4',
          operation: 'world-session',
          input: { prompt: 'Coastal village', resolution: '720p', maxDurationSeconds: 30 },
        },
        authenticated: true,
        canGenerate: true,
        authorityHeaders: {},
        embedded: true,
        example: {
          id: 'google/genie-4:world-session',
          modelId: 'google/genie-4',
          operation: 'world-session',
          title: 'Sunlit coastal village interactive world',
          kind: 'video',
          src: '/playground-examples/google-genie-4-village.mp4',
          thumbnail: '/playground-examples/google-genie-4-village.webp',
          publishedAt: '2026-12-25',
          settings: '720p · 24 fps · 60s default cap (120s max) · Audio on',
        },
        onExpandExample: () => {},
      }),
    );
    expect(idleWorldHtml).toContain('data-testid="world-session-example-preview"');
    expect(idleWorldHtml).toContain(
      'Verified session preview · 720p · 24 fps · 60s default cap (120s max) · Audio on',
    );
    expect(idleWorldHtml).toContain('aria-label="Expand verified session preview"');
    expect(idleWorldHtml).toContain('data-testid="world-session-disclosure"');
    expect(idleWorldHtml).toContain('Idle · No hold yet');

    // PrivatePlayground forwards suspendPreview to WorldSessionPlayer so opening the expanded
    // preview dialog suspends the inline PlaygroundVideo and avoids overlapping audio.
    const playgroundSrc = readFileSync(
      resolve(ossDir, 'apps/web/app/private-playground.tsx'),
      'utf8',
    );
    expect(playgroundSrc).toMatch(/<WorldSessionPlayer[\s\S]*suspendPreview=\{suspendPreview\}/);
    const worldPlayerSrc = readFileSync(
      resolve(ossDir, 'apps/web/app/world-session-player.tsx'),
      'utf8',
    );
    expect(worldPlayerSrc).toMatch(/<PlaygroundVideo[\s\S]*suspended=\{suspendPreview\}/);

    // Idle verified preview stage must span full card width cleanly (no max-height: 360px clamp
    // shrinking a 16:9 grid item to 640px wide with empty dark space on the right).
    const worldPlayerCss = readFileSync(
      resolve(ossDir, 'apps/web/app/world-session-player.module.css'),
      'utf8',
    );
    const previewStageBlock = worldPlayerCss.match(/\.previewStage\s*\{([^}]*)\}/)?.[1] ?? '';
    const previewVideoBlock =
      worldPlayerCss.match(/\.previewStage\s+video\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(previewStageBlock).toContain('width: 100%;');
    expect(previewStageBlock).toContain('aspect-ratio: 16 / 9;');
    expect(previewStageBlock).not.toContain('max-height: 360px');
    expect(previewVideoBlock).toContain('width: 100%;');
    expect(previewVideoBlock).toContain('object-fit: cover;');

    // Deep-link loading-session and failed error states must NOT render the idle example preview.
    const loadingWorldHtml = renderToStaticMarkup(
      createElement(web.WorldSessionPlayer, {
        catalog,
        model: genieModel,
        routes: genieRoutes,
        draft: {
          modelId: 'google/genie-4',
          operation: 'world-session',
          input: { prompt: 'Coastal village', resolution: '720p', maxDurationSeconds: 30 },
        },
        authenticated: true,
        canGenerate: true,
        authorityHeaders: {},
        initialWorldSessionId: 'ws-deep-link-1',
        embedded: true,
        example: {
          id: 'google/genie-4:world-session',
          modelId: 'google/genie-4',
          operation: 'world-session',
          title: 'Sunlit coastal village interactive world',
          kind: 'video',
          src: '/playground-examples/google-genie-4-village.mp4',
          thumbnail: '/playground-examples/google-genie-4-village.webp',
          publishedAt: '2026-12-25',
          settings: '720p · 24 fps · 60s default cap (120s max) · Audio on',
        },
      }),
    );
    expect(loadingWorldHtml).not.toContain('data-testid="world-session-example-preview"');

    // Google Genie 4 frame MIME sniffer overrides mislabeled video/jpeg2000 on real JPEG payloads
    // and maps genuine JP2/J2K codestreams to image/jp2 with isJpeg2000=true.
    expect(
      web.resolveGoogleFrameMimeType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), 'video/jpeg2000'),
    ).toEqual({ mimeType: 'image/jpeg', isJpeg2000: false });
    expect(
      web.resolveGoogleFrameMimeType(
        new Uint8Array([0x00, 0x00, 0x00, 0x0c, 0x6a, 0x50, 0x20, 0x20, 0x0d, 0x0a, 0x87, 0x0a]),
        'video/jpeg2000',
      ),
    ).toEqual({ mimeType: 'image/jp2', isJpeg2000: true });
    expect(
      web.resolveGoogleFrameMimeType(new Uint8Array([0xff, 0x4f, 0xff, 0x51]), 'video/jpeg2000'),
    ).toEqual({ mimeType: 'image/jp2', isJpeg2000: true });
    expect(
      web.resolveGoogleFrameMimeType(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), 'video/jpeg2000'),
    ).toEqual({ mimeType: 'image/png', isJpeg2000: false });
  });
});
