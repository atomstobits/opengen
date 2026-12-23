import type { RouteInputRule } from '../route-input-rules';

const checkedAt = '2026-12-23';
const docs = 'https://docs.byteplus.com/en/docs/modelark';

export const byteplusInputRules: readonly RouteInputRule[] = [
  {
    modelIds: ['bytedance/seedance-1.0-pro', 'bytedance/seedance-1.0-pro-fast'],
    source: { url: `${docs}/create-video-generation-task-api`, checkedAt },
    seed: { min: -1, max: 2_147_483_647 },
  },
  {
    modelIds: ['bytedance/seedream-5.0-pro', 'bytedance/seedream-5.0-flash'],
    operations: ['image-edit'],
    source: {
      url: `${docs}/image-generation-api`,
      checkedAt,
      note: 'Transparent output needs an input image with an alpha channel, which a JPEG cannot have.',
    },
    // Our own storage names an uploaded JPEG .jpg. What a customer URL holds is not known here.
    check: ({ background, references }) =>
      background === 'transparent' &&
      references?.some(({ asset }) => asset.assetKey?.endsWith('.jpg'))
        ? {
            code: 'incompatible_combination',
            field: 'input.references',
            message:
              'BytePlus needs an image that already has transparency for a transparent background, and a JPEG has none. Send a PNG or WebP with transparency, or use Seedream 5.5.',
          }
        : undefined,
  },
];
