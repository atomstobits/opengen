import { describe, expect, it } from 'vitest';
import { catalog } from '@media-router/catalog';
import {
  generationArgumentSchema,
  generationModelIds,
  getGenerationDefinition,
  getGenerationSchema,
  parseGenerationRequest,
} from '@media-router/contracts/generation';
import type { Operation } from '@media-router/contracts';
import {
  TTS_VOICE_PRESETS,
  computeControlRouteCompatibility,
  exampleReferencePromptTokens,
  getAssetOperationShortcuts,
  getPlaygroundFields,
  getReferencePromptTags,
  getReferenceTagRouteNote,
  insertPromptToken,
  parseStructuredArgument,
  promptContainsReferenceToken,
  resolveSmartDurationConstraint,
} from '../apps/web/app/playground-fields';
import {
  pruneGenerationInput,
  validatePlaygroundRequest,
} from '../apps/web/app/playground-request';

const operations: Operation[] = [
  'text-to-image',
  'image-edit',
  'text-to-video',
  'image-to-video',
  'reference-to-video',
  'video-edit',
  'video-extend',
];

describe('canonical playground fields', () => {
  it('covers every property of all effective model/operation schemas without adding unsupported fields', () => {
    let checked = 0;
    for (const modelId of generationModelIds) {
      for (const operation of operations) {
        const schema = getGenerationSchema(modelId, operation);
        if (!schema) continue;
        const fields = getPlaygroundFields(modelId, operation);
        expect(fields.map((field) => field.name).sort()).toEqual(
          Object.keys(schema.properties as object).sort(),
        );
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(50);
  });

  it('retains optional prompts for source-based operations and exact required prompts for text operations', () => {
    expect(
      getPlaygroundFields('alibaba/wan-3.0', 'image-to-video').find(
        (field) => field.name === 'prompt',
      )?.required,
    ).toBe(false);
    expect(
      getPlaygroundFields('alibaba/wan-3.0', 'text-to-video').find(
        (field) => field.name === 'prompt',
      )?.required,
    ).toBe(true);
    expect(
      getPlaygroundFields('openai/gpt-image-2', 'image-edit').find(
        (field) => field.name === 'references',
      )?.required,
    ).toBe(true);
  });

  it('narrows resolution/duration choices to the exact pinned regional route', () => {
    const route = catalog.routes.find((entry) => entry.modelId === 'alibaba/wan-3.0')!;
    const fields = getPlaygroundFields(route.modelId, 'text-to-video', route);
    const caps = getGenerationDefinition(route.modelId, 'text-to-video')!.capabilities;
    expect(fields.find((field) => field.name === 'resolution')?.choices).toEqual(
      caps.resolutions.filter((value) => route.resolutions.includes(value)),
    );
    const durations = fields.find((field) => field.name === 'duration')?.choices!;
    expect(durations).toBeDefined();
    expect(
      durations.every(
        (duration) => duration === 'auto' || route.durations.includes(duration as number),
      ),
    ).toBe(true);
    expect(fields.find((field) => field.name === 'count')?.maximum).toBe(caps.countMaximum);
  });

  it('does not confuse boolean prompt expansion with string tiers', () => {
    const field = getPlaygroundFields('minimax/h3-max', 'text-to-video').find(
      (field) => field.name === 'promptExpansion',
    );
    expect(field?.choices).toContain(false);
    expect(field?.choices).toContain('quality');
    expect(field?.choices).not.toContain('false');
  });

  it('keeps fal Max continuous duration range instead of using its non-exhaustive route list', () => {
    const route = catalog.routes.find(
      (entry) => entry.modelId === 'minimax/h3-max' && entry.adapter === 'fal',
    )!;
    const field = getPlaygroundFields('minimax/h3-max', 'reference-to-video', route).find(
      (entry) => entry.name === 'duration',
    );
    expect(field?.choices).toBeUndefined();
    expect(field?.minimum).toBe(0.92);
    expect(field?.maximum).toBe(15);
  });
});

describe('atomic compound field edits', () => {
  it('parses ordered typed assets and preserves each union branch and order', () => {
    const text = JSON.stringify([
      { type: 'audio', asset: { assetKey: 'owned-input' } },
      { type: 'video', asset: { url: 'https://example.com/source.webm' } },
    ]);
    expect(parseStructuredArgument('references', text)).toEqual(JSON.parse(text));
  });

  it('rejects malformed JSON, conflicting asset branches, unknown nested fields and wrong shapes', () => {
    expect(() => parseStructuredArgument('size', '{')).toThrow('valid JSON');
    expect(() => parseStructuredArgument('size', '{"width":1024,"height":0}')).toThrow();
    expect(() =>
      parseStructuredArgument(
        'keyframes',
        '[{"image":{"assetKey":"owned","url":"https://example.com/a.png"}}]',
      ),
    ).toThrow();
    expect(() =>
      parseStructuredArgument('shots', '[{"prompt":"move","duration":5,"providerFlag":true}]'),
    ).toThrow();
    expect(() => parseStructuredArgument('elements', 'null')).toThrow();
  });

  it('commits complete valid model-specific arrays and clears only on explicit empty edit', () => {
    const shots = [
      { prompt: 'Walk into frame', duration: 5 },
      { prompt: 'Look at camera', duration: 4 },
    ];
    expect(parseStructuredArgument('shots', JSON.stringify(shots))).toEqual(shots);
    expect(parseStructuredArgument('size', '')).toBeUndefined();
  });

  it('rejects empty or malformed asset URLs with validation errors instead of uncaught URL TypeErrors', () => {
    const refSchema = getGenerationSchema('minimax/h3-max', 'reference-to-video') as {
      properties?: {
        references?: {
          items?: {
            properties?: {
              asset?: { anyOf?: Array<{ properties?: { url?: { format?: string } } }> };
            };
          };
        };
      };
    };
    const urlFormats = (refSchema.properties?.references?.items?.properties?.asset?.anyOf ?? [])
      .map((branch) => branch.properties?.url?.format)
      .filter(Boolean);
    expect(urlFormats).toContain('uri');
    expect(
      generationArgumentSchema.safeParse({
        references: [{ type: 'image', asset: { url: '' } }],
      }).success,
    ).toBe(false);
    expect(() =>
      parseGenerationRequest({
        modelId: 'minimax/h3-max',
        operation: 'reference-to-video',
        input: {
          prompt: 'Follow the subject.',
          references: [{ type: 'image', asset: { url: '' } }],
        },
      }),
    ).toThrow(/HTTPS URL/i);
    expect(() =>
      parseGenerationRequest({
        modelId: 'minimax/h3-max',
        operation: 'reference-to-video',
        input: {
          prompt: 'Follow the subject.',
          references: [{ type: 'image', asset: { url: 'http://example.com/a.png' } }],
        },
      }),
    ).toThrow(/HTTPS/i);
  });

  it('derives per-type reference prompt tags honestly for video, native Google Omni, and image-edit models', () => {
    const seedanceTags = getReferencePromptTags('bytedance/seedance-2.5', 'reference-to-video', [
      { type: 'image', asset: { url: 'https://example.com/a.png' } },
      { type: 'video', asset: { url: 'https://example.com/b.mp4' } },
      { type: 'image', asset: { url: 'https://example.com/c.png' } },
      { type: 'audio', asset: { url: 'https://example.com/d.mp3' } },
    ]);
    expect(seedanceTags).toEqual([
      { typeIndex: 1, label: '@Image1', promptToken: '@Image1' },
      { typeIndex: 1, label: '@Video1', promptToken: '@Video1' },
      { typeIndex: 2, label: '@Image2', promptToken: '@Image2' },
      { typeIndex: 1, label: '@Audio1', promptToken: '@Audio1' },
    ]);
    expect(exampleReferencePromptTokens('bytedance/seedance-2.5', 'reference-to-video')).toEqual([
      '@Image1',
      '@Video1',
      '@Audio1',
    ]);
    expect(exampleReferencePromptTokens('alibaba/happy-horse-1.1', 'reference-to-video')).toEqual([
      '@Image1',
    ]);

    const wanDocTags = getReferencePromptTags('alibaba/wan-3.0', 'reference-to-video', [
      { type: 'document', asset: { url: 'https://example.com/spec.pdf' } },
      { type: 'image', asset: { url: 'https://example.com/a.png' } },
    ]);
    expect(wanDocTags).toEqual([
      { typeIndex: 1, label: 'Document 1', promptToken: null },
      { typeIndex: 1, label: '@Image1', promptToken: '@Image1' },
    ]);

    const googleRoute = catalog.routes.find(
      (route) => route.modelId === 'google/gemini-omni-1.2-flash' && route.adapter === 'google',
    );
    expect(googleRoute).toBeDefined();
    // Both pinned Google and Smart routing (route: undefined) must emit <IMAGE_REF_0>/<VIDEO_REF_0>
    // when frames or sourceVideo are mixed with references, so clicks never point to the first frame.
    for (const route of [googleRoute, undefined]) {
      expect(
        getReferencePromptTags(
          'google/gemini-omni-1.2-flash',
          'reference-to-video',
          [
            { type: 'image', asset: { url: 'https://example.com/a.png' } },
            { type: 'video', asset: { url: 'https://example.com/b.mp4' } },
          ],
          { route, hasFirstFrame: true },
        ),
      ).toEqual([
        { typeIndex: 1, label: '<IMAGE_REF_0>', promptToken: '<IMAGE_REF_0>' },
        { typeIndex: 1, label: '<VIDEO_REF_0>', promptToken: '<VIDEO_REF_0>' },
      ]);
    }
    expect(
      getReferencePromptTags(
        'google/gemini-omni-1.2-flash',
        'video-edit',
        [{ type: 'image', asset: { url: 'https://example.com/a.png' } }],
        { hasSourceVideo: true },
      ),
    ).toEqual([{ typeIndex: 1, label: '<IMAGE_REF_0>', promptToken: '<IMAGE_REF_0>' }]);

    // Kling native adapter assigns Image1 to firstFrame and Video1 to sourceVideo before numbering
    // references, while fal keeps separate arrays. Under Smart routing, affected types omit clickable tags.
    const klingNativeRoute = catalog.routes.find(
      (route) => route.modelId === 'kling/kling-4.0' && route.adapter === 'kling',
    );
    const klingFalRoute = catalog.routes.find(
      (route) => route.modelId === 'kling/kling-4.0' && route.adapter === 'fal',
    );
    expect(klingNativeRoute).toBeDefined();
    expect(klingFalRoute).toBeDefined();
    expect(
      getReferencePromptTags(
        'kling/kling-4.0',
        'reference-to-video',
        [
          { type: 'image', asset: { url: 'https://example.com/ref.png' } },
          { type: 'video', asset: { url: 'https://example.com/motion.mp4' } },
        ],
        { route: klingNativeRoute, hasFirstFrame: true, hasLastFrame: true },
      ),
    ).toEqual([
      { typeIndex: 1, label: '@Image2', promptToken: '@Image2' },
      { typeIndex: 1, label: '@Video1', promptToken: '@Video1' },
    ]);
    expect(
      getReferencePromptTags(
        'kling/kling-4.0',
        'video-edit',
        [
          { type: 'image', asset: { url: 'https://example.com/ref.png' } },
          { type: 'video', asset: { url: 'https://example.com/feature.mp4' } },
        ],
        { route: klingNativeRoute, hasSourceVideo: true },
      ),
    ).toEqual([
      { typeIndex: 1, label: '@Image1', promptToken: '@Image1' },
      { typeIndex: 1, label: '@Video2', promptToken: '@Video2' },
    ]);
    expect(
      getReferencePromptTags(
        'kling/kling-4.0',
        'video-edit',
        [
          { type: 'image', asset: { url: 'https://example.com/ref.png' } },
          { type: 'video', asset: { url: 'https://example.com/feature.mp4' } },
        ],
        { route: klingFalRoute, hasFirstFrame: true, hasSourceVideo: true },
      ),
    ).toEqual([
      { typeIndex: 1, label: '@Image1', promptToken: '@Image1' },
      { typeIndex: 1, label: '@Video1', promptToken: '@Video1' },
    ]);
    expect(
      getReferencePromptTags(
        'kling/kling-4.0',
        'reference-to-video',
        [
          { type: 'image', asset: { url: 'https://example.com/ref.png' } },
          { type: 'video', asset: { url: 'https://example.com/motion.mp4' } },
        ],
        { hasFirstFrame: true },
      ),
    ).toEqual([
      { typeIndex: 1, label: 'Image 1', promptToken: null },
      { typeIndex: 1, label: '@Video1', promptToken: '@Video1' },
    ]);
    expect(
      getReferenceTagRouteNote(
        'kling/kling-4.0',
        'reference-to-video',
        [{ type: 'image', asset: { url: 'https://example.com/ref.png' } }],
        { hasFirstFrame: true },
      ),
    ).toMatch(/Pin a provider route/i);
    expect(
      getReferenceTagRouteNote(
        'kling/kling-4.0',
        'reference-to-video',
        [{ type: 'image', asset: { url: 'https://example.com/ref.png' } }],
        { route: klingNativeRoute, hasFirstFrame: true },
      ),
    ).toBeNull();

    // HappyWan native Alibaba adapter prepends sourceVideo as Video1 on video-edit/video-extend,
    // while fal and Pika keep sourceVideo in video_url separately from reference_video_urls.
    const happyWanAlibabaRoute = catalog.routes.find(
      (route) => route.modelId === 'alibaba/happy-wan' && route.adapter === 'alibaba',
    );
    const happyWanFalRoute = catalog.routes.find(
      (route) => route.modelId === 'alibaba/happy-wan' && route.adapter === 'fal',
    );
    const happyWanPikaRoute = catalog.routes.find(
      (route) => route.modelId === 'alibaba/happy-wan' && route.adapter === 'pika',
    );
    expect(happyWanAlibabaRoute).toBeDefined();
    expect(happyWanFalRoute).toBeDefined();
    expect(happyWanPikaRoute).toBeDefined();
    const happyWanRefs = [
      { type: 'image' as const, asset: { url: 'https://example.com/ref.png' } },
      { type: 'video' as const, asset: { url: 'https://example.com/extra.mp4' } },
      { type: 'audio' as const, asset: { url: 'https://example.com/voice.mp3' } },
    ];
    for (const op of ['video-edit', 'video-extend'] as const) {
      expect(
        getReferencePromptTags('alibaba/happy-wan', op, happyWanRefs, {
          route: happyWanAlibabaRoute,
          hasSourceVideo: true,
        }),
      ).toEqual([
        { typeIndex: 1, label: '@Image1', promptToken: '@Image1' },
        { typeIndex: 1, label: '@Video2', promptToken: '@Video2' },
        { typeIndex: 1, label: '@Audio1', promptToken: '@Audio1' },
      ]);
      for (const separateRoute of [happyWanFalRoute, happyWanPikaRoute]) {
        expect(
          getReferencePromptTags('alibaba/happy-wan', op, happyWanRefs, {
            route: separateRoute,
            hasSourceVideo: true,
          }),
        ).toEqual([
          { typeIndex: 1, label: '@Image1', promptToken: '@Image1' },
          { typeIndex: 1, label: '@Video1', promptToken: '@Video1' },
          { typeIndex: 1, label: '@Audio1', promptToken: '@Audio1' },
        ]);
      }
      expect(
        getReferencePromptTags('alibaba/happy-wan', op, happyWanRefs, {
          hasSourceVideo: true,
        }),
      ).toEqual([
        { typeIndex: 1, label: '@Image1', promptToken: '@Image1' },
        { typeIndex: 1, label: 'Video 1', promptToken: null },
        { typeIndex: 1, label: '@Audio1', promptToken: '@Audio1' },
      ]);
      expect(
        getReferenceTagRouteNote('alibaba/happy-wan', op, happyWanRefs, {
          hasSourceVideo: true,
        }),
      ).toMatch(/Alibaba Model Studio/i);
      expect(
        getReferenceTagRouteNote(
          'alibaba/happy-wan',
          op,
          [{ type: 'image', asset: { url: 'https://example.com/ref.png' } }],
          { hasSourceVideo: true },
        ),
      ).toBeNull();
      expect(
        getReferenceTagRouteNote('alibaba/happy-wan', op, happyWanRefs, {
          route: happyWanAlibabaRoute,
          hasSourceVideo: true,
        }),
      ).toBeNull();
    }
    expect(
      getReferencePromptTags('alibaba/happy-wan-prime', 'reference-to-video', happyWanRefs),
    ).toEqual([
      { typeIndex: 1, label: '@Image1', promptToken: '@Image1' },
      { typeIndex: 1, label: '@Video1', promptToken: '@Video1' },
      { typeIndex: 1, label: '@Audio1', promptToken: '@Audio1' },
    ]);
    const happyWanCompat = computeControlRouteCompatibility({
      modelId: 'alibaba/happy-wan',
      operation: 'text-to-video',
      routes: catalog.routes,
    });
    expect(happyWanCompat.totalEligible).toBe(5);
    expect(happyWanCompat.byField.watermark?.supportedCount).toBe(4);
    expect(happyWanCompat.byField.watermark?.supportedRouteIds).not.toContain(
      'fal-undisclosed/alibaba-happy-wan',
    );
    // Pinned fal/Pika HappyWan routes expose required prompt (maxLength 20k) on media ops while Alibaba keeps prompt optional.
    const falI2vPrompt = getPlaygroundFields(
      'alibaba/happy-wan',
      'image-to-video',
      happyWanFalRoute,
    ).find((f) => f.name === 'prompt');
    const pikaI2vPrompt = getPlaygroundFields(
      'alibaba/happy-wan',
      'image-to-video',
      happyWanPikaRoute,
    ).find((f) => f.name === 'prompt');
    const alibabaI2vPrompt = getPlaygroundFields(
      'alibaba/happy-wan',
      'image-to-video',
      happyWanAlibabaRoute,
    ).find((f) => f.name === 'prompt');
    expect(falI2vPrompt?.required).toBe(true);
    expect(falI2vPrompt?.schema.maxLength).toBe(20_000);
    expect(pikaI2vPrompt?.required).toBe(true);
    expect(pikaI2vPrompt?.schema.maxLength).toBe(20_000);
    expect(alibabaI2vPrompt?.required).toBe(false);
    expect(alibabaI2vPrompt?.schema.maxLength).toBe(25_000);

    expect(
      getReferencePromptTags('openai/gpt-image-2', 'image-edit', [
        { type: 'image', asset: { url: 'https://example.com/a.png' } },
        { type: 'image', asset: { url: 'https://example.com/b.png' } },
      ]),
    ).toEqual([
      { typeIndex: 1, label: 'Image 1', promptToken: null },
      { typeIndex: 2, label: 'Image 2', promptToken: null },
    ]);
    expect(exampleReferencePromptTokens('openai/gpt-image-2', 'image-edit')).toEqual([]);
  });

  it('inserts and matches prompt reference tokens cleanly without partial-index collisions', () => {
    expect(insertPromptToken(undefined, '@Image1')).toEqual({ text: '@Image1', caret: 7 });
    expect(insertPromptToken('Track subject', '@Image1')).toEqual({
      text: 'Track subject @Image1',
      caret: 21,
    });
    expect(insertPromptToken('Keep  walking.', '@Image1', { start: 5, end: 5 })).toEqual({
      text: 'Keep @Image1 walking.',
      caret: 12,
    });
    expect(insertPromptToken('Keep hero.', '@Image1', { start: 5, end: 9 })).toEqual({
      text: 'Keep @Image1.',
      caret: 12,
    });
    expect(promptContainsReferenceToken('Use @Image1 and @Video1.', '@Image1')).toBe(true);
    expect(promptContainsReferenceToken('Use @Image10 only.', '@Image1')).toBe(false);
    expect(promptContainsReferenceToken('Use <IMAGE_REF_0> in scene', '<IMAGE_REF_0>')).toBe(true);
    expect(promptContainsReferenceToken('Use <<IMAGE_REF_0>>', '<IMAGE_REF_0>')).toBe(false);
  });

  it('derives accurate asset-mode shortcuts only on text-only operations', () => {
    expect(
      getAssetOperationShortcuts('bytedance/seedance-2.5', 'text-to-video', [
        'text-to-video',
        'image-to-video',
        'reference-to-video',
        'video-edit',
        'video-extend',
      ]),
    ).toEqual([
      { operation: 'image-to-video', label: 'First / last frame' },
      { operation: 'reference-to-video', label: 'References · image/video/audio' },
      { operation: 'video-edit', label: 'Edit video' },
      { operation: 'video-extend', label: 'Extend video' },
    ]);
    expect(
      getAssetOperationShortcuts('bytedance/seedance-1.0-pro-fast', 'text-to-video', [
        'text-to-video',
        'image-to-video',
      ]),
    ).toEqual([{ operation: 'image-to-video', label: 'First frame' }]);
    expect(
      getAssetOperationShortcuts('openai/gpt-image-2', 'text-to-image', [
        'text-to-image',
        'image-edit',
      ]),
    ).toEqual([{ operation: 'image-edit', label: 'Edit / reference image' }]);
    expect(
      getAssetOperationShortcuts('bytedance/seedance-2.5', 'reference-to-video', [
        'text-to-video',
        'image-to-video',
        'reference-to-video',
      ]),
    ).toEqual([]);
  });
});

describe('Smart-routing duration, schema-derived promptExpansion, TTS, compatibility & pruning', () => {
  it('resolves smart-routing duration constraints across all 85 active-route video pairs', () => {
    const videoOps: Operation[] = [
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
    ];
    let activeDurationPairs = 0;

    for (const modelId of generationModelIds) {
      for (const operation of videoOps) {
        const schema = getGenerationSchema(modelId, operation);
        if (!schema || !('duration' in (schema.properties as object))) continue;
        const activeRoutes = catalog.routes.filter(
          (r) =>
            r.modelId === modelId && r.status !== 'retired' && r.operations.includes(operation),
        );
        if (activeRoutes.length === 0) continue;
        activeDurationPairs += 1;

        const constraint = resolveSmartDurationConstraint({
          modelId,
          operation,
          catalog,
        });
        expect(constraint).toBeDefined();
        expect(constraint!.min).toBeGreaterThan(0);
        expect(constraint!.max).toBeGreaterThanOrEqual(constraint!.min);

        const fields = getPlaygroundFields(modelId, operation, undefined, activeRoutes);
        const durationField = fields.find((f) => f.name === 'duration');
        expect(durationField).toBeDefined();
        if (constraint!.discreteValues) {
          expect(durationField!.choices).toBeDefined();
          expect(durationField!.choices!.length).toBeGreaterThan(0);
        } else {
          expect(durationField!.minimum).toBe(constraint!.min);
          expect(durationField!.maximum).toBe(constraint!.max);
        }
      }
    }
    expect(activeDurationPairs).toBe(96);

    // Mixed discrete/continuous model: minimax/h3-max
    const h3MaxConstraint = resolveSmartDurationConstraint({
      modelId: 'minimax/h3-max',
      operation: 'reference-to-video',
      catalog,
    })!;
    expect(h3MaxConstraint.min).toBe(0.92);
    expect(h3MaxConstraint.max).toBe(15);
    expect(h3MaxConstraint.integer).toBe(false);
    expect(h3MaxConstraint.discreteValues).toBeUndefined();
    expect(h3MaxConstraint.quickPills).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    expect(h3MaxConstraint.isUnionAcrossRoutes).toBe(true);
    expect(h3MaxConstraint.supportsAuto).toBe(false);

    // Auto duration model: bytedance/seedance-2.5
    const seedanceFields = getPlaygroundFields('bytedance/seedance-2.5', 'text-to-video');
    const seedanceDuration = seedanceFields.find((f) => f.name === 'duration')!;
    expect(seedanceDuration.durationConstraint?.supportsAuto).toBe(true);
    expect(seedanceDuration.choices).toContain('auto');
  });

  it('excludes source from aspectRatio on text-only operations and derives promptExpansion from schema', () => {
    for (const modelId of generationModelIds) {
      for (const op of ['text-to-image', 'text-to-video'] as const) {
        const aspectField = getPlaygroundFields(modelId, op).find((f) => f.name === 'aspectRatio');
        if (aspectField?.choices) {
          expect(aspectField.choices).not.toContain('source');
        }
      }
    }

    const wanExpansion = getPlaygroundFields('alibaba/wan-3.0', 'text-to-video').find(
      (f) => f.name === 'promptExpansion',
    );
    expect(wanExpansion?.promptExpansionType).toBe('boolean');
    expect(wanExpansion?.choices).toEqual([true, false]);

    const seedreamExpansion = getPlaygroundFields(
      'bytedance/seedream-5.0-pro',
      'text-to-image',
    ).find((f) => f.name === 'promptExpansion');
    expect(seedreamExpansion?.promptExpansionType).toBe('enum');
    expect(seedreamExpansion?.choices).toEqual(['standard', 'fast']);
  });

  it('exposes audioMode, schema descriptions, TTS promotion, and voice presets', () => {
    const klingAudio = getPlaygroundFields('kling/kling-4.0', 'text-to-video').find(
      (f) => f.name === 'audio',
    );
    expect(klingAudio?.audioMode).toBe('always-on');

    const seedanceAudio = getPlaygroundFields('bytedance/seedance-2.5', 'text-to-video').find(
      (f) => f.name === 'audio',
    );
    expect(seedanceAudio?.audioMode).toBe('switchable');
    expect(seedanceAudio?.description).toBeTruthy();

    const openaiTts = getPlaygroundFields('openai/gpt-4o-mini-tts', 'text-to-speech');
    const promptField = openaiTts.find((f) => f.name === 'prompt')!;
    const voiceField = openaiTts.find((f) => f.name === 'voice')!;
    const speedField = openaiTts.find((f) => f.name === 'speed')!;
    expect(promptField.label).toBe('Text to speak');
    expect(promptField.advanced).toBe(false);
    expect(voiceField.advanced).toBe(false);
    expect(speedField.advanced).toBe(false);
    expect(voiceField.voicePresets).toEqual(TTS_VOICE_PRESETS['openai/gpt-4o-mini-tts']);

    const minimaxTts = getPlaygroundFields('minimax/speech-02-hd', 'text-to-speech');
    expect(minimaxTts.find((f) => f.name === 'voice')?.voicePresets).toContain('English_CalmWoman');
    expect(minimaxTts.find((f) => f.name === 'speed')?.minimum).toBe(0.5);
    expect(minimaxTts.find((f) => f.name === 'speed')?.maximum).toBe(2);
  });

  it('computes inline route compatibility counts across eligible routes', () => {
    const seedreamCompat = computeControlRouteCompatibility({
      modelId: 'bytedance/seedream-5.0-pro',
      operation: 'text-to-image',
      args: { prompt: 'Portrait', resolution: '2K' },
    });
    expect(seedreamCompat.totalEligible).toBe(6);
    expect(seedreamCompat.byField.promptExpansion?.supportedCount).toBe(2);
    expect(seedreamCompat.byField.resolution?.supportedCount).toBe(6);

    const h3MaxCompat = computeControlRouteCompatibility({
      modelId: 'minimax/h3-max',
      operation: 'reference-to-video',
      args: { prompt: 'Test', targetAudio: { url: 'https://example.com/a.mp3' } },
    });
    expect(h3MaxCompat.totalEligible).toBe(3);
    expect(h3MaxCompat.byField.targetAudio?.supportedCount).toBe(1);
    expect(h3MaxCompat.byField.keyframes).toBeUndefined();

    const klingCompat = computeControlRouteCompatibility({
      modelId: 'kling/kling-4.0',
      operation: 'reference-to-video',
      args: {
        prompt: 'Test',
        elements: Array.from({ length: 8 }, (_, idx) => ({
          id: `El${idx + 1}`,
          images: [{ url: 'https://example.com/a.png' }],
        })),
      },
    });
    expect(klingCompat.byField.elements?.supportedCount).toBeLessThan(klingCompat.totalEligible);

    const fluxKleinCompat = computeControlRouteCompatibility({
      modelId: 'bfl/flux-3-klein',
      operation: 'text-to-image',
      args: { prompt: 'Cube', promptExpansion: true },
    });
    expect(fluxKleinCompat.totalEligible).toBe(2);
    expect(fluxKleinCompat.byField.promptExpansion?.supportedCount).toBe(1);

    const nanoAutoCompat = computeControlRouteCompatibility({
      modelId: 'google/nano-banana-2',
      operation: 'text-to-image',
      args: { prompt: 'Cube', aspectRatio: 'auto' },
    });
    expect(nanoAutoCompat.totalEligible).toBe(4);
    expect(nanoAutoCompat.byField.aspectRatio?.supportedCount).toBe(3);

    const seedreamAutoCompat = computeControlRouteCompatibility({
      modelId: 'bytedance/seedream-5.0-pro',
      operation: 'text-to-image',
      args: { prompt: 'Cube', aspectRatio: 'auto' },
    });
    expect(seedreamAutoCompat.totalEligible).toBe(6);
    expect(seedreamAutoCompat.byField.aspectRatio?.supportedCount).toBe(5);
  });

  it('prunes empty/conflicting structured arguments cleanly in pruneGenerationInput and validatePlaygroundRequest', () => {
    const prunedSize = pruneGenerationInput({
      prompt: 'Studio',
      size: { width: 1024, height: 1024 },
      resolution: '1K',
      aspectRatio: '1:1',
    });
    expect(prunedSize).toEqual({
      prompt: 'Studio',
      size: { width: 1024, height: 1024 },
    });

    const prunedEmpty = pruneGenerationInput(
      {
        prompt: 'Video',
        duration: 'auto',
        size: { width: 0, height: 0 },
        shots: [{ prompt: '   ', duration: 5 }],
        keyframes: [{ image: { url: '' }, at: 'start' }],
        elements: [
          { id: 'Element1', images: [{ url: '' }] },
          {
            id: 'Element2',
            description: '   ',
            video: { assetKey: 'inputs/ws/clip.mp4' },
            voice: { url: '' },
          },
        ],
      },
      { supportsAutoDuration: false },
    );
    expect(prunedEmpty).toEqual({
      prompt: 'Video',
      elements: [{ id: 'Element2', video: { assetKey: 'inputs/ws/clip.mp4' } }],
    });

    const validatedEmptyShot = validatePlaygroundRequest(
      {
        modelId: 'kling/kling-4.0',
        operation: 'text-to-video',
        input: { prompt: 'Multi-shot', shots: [{ prompt: '  ', duration: 0 }] },
      },
      catalog,
      'kling/kling-4.0',
    );
    expect(validatedEmptyShot.input.shots).toBeUndefined();
  });
});
