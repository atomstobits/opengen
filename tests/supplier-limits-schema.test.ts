import { describe, expect, it } from 'vitest';
import { catalog } from '@media-router/catalog';
import type { Operation } from '@media-router/contracts';
import {
  getGenerationSchema,
  parseGenerationRequest,
  validateRouteInput,
} from '@media-router/contracts/generation';
import {
  routeDurationsForOperation,
  routeResolutionsForOperation,
} from '@media-router/contracts/route-helpers';
import {
  computeControlRouteCompatibility,
  getPlaygroundFields,
} from '../apps/web/app/playground-fields';

const picture = { url: 'https://media.example/a.png' };
const pictures = (count: number) =>
  Array.from({ length: count }, () => ({ type: 'image' as const, asset: picture }));
const clip = { url: 'https://media.example/a.mp4' };
const clips = (count: number) =>
  Array.from({ length: count }, () => ({ type: 'video' as const, asset: clip }));
const parse = (modelId: string, operation: Operation, input: Record<string, unknown>) =>
  parseGenerationRequest({ modelId, operation, input });
const property = (modelId: string, operation: Operation, name: string) =>
  (getGenerationSchema(modelId, operation)!.properties as Record<string, Record<string, unknown>>)[
    name
  ];
const field = (modelId: string, operation: Operation, name: string, routeId?: string) =>
  getPlaygroundFields(
    modelId,
    operation,
    catalog.routes.find((route) => route.id === routeId),
    catalog.routes,
  ).find((entry) => entry.name === name);
const route = (id: string) => catalog.routes.find((entry) => entry.id === id)!;

describe('the catalog lists what the supplier makes', () => {
  it.each([
    ['replicate-undisclosed/xai-grok-imagine-video', ['video-edit']],
    ['pika-undisclosed/xai-grok-imagine-video', ['video-edit']],
    ['pika-undisclosed/google-gemini-omni-1.1-flash', ['video-edit']],
  ] as const)('%s edits at the size of the source, so it names no resolution', (id, [edit]) => {
    expect(routeResolutionsForOperation(route(id), edit)).toEqual([]);
    const messages = (resolution?: string) =>
      validateRouteInput(
        {
          modelId: route(id).modelId,
          operation: edit,
          input: { prompt: 'Add rain.', sourceVideo: clip, ...(resolution ? { resolution } : {}) },
        },
        route(id),
      ).map(({ message }) => message);
    expect(messages()).toEqual([]);
    expect(messages('720p')).toEqual([expect.stringMatching(/resolution of the source video/)]);
  });

  it('offers fal MiniMax H3 from 5 seconds and a fal Grok edit up to 8', () => {
    const h3 = routeDurationsForOperation(route('fal-undisclosed/minimax-h3'), 'text-to-video');
    expect([Math.min(...h3), Math.max(...h3)]).toEqual([5, 15]);
    const grok = route('fal-undisclosed/xai-grok-imagine-video');
    expect(Math.max(...routeDurationsForOperation(grok, 'video-edit'))).toBe(8);
  });
});

