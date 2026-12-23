import type { InputMediaRule } from '../input-media-rules.js';
import { megabyte } from '../units.js';

const page = (path: string) => ({
  url: `https://kling.ai/document-api/api/${path}`,
  checkedAt: '2026-12-23',
});
// The pages name only PNG and JPEG, but Kling makes videos from a WebP too.
const image = {
  maxBytes: 30 * megabyte,
  minSide: 300,
  ratio: [0.4, 2.5],
} as const;
const video = (seconds: number) => ({
  mediaTypes: ['video/mp4', 'video/quicktime'],
  minSide: 700,
  maxSide: 4553,
  maxPixels: 8_294_400,
  ratio: [0.4, 2.5] as const,
  minSeconds: 3,
  maxSeconds: seconds,
  totalSeconds: seconds,
});

export const klingMediaRules: readonly InputMediaRule[] = [
  { modelIds: ['kling/kling-4.0'], source: page('video/4-0/video-omni'), image, video: video(30) },
  {
    modelIds: ['kling/kling-4.0-flash'],
    source: page('video/4-0-flash/video-omni'),
    image,
    video: video(20),
  },
  {
    modelIds: ['kling/kling-4.5-preview'],
    source: page('video/4-5-preview/image-to-video'),
    image,
  },
  { modelIds: ['kling/kling-image-4.0'], source: page('image/4-0/image-generation'), image },
];
