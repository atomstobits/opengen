import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, describe, expect, it } from 'vitest';
import { catalog } from '@media-router/catalog';

const requireFromTest = createRequire(import.meta.url);
const nodeModulesDir = dirname(dirname(requireFromTest.resolve('react/package.json')));
const temporary = await mkdtemp(join(nodeModulesDir, '.playground-controls-'));
const entry = join(temporary, 'controls.cjs');
await build({
  stdin: {
    contents: [
      "export { CanonicalControls } from './apps/web/app/playground-controls';",
      "export { SizeInput, ShotsEditor, ElementsEditor, KeyframesEditor, newKeyframe, snapKeyframeSeconds } from './apps/web/app/structured-inputs';",
      "export { TTS_VOICE_PRESETS } from './apps/web/app/playground-fields';",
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
  CanonicalControls,
  SizeInput,
  ShotsEditor,
  ElementsEditor,
  KeyframesEditor,
  newKeyframe,
  snapKeyframeSeconds,
} = requireFromTest(entry) as typeof import('../apps/web/app/playground-controls') &
  typeof import('../apps/web/app/structured-inputs') &
  typeof import('../apps/web/app/playground-fields');

afterAll(() => rm(temporary, { recursive: true, force: true }));

describe('structured visual widgets', () => {
  it('renders native SizeInput without raw JSON textarea and formats MP indicator', () => {
    const html = renderToStaticMarkup(
      createElement(SizeInput, {
        modelId: 'bytedance/seedream-5.0-pro',
        value: { width: 1280, height: 720 },
        onChange: () => {},
      }),
    );
    expect(html).not.toContain('<textarea');
    expect(html).toContain('aria-label="Width (px)"');
    expect(html).toContain('aria-label="Height (px)"');
    expect(html).toContain('aria-label="Swap width and height"');
    expect(html).toContain('Lock ratio');
    expect(html).toContain('1280 × 720 px · 0.92 MP');
    expect(html).toContain('1024×1024');
    expect(html).toContain('Clear');
  });

  it('renders ShotsEditor cards with required duration and running total badge', () => {
    const html = renderToStaticMarkup(
      createElement(ShotsEditor, {
        value: [
          { prompt: 'Wide establishing shot', duration: 4 },
          { prompt: 'Tight close-up', duration: 5 },
        ],
        targetDuration: 10,
        onChange: () => {},
      }),
    );
    expect(html).toContain('Shot 1');
    expect(html).toContain('Shot 2');
    expect(html).toContain('Sum: 9s / 10s');
    expect(html).toContain('aria-label="Shot 1 prompt"');
    expect(html).toContain('aria-label="Shot 1 duration (seconds)"');
    expect(html).toContain('required=""');
    expect(html).toContain('+ Add shot');
    expect(html).not.toContain('Apply shots');
  });

  it('renders ElementsEditor with strict Images/Video switch, clickable @ElementN tag, and voice slot', () => {
    const html = renderToStaticMarkup(
      createElement(ElementsEditor, {
        authenticated: true,
        prompt: 'Follow @Element1 across the hall.',
        value: [
          {
            id: 'Element1',
            description: 'Lead actor',
            images: [{ assetKey: 'inputs/ws/hero.png' }],
            voice: { assetKey: 'inputs/ws/voice.wav' },
          },
        ],
        onRememberFile: () => {},
        onInsertPromptTag: () => {},
        onChange: () => {},
      }),
    );
    expect(html).toContain('Element 1');
    expect(html).toContain('aria-label="Insert @Element1 in prompt"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('>Images<');
    expect(html).toContain('>Video<');
    expect(html).toContain('Voice reference (optional)');
    expect(html).toContain('Record audio');
    expect(html).toContain('+ Add element');
    expect(html).not.toContain('Apply elements');
  });

  it('renders KeyframesEditor honoring timed vs start/end modes and 1/3s snapping', () => {
    const untimedHtml = renderToStaticMarkup(
      createElement(KeyframesEditor, {
        authenticated: true,
        maxKeyframes: 10,
        timed: false,
        value: [{ image: { url: 'https://example.com/a.png' }, at: 'start' }],
        onRememberFile: () => {},
        onChange: () => {},
      }),
    );
    expect(untimedHtml).toContain('Start / End positions');
    expect(untimedHtml).toContain('<option value="start" selected="">Start</option>');
    expect(untimedHtml).not.toContain('Seconds…');

    const xaiHtml = renderToStaticMarkup(
      createElement(KeyframesEditor, {
        authenticated: true,
        maxKeyframes: 4,
        timed: true,
        snapOneThirdSecond: true,
        duration: 6,
        value: [{ image: { url: 'https://example.com/b.png' }, at: 1.3333333333333333 }],
        onRememberFile: () => {},
        onChange: () => {},
      }),
    );
    expect(xaiHtml).toContain('Timed (1/3s grid)');
    expect(xaiHtml).toContain('1/3s grid');
    expect(xaiHtml).toContain('step="any"');
    expect(xaiHtml).not.toContain('step="0.333"');
    expect(snapKeyframeSeconds(1.3, true)).toBeCloseTo(4 / 3, 6);
    expect(snapKeyframeSeconds(2.9, true)).toBeCloseTo(3, 6);
  });

  it('adds a keyframe without a position, which fal and Atlas Cloud refuse, except for xAI', () => {
    expect(newKeyframe(0, 5, false)).toEqual({ image: { url: '' } });
    expect(newKeyframe(1, 5, false)).toEqual({ image: { url: '' } });
    expect(newKeyframe(1, 5, true)).toEqual({ image: { url: '' }, at: 1 });
  });
});

describe('CanonicalControls modern primitives, TTS, media slots, and route badges', () => {
  it('replaces all 4 structured JSON textareas across applicable models', () => {
    const seedreamHtml = renderToStaticMarkup(
      createElement(CanonicalControls, {
        modelId: 'bytedance/seedream-5.0-pro',
        operation: 'text-to-image',
        routes: catalog.routes.filter((r) => r.modelId === 'bytedance/seedream-5.0-pro'),
        value: { prompt: 'Studio portrait', size: { width: 1024, height: 1024 } },
        authenticated: true,
        onChange: () => {},
      }),
    );
    expect(seedreamHtml).not.toContain('Apply exact output size');
    expect(seedreamHtml).toContain('Exact output size');
    expect(seedreamHtml).toContain('1024 × 1024 px · 1.05 MP');
    expect(seedreamHtml).toContain('2 of 6 routes support prompt expansion');

    const klingHtml = renderToStaticMarkup(
      createElement(CanonicalControls, {
        modelId: 'kling/kling-4.0',
        operation: 'reference-to-video',
        routes: catalog.routes.filter((r) => r.modelId === 'kling/kling-4.0'),
        value: {
          prompt: 'Action shot',
          shots: [{ prompt: 'Intro', duration: 5 }],
          elements: [{ id: 'Hero', images: [{ url: 'https://example.com/hero.png' }] }],
          keyframes: [{ image: { url: 'https://example.com/start.png' }, at: 'start' }],
        },
        authenticated: true,
        onChange: () => {},
      }),
    );
    expect(klingHtml).not.toContain('Apply shots');
    expect(klingHtml).not.toContain('Apply elements');
    expect(klingHtml).not.toContain('Apply keyframes');
    expect(klingHtml).toContain('Native audio included');
    expect(klingHtml).toContain('Sum: 5s');
    expect(klingHtml).toContain('aria-label="About Shots"');
    expect(klingHtml).toContain('aria-label="About Elements"');
    expect(seedreamHtml).toContain('aria-label="About Exact output size"');
    // (i) tooltip button must be a sibling outside <label>, and always-on Audio must not emit an orphaned <label for=...>
    expect(klingHtml).not.toMatch(/<label[^>]*for="[^"]*-audio"/);
    expect(klingHtml).not.toMatch(
      /<label\b[^>]*>(?:(?!<\/label>)[\s\S])*?<button[^>]*aria-label="About /,
    );

    const klingI2vHtml = renderToStaticMarkup(
      createElement(CanonicalControls, {
        modelId: 'kling/kling-4.0',
        operation: 'image-to-video',
        routes: catalog.routes.filter((r) => r.modelId === 'kling/kling-4.0'),
        value: {
          prompt: 'Motion',
          firstFrame: { url: 'https://example.com/first.png' },
          keyframes: [{ image: { url: 'https://example.com/start.png' }, at: 'start' }],
        },
        authenticated: true,
        onChange: () => {},
      }),
    );
    expect(klingI2vHtml).toContain('aria-label="About Keyframes"');
    expect(klingI2vHtml).not.toContain('Apply keyframes');
  });

  it('renders tri-state booleans without mislabeling unset provider defaults, slider+number controls, seed randomizer, tooltips, and prompt char counter', () => {
    const wanHtml = renderToStaticMarkup(
      createElement(CanonicalControls, {
        modelId: 'alibaba/wan-3.0',
        operation: 'text-to-video',
        routes: catalog.routes.filter((r) => r.modelId === 'alibaba/wan-3.0'),
        value: { prompt: 'Ocean cliff glide', thinking: true, promptExpansion: false, seed: 42 },
        authenticated: true,
        onChange: () => {},
      }),
    );
    expect(wanHtml).toContain('role="group"');
    expect(wanHtml).toContain('aria-pressed="true"');
    expect(wanHtml).toContain('>Thinking<');
    expect(wanHtml).toContain('>Prompt expansion<');
    expect(wanHtml).toContain('>Default<');
    expect(wanHtml).toContain('>On<');
    expect(wanHtml).toContain('>Off<');
    expect(wanHtml).toContain('Off (default)');
    expect(wanHtml).toContain('Randomize');
    expect(wanHtml).toContain('aria-label="About Prompt"');
    expect(wanHtml).toContain('17 / 100,000');
    expect(wanHtml).toContain('>Auto<');

    // Audio keeps its provider-specific default. Watermark has a shared off default.
    const seedanceHtml = renderToStaticMarkup(
      createElement(CanonicalControls, {
        modelId: 'bytedance/seedance-2.5',
        operation: 'text-to-video',
        routes: catalog.routes.filter((r) => r.modelId === 'bytedance/seedance-2.5'),
        value: { prompt: 'Lantern alley rain' },
        authenticated: true,
        onChange: () => {},
      }),
    );
    expect(seedanceHtml).toContain('>Audio<');
    expect(seedanceHtml).toContain('>Watermark<');
    expect(seedanceHtml).toContain('>Default<');
    expect(seedanceHtml).toContain('Off (default)');
    expect(seedanceHtml).toContain('aria-checked="false" aria-label="Watermark"');

    const h3MaxHtml = renderToStaticMarkup(
      createElement(CanonicalControls, {
        modelId: 'minimax/h3-max',
        operation: 'reference-to-video',
        routes: catalog.routes.filter((r) => r.modelId === 'minimax/h3-max'),
        value: { prompt: 'Orbit camera', duration: 6.5 },
        authenticated: true,
        onChange: () => {},
      }),
    );
    expect(h3MaxHtml).toContain('type="range"');
    expect(h3MaxHtml).toContain('aria-label="Duration slider"');
    expect(h3MaxHtml).toContain('>5s<');
    expect(h3MaxHtml).toContain('>10s<');
    expect(h3MaxHtml).toContain('Native audio included');
    expect(h3MaxHtml).toContain('1 of 3 routes support target audio');
    expect(h3MaxHtml).not.toContain('Keyframe');

    // Over-limit prompt warning / danger counter on clarity/clarity-upscaler (max 4,000)
    const overPrompt = 'x'.repeat(4005);
    const clarityHtml = renderToStaticMarkup(
      createElement(CanonicalControls, {
        modelId: 'clarity/clarity-upscaler',
        operation: 'image-upscale',
        value: {
          prompt: overPrompt,
          scale: 2,
          strength: 0.35,
          references: [{ type: 'image', asset: { url: 'https://example.com/in.png' } }],
        },
        authenticated: true,
        onChange: () => {},
      }),
    );
    expect(clarityHtml).toContain('4,005 / 4,000');
    expect(clarityHtml).toContain('aria-label="Upscale factor slider"');
    expect(clarityHtml).toContain('aria-label="Edit strength slider"');
  });

  it('renders TTS Text to speak label, voice presets + custom toggle, and speed slider in primary', () => {
    const openaiTtsHtml = renderToStaticMarkup(
      createElement(CanonicalControls, {
        modelId: 'openai/gpt-4o-mini-tts',
        operation: 'text-to-speech',
        value: { prompt: 'Hello OpenGen', voice: 'alloy', speed: 1.25 },
        authenticated: true,
        onChange: () => {},
      }),
    );
    expect(openaiTtsHtml).toContain('Text to speak');
    expect(openaiTtsHtml).toContain('Custom voice ID…');
    expect(openaiTtsHtml).toContain('<option value="alloy" selected="">alloy</option>');
    expect(openaiTtsHtml).toContain('aria-label="Speaking speed slider"');
    expect(openaiTtsHtml).toContain('1.25×');

    const minimaxTtsHtml = renderToStaticMarkup(
      createElement(CanonicalControls, {
        modelId: 'minimax/speech-02-hd',
        operation: 'text-to-speech',
        value: { prompt: 'Welcome', voice: 'English_CalmWoman', speed: 1 },
        authenticated: true,
        onChange: () => {},
      }),
    );
    expect(minimaxTtsHtml).toContain('Text to speak');
    expect(minimaxTtsHtml).toContain('English_CalmWoman');
    expect(minimaxTtsHtml).toContain('English_expressive_narrator');

    const customVoiceHtml = renderToStaticMarkup(
      createElement(CanonicalControls, {
        modelId: 'openai/gpt-4o-mini-tts',
        operation: 'text-to-speech',
        value: { prompt: 'Custom voice test', voice: 'custom-speaker-id', speed: 1 },
        authenticated: true,
        onChange: () => {},
      }),
    );
    expect(customVoiceHtml).toContain('value="custom-speaker-id"');
    expect(customVoiceHtml).toContain('>Use presets<');
  });

  it('wires Workspace assets picker, PDF document upload, Create mask button, Record audio, and preview thumbnails', () => {
    const gptEditHtml = renderToStaticMarkup(
      createElement(CanonicalControls, {
        modelId: 'openai/gpt-image-2',
        operation: 'image-edit',
        value: {
          prompt: 'Replace background',
          references: [{ type: 'image', asset: { assetKey: 'inputs/ws/ref1.png' } }],
        },
        assetPreviews: {
          'inputs/ws/ref1.png': {
            previewUrl: 'blob:https://opengen.test/ref1',
            mediaType: 'image/png',
          },
        },
        authenticated: true,
        onChange: () => {},
      }),
    );
    expect(gptEditHtml).toContain('Workspace assets');
    expect(gptEditHtml).toContain('Create mask');
    expect(gptEditHtml).toContain('src="blob:https://opengen.test/ref1"');

    const wanRefHtml = renderToStaticMarkup(
      createElement(CanonicalControls, {
        modelId: 'alibaba/wan-3.0',
        operation: 'reference-to-video',
        value: { prompt: 'Animate storyboard' },
        authenticated: true,
        onChange: () => {},
      }),
    );
    expect(wanRefHtml).toContain('accept="application/pdf,.pdf"');
    expect(wanRefHtml).toContain('Upload PDF');

    const minimaxTargetAudioHtml = renderToStaticMarkup(
      createElement(CanonicalControls, {
        modelId: 'minimax/h3-max',
        operation: 'text-to-video',
        value: {
          prompt: 'Sync beat',
          targetAudio: { assetKey: 'inputs/ws/beat.wav' },
        },
        assetPreviews: {
          'inputs/ws/beat.wav': {
            previewUrl: 'blob:https://opengen.test/beat',
            mediaType: 'audio/wav',
          },
        },
        authenticated: true,
        onChange: () => {},
      }),
    );
    expect(minimaxTargetAudioHtml).toContain('Record audio');
    expect(minimaxTargetAudioHtml).toContain('<audio');
    expect(minimaxTargetAudioHtml).toContain('src="blob:https://opengen.test/beat"');

    // Warning char counter (>= 85% of 4,000 = 3,400 chars)
    const warnHtml = renderToStaticMarkup(
      createElement(CanonicalControls, {
        modelId: 'bytedance/seedream-5.0-pro',
        operation: 'text-to-image',
        value: { prompt: 'a'.repeat(3500) },
        authenticated: true,
        onChange: () => {},
      }),
    );
    expect(warnHtml).toContain('3,500 / 4,000');
  });

  it('aborts and invalidates pending multi-drop uploads in ReferencesEditor when model, operation, or authority changes', async () => {
    const { readFile } = await import('node:fs/promises');
    const source = await readFile(
      resolve(import.meta.dirname, '../apps/web/app/playground-controls.tsx'),
      'utf8',
    );
    expect(source).toContain('const dropAbortRef = useRef<AbortController | null>(null);');
    expect(source).toContain('const dropAttemptRef = useRef(0);');
    expect(source).toContain('dropAbortRef.current?.abort();');
    expect(source).toContain('signal: controller.signal,');
    expect(source).toContain('revokeLocalPreviewUrl(uploaded.previewUrl);');
  });
});
