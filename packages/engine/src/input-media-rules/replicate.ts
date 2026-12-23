import type { InputMediaRule } from '../input-media-rules.js';
import { megabyte } from '../units.js';

const checkedAt = '2026-12-23';
const source = (model: string, note?: string, page = 'api/schema') => ({
  url: `https://replicate.com/${model}/${page}`,
  checkedAt,
  ...(note ? { note } : {}),
});

export const replicateMediaRules: readonly InputMediaRule[] = [
  {
    modelIds: ['xai/grok-imagine-video'],
    operations: ['video-edit'],
    paths: ['sourceVideo'],
    source: source('xai/grok-imagine-video', 'MP4, MOV and WebM are all accepted.'),
    video: { maxSeconds: 8.7 },
  },
  {
    modelIds: ['xai/grok-imagine-video'],
    operations: ['video-extend'],
    paths: ['sourceVideo'],
    source: source('xai/grok-imagine-video-extension'),
    video: { mediaTypes: ['video/mp4'], minSeconds: 2, maxSeconds: 15 },
  },
  {
    modelIds: [
      'bytedance/seedance-2.0',
      'bytedance/seedance-2.0-fast',
      'bytedance/seedance-2.0-mini',
    ],
    operations: ['reference-to-video'],
    paths: ['references'],
    source: source('bytedance/seedance-2.0', 'The same on all three models.'),
    video: { totalSeconds: 15 },
    audio: { totalSeconds: 15 },
  },
  {
    modelIds: ['bytedance/seedance-2.5'],
    operations: ['reference-to-video'],
    paths: ['references'],
    source: source('bytedance/seedance-2.5'),
    video: { totalSeconds: 30 },
    audio: { totalSeconds: 30 },
  },
  {
    modelIds: ['minimax/h3', 'minimax/h3-lite', 'minimax/h3-highspeed'],
    operations: ['reference-to-video'],
    paths: ['references'],
    source: source('minimax/h3', 'The same on all three models. No length is given for audio.'),
    video: { totalSeconds: 15 },
  },
  {
    modelIds: ['alibaba/wan-3.0', 'alibaba/wan-3.0-prime'],
    operations: ['image-to-video'],
    source: source('alibaba/wan-3', 'Up to 10 MB, also for Prime.'),
    image: { maxBytes: 10 * megabyte },
  },
  {
    modelIds: ['kling/kling-4.5-preview'],
    operations: ['image-to-video'],
    source: source(
      'kwaivgi/kling-v4.5-preview',
      'Both images. "Other formats, such as WebP, are converted to PNG first."',
      'readme',
    ),
    image: { maxBytes: 30 * megabyte, minSide: 300, ratio: [0.4, 2.5] },
  },
  {
    modelIds: ['kling/kling-4.0'],
    operations: ['image-to-video'],
    paths: ['firstFrame', 'lastFrame', 'keyframes'],
    source: source('kwaivgi/kling-v4.0', 'Start, middle and end images have the same limits.'),
    image: {
      mediaTypes: ['image/jpeg', 'image/png'],
      maxBytes: 30 * megabyte,
      minSide: 300,
      ratio: [0.4, 2.5],
    },
  },
  {
    modelIds: ['kling/kling-4.0'],
    operations: ['reference-to-video'],
    paths: ['references'],
    source: source(
      'kwaivgi/kling-v4.0',
      'No format or smallest side is given for reference images.',
      'readme',
    ),
    image: { maxBytes: 30 * megabyte, ratio: [0.4, 2.5] },
    video: {
      mediaTypes: ['video/mp4', 'video/quicktime'],
      minSide: 700,
      maxSide: 4553,
      ratio: [0.4, 2.5],
      minSeconds: 3,
      maxSeconds: 30,
      totalSeconds: 30,
    },
  },
];
