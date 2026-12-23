import type { InputMediaRule } from '../input-media-rules.js';

export const openaiMediaRules: readonly InputMediaRule[] = [
  {
    modelIds: [
      'openai/gpt-image-2.6-sunburst',
      'openai/gpt-image-2.6-flare',
      'openai/gpt-image-2.5-sunburst',
      'openai/gpt-image-2.5-flare',
      'openai/gpt-image-2',
    ],
    operations: ['image-edit'],
    paths: ['mask'],
    source: {
      url: 'https://developers.openai.com/api/docs/guides/image-generation#mask-requirements',
      checkedAt: '2026-12-23',
      note: 'The mask needs an alpha channel, which a JPEG cannot have, and the size of the first image.',
    },
    image: { mediaTypes: ['image/png', 'image/webp'] },
    check(manifest) {
      const mask = manifest.find(({ path }) => path === 'mask');
      const image = manifest.find(({ path }) => path === 'references[0].asset');
      if (mask?.hasAlpha === false)
        return {
          path: 'mask',
          message:
            'OpenAI needs a mask with transparency. input.mask has no alpha channel. Make the areas to edit transparent and save it as a PNG.',
        };
      if (!mask?.width || !mask.height || !image?.width || !image.height) return undefined;
      // A phone photo can be stored on its side, so swapped sides pass.
      const sides = ({ width = 0, height = 0 }) => [width, height].sort((a, b) => a - b).join('x');
      if (sides(mask) === sides(image)) return undefined;
      return {
        path: 'mask',
        message: `OpenAI needs a mask of the same size as the first image. input.mask is ${mask.width}x${mask.height} and that image is ${image.width}x${image.height}.`,
      };
    },
  },
];
