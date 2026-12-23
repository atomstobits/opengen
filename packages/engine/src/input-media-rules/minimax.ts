import { firstReferenceShape } from '../image-shape.js';
import type { InputMediaRule } from '../input-media-rules.js';
import { megabyte } from '../units.js';

const page = (name: string) => ({
  url: `https://platform.minimax.io/docs/api-reference/${name}`,
  checkedAt: '2026-12-23',
});
const picture = { minSide: 256, maxSide: 5760, ratio: [0.4, 2.5] } as const;
const clips = { minSeconds: 2, maxSeconds: 15, totalSeconds: 15 };

export const minimaxMediaRules: readonly InputMediaRule[] = [
  {
    modelIds: ['minimax/h3', 'minimax/h3-highspeed', 'minimax/h3-lite', 'minimax/h3-max'],
    source: page('video-generation-v2-create'),
    image: { ...picture, maxBytes: 30 * megabyte },
    video: {
      ...picture,
      ...clips,
      mediaTypes: ['video/mp4', 'video/quicktime'],
      maxBytes: 50 * megabyte,
    },
    audio: {
      ...clips,
      mediaTypes: ['audio/mpeg', 'audio/wav', 'audio/x-wav'],
      maxBytes: 15 * megabyte,
    },
  },
  {
    modelIds: ['minimax/h3-image', 'minimax/h3-image-highspeed'],
    operations: ['image-edit'],
    source: page('image-generation-h3-edits'),
    image: { minSide: 128, maxSide: 8192, ratio: [0.25, 4] },
    check: (manifest, { aspectRatio, size }) => {
      const shape = firstReferenceShape(manifest);
      return aspectRatio === 'source' && !size && shape && (shape > 3 || shape < 1 / 3)
        ? {
            path: 'references[0].asset',
            message:
              'MiniMax can keep the shape of an image only between 1:3 and 3:1. Choose an aspectRatio for this image, or use auto.',
          }
        : undefined;
    },
  },
];
