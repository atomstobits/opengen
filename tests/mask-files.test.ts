import { describe, expect, it } from 'vitest';
import { catalog } from '@media-router/catalog';
import { inputMediaIssue, type MeasuredInput } from '../packages/engine/src/input-media-rules.js';

const file = (path: string, more: Partial<MeasuredInput>): MeasuredInput => ({
  path,
  type: 'image',
  mediaType: 'image/png',
  byteLength: 1_000,
  ...more,
});
const issue = (adapter: string, modelId: string, mask: Partial<MeasuredInput>) => {
  const route = catalog.routes.find(
    (entry) => entry.adapter === adapter && entry.modelId === modelId,
  )!;
  // The picture itself can be a JPEG: the rule is about the mask.
  const picture = file('references[0].asset', { mediaType: 'image/jpeg' });
  return inputMediaIssue(route, 'image-edit', [picture, file('mask', mask)]);
};

describe('The file of a mask', () => {
  it.each([
    ['fal', 'fal'],
    ['atlascloud', 'Atlas Cloud'],
    ['google', 'Google'],
  ])('%s takes a PNG for Nano Banana 3', (adapter, supplier) => {
    for (const mediaType of ['image/jpeg', 'image/webp'])
      expect(issue(adapter, 'google/nano-banana-3', { mediaType })).toEqual({
        path: 'mask',
        message: `${supplier} takes a mask only as a PNG. Save input.mask as a PNG with the areas to edit transparent.`,
      });
    // Without transparency it is taken as black and white, which these suppliers expect.
    for (const hasAlpha of [true, false, undefined])
      expect(issue(adapter, 'google/nano-banana-3', { hasAlpha })).toBeNull();
  });

  it('is not limited where the supplier names no format', () => {
    for (const [adapter, modelId] of [
      ['fal', 'openai/gpt-image-2.5-flare'],
      ['atlascloud', 'openai/gpt-image-2.5-flare'],
    ] as const)
      expect(issue(adapter, modelId, { mediaType: 'image/webp' })).toBeNull();
  });

  it.each(['openai/gpt-image-2', 'openai/gpt-image-2.5-sunburst', 'openai/gpt-image-2.5-flare'])(
    'Pika needs transparency for %s',
    (modelId) => {
      expect(issue('pika', modelId, { hasAlpha: false })).toEqual({
        path: 'mask',
        message:
          'Pika needs a mask with transparency. input.mask has no alpha channel. Make the areas to edit transparent and save it as a PNG.',
      });
      expect(issue('pika', modelId, { hasAlpha: true })).toBeNull();
      // A PNG whose header could not be read passes.
      expect(issue('pika', modelId, {})).toBeNull();
      expect(issue('pika', modelId, { mediaType: 'image/webp' })?.message).toMatch(/as PNG/);
    },
  );
});
