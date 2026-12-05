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
  exampleReferencePromptTokens,
  getAssetOperationShortcuts,
  getPlaygroundFields,
  getReferencePromptTags,
  getReferenceTagRouteNote,
  insertPromptToken,
  parseStructuredArgument,
  promptContainsReferenceToken,
} from '../apps/web/app/playground-fields';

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
