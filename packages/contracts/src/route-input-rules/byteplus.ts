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
  {
    modelIds: ['hyper3d/rodin-2'],
    source: {
      url: `${docs}/3d-generation-api`,
      checkedAt,
      note: 'BytePlus ModelArk Rodin Gen-2 accepts seed 0..65535 (-1 random), prompt up to 2,048 chars without inline --flag directives, and faceCount 500..1,000,000 (1,000..200,000 quad).',
    },
    prompt: { max: 2_048 },
    seed: { min: -1, max: 65_535 },
    check: ({ prompt, topology, faceCount }) => {
      if (prompt && /(?:^|\s)--[a-zA-Z0-9_-]+/.test(prompt)) {
        return {
          code: 'invalid_value',
          field: 'input.prompt',
          message:
            'BytePlus ModelArk Rodin Gen-2 rejects inline --flag directives in prompt. Remove --flags and use structured 3D fields (geometryQuality, topology, faceCount, pbr, pose).',
        };
      }
      if (faceCount !== undefined) {
        const [minFaces, maxFaces] = topology === 'quad' ? [1_000, 200_000] : [500, 1_000_000];
        if (faceCount < minFaces || faceCount > maxFaces) {
          return {
            code: 'invalid_value',
            field: 'input.faceCount',
            message: `BytePlus ModelArk Rodin Gen-2 supports faceCount from ${minFaces.toLocaleString('en-US')} to ${maxFaces.toLocaleString('en-US')}${topology === 'quad' ? ' for quad meshes' : ''}. Adjust faceCount or choose another route.`,
            limit: `${minFaces}..${maxFaces}`,
            received: faceCount,
          };
        }
      }
      return undefined;
    },
  },
];
