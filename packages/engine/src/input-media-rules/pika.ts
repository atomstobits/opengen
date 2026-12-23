import type { InputMediaRule } from '../input-media-rules.js';
import { megabyte } from '../units.js';

const checkedAt = '2026-12-23';

export const pikaMediaRules: readonly InputMediaRule[] = [
  {
    modelIds: ['kling/kling-4.0'],
    operations: ['reference-to-video'],
    paths: ['elements'],
    source: { url: 'https://dev.pika.art/models/kling/kling-4.0/omni-video', checkedAt },
    image: {
      mediaTypes: ['image/jpeg', 'image/png'],
      maxBytes: 10 * megabyte,
      minSide: 300,
      ratio: [0.4, 2.5],
    },
    video: {
      mediaTypes: ['video/mp4', 'video/quicktime'],
      minSeconds: 3,
      maxSeconds: 8,
    },
  },
];