describe('model schemas offer only what a supplier takes', () => {
  it('has no keyframes for MiniMax H3 Max, and keeps them for Kling 4.0', () => {
    const input = { prompt: 'A lake.', references: pictures(1) };
    expect(property('minimax/h3-max', 'reference-to-video', 'keyframes')).toBeUndefined();
    expect(field('minimax/h3-max', 'reference-to-video', 'keyframes')).toBeUndefined();
    expect(() =>
      parse('minimax/h3-max', 'reference-to-video', { ...input, keyframes: [{ image: picture }] }),
    ).toThrow('input.keyframes');
    expect(() => parse('minimax/h3-max', 'reference-to-video', input)).not.toThrow();
    expect(() =>
      parse('kling/kling-4.0', 'image-to-video', {
        firstFrame: picture,
        keyframes: [{ image: picture }],
      }),
    ).not.toThrow();
  });

  it('needs a prompt for every H3 Flex operation', () => {
    for (const [operation, media] of [
      ['image-to-video', { firstFrame: picture }],
      ['reference-to-video', { references: pictures(1) }],
    ] as const) {
      expect(getGenerationSchema('pika/h3-flex', operation)!.required).toContain('prompt');
      expect(() => parse('pika/h3-flex', operation, media)).toThrow('input.prompt');
      expect(() => parse('pika/h3-flex', operation, { ...media, prompt: 'A lake.' })).not.toThrow();
    }
  });

  it.each([
    ['minimax/h3', 'text-to-video', true],
    ['minimax/h3-max', 'text-to-video', true],
    ['fal/h3-max-turbo', 'text-to-video', true],
    ['bfl/flux-3-klein', 'text-to-image', false],
    ['bfl/flux-3-image', 'text-to-image', false],
    ['minimax/h3-image', 'text-to-image', false],
    ['pika/h3-flex', 'text-to-video', false],
  ] as const)('offers levels of prompt expansion for %s %s: %s', (modelId, operation, levels) => {
    const choices = field(modelId, operation, 'promptExpansion')!.choices!;
    expect(choices).toEqual(expect.arrayContaining([true, false]));
    expect(choices.includes('balanced')).toBe(levels);
    expect(choices.includes('quality')).toBe(levels);
    const schema = JSON.stringify(property(modelId, operation, 'promptExpansion'));
    expect(schema.includes('balanced')).toBe(levels);
  });

  it.each([
    ['bytedance/seedream-5.5', 'image-edit', pictures(10), pictures(1)],
    ['google/gemini-omni-1.1-flash', 'reference-to-video', pictures(10), pictures(1)],
    ['google/gemini-omni-1.2-flash', 'reference-to-video', pictures(10), pictures(1)],
    ['minimax/h3-max', 'reference-to-video', [...pictures(9), ...clips(3)], audio()],
  ] as const)('%s %s takes the most files that any supplier takes', (id, operation, most, more) => {
    const input = { prompt: 'A lake.', references: most };
    expect(() => parse(id, operation, input)).not.toThrow();
    expect(() => parse(id, operation, { ...input, references: [...most, ...more] })).toThrow(
      'input.references',
    );
  });
});

function audio() {
  return [{ type: 'audio' as const, asset: { url: 'https://media.example/a.mp3' } }];
}

describe('the Playground', () => {
  it('counts the routes that take Kling 4.0 keyframes, and fewer once one has a position', () => {
    const supported = (at?: 'start') =>
      computeControlRouteCompatibility({
        modelId: 'kling/kling-4.0',
        operation: 'image-to-video',
        args: { keyframes: [{ image: picture, ...(at ? { at } : {}) }] },
      }).byField.keyframes!.supportedRouteIds.map((id) => id.split('-')[0]);
    expect(supported().sort()).toEqual(['atlascloud', 'fal', 'pika', 'replicate']);
    expect(supported('start').sort()).toEqual(['pika', 'replicate']);
  });

  it('counts Replicate for a Seedance 2.5 reference video with aspectRatio auto', () => {
    const replicate = (operation: Operation) =>
      computeControlRouteCompatibility({
        modelId: 'bytedance/seedance-2.5',
        operation,
        args: { aspectRatio: 'auto' },
      }).byField.aspectRatio!.supportedRouteIds.some((id) => id.startsWith('replicate'));
    expect(replicate('reference-to-video')).toBe(true);
    expect(replicate('image-to-video')).toBe(false);
  });

  it("offers Pika's voices for Eleven v4 when Pika is chosen", () => {
    const voices = (routeId?: string) =>
      field('elevenlabs/eleven-v4', 'text-to-speech', 'voice', routeId)!.voicePresets!;
    const pika = voices('pika-undisclosed/elevenlabs-eleven-v4');
    expect(pika).toContain('darian');
    expect(pika).not.toContain('George');
    expect(voices()).toContain('George');
    expect(voices('fal-undisclosed/elevenlabs-eleven-v4')).toContain('George');
  });

  it('notes with the price what the supplier changes', () => {
    const note = (id: string, operation: Operation, resolution: string) =>
      route(id).publishedPricing!.outputRates.find(
        (rate) => rate.resolution === resolution && (rate.operation ?? operation) === operation,
      )!.note;
    const flash = 'atlascloud-undisclosed/bytedance-seedream-5.0-flash';
    expect(note(flash, 'text-to-image', '1K')).toContain('delivers 1K at the 1.5K size');
    expect(note(flash, 'text-to-image', '2K')).toBeUndefined();
    const grok = 'fal-undisclosed/xai-grok-imagine-video';
    expect(note(grok, 'video-edit', '720p')).toContain(
      '854x480 pixels and cuts it after 8 seconds',
    );
    expect(note(grok, 'video-extend', '720p')).not.toContain('854x480');
  });
});
