import type { RouteInputRule } from '../route-input-rules';

const checkedAt = '2026-12-23';

export const pikaInputRules: readonly RouteInputRule[] = [
  {
    modelIds: ['kling/kling-4.0'],
    operations: ['reference-to-video'],
    source: {
      url: 'https://dev.pika.art/models/kling/kling-4.0/omni-video',
      checkedAt,
      note: 'frontal_image_url and 1 to 3 reference_image_urls are both required for an element.',
    },
    elementImages: { min: 2, max: 4 },
    refuseInElement: ['voice', 'description'],
  },
];
