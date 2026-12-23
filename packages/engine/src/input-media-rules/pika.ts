import type { InputMediaRule } from '../input-media-rules.js';
import { megabyte } from '../units.js';

const page = (endpoint: string, note?: string) => ({
  url: `https://dev.pika.art/models/${endpoint}`,
  checkedAt: '2026-12-23',
  ...(note ? { note } : {}),
});

const clips = { mediaTypes: ['video/mp4', 'video/quicktime'] };
const sounds = { mediaTypes: ['audio/wav', 'audio/mpeg'], maxBytes: 15 * megabyte };
const seconds = (least: number, most: number) => ({
  minSeconds: least,
  maxSeconds: most,
  totalSeconds: most,
});
/** The page names no sizes, so this takes all that are called 720p, from 1:1 to a wide 21:9. */
const size720p = { minPixels: 720 * 720, maxPixels: 1720 * 720 };

export const pikaMediaRules: readonly InputMediaRule[] = [
  {
    modelIds: ['kling/kling-4.0'],
    operations: ['reference-to-video'],
    paths: ['elements'],
    source: page('kling/kling-4.0/omni-video', 'Element videos are 1080p, in 16:9 or 9:16.'),
    image: {
      mediaTypes: ['image/jpeg', 'image/png'],
      maxBytes: 10 * megabyte,
      minSide: 300,
      ratio: [0.4, 2.5],
    },
    video: { ...clips, minSeconds: 3, maxSeconds: 8, minSide: 1080, ratio: [0.56, 1.78] },
  },
  {
    modelIds: ['google/gemini-omni-1.1-flash'],
    operations: ['video-edit'],
    paths: ['sourceVideo'],
    source: page('google/gemini-omni-1.1-flash/video-to-video'),
    video: { maxSeconds: 10 },
  },
  {
    modelIds: [
      'bytedance/seedance-2.0',
      'bytedance/seedance-2.0-fast',
      'bytedance/seedance-2.0-mini',
    ],
    operations: ['reference-to-video'],
    source: page('bytedance/seedance-2.0/reference-to-video'),
    video: { ...clips, ...seconds(2, 15) },
    audio: { ...sounds, ...seconds(2, 15) },
  },
  {
    modelIds: ['bytedance/seedance-2.5', 'bytedance/seedance-2.5-flash', 'bytedance/seedance-2.6'],
    operations: ['reference-to-video', 'video-edit', 'video-extend'],
    source: page(
      'bytedance/seedance-2.5/reference-to-video',
      'Pika edits and extends at this endpoint too, with the source as the first video.',
    ),
    video: { ...clips, ...seconds(2, 30) },
    audio: { ...sounds, ...seconds(2, 30) },
  },
  {
    modelIds: ['bytedance/seedance-2.5', 'bytedance/seedance-2.6'],
    operations: ['reference-to-video', 'video-edit', 'video-extend'],
    source: page('bytedance/seedance-2.5/reference-to-video', 'The Flash page has no such limit.'),
    video: { minPixels: 407_696, maxPixels: 8_295_044, ratio: [0.4, 2.5] },
  },
  {
    modelIds: ['minimax/h3'],
    operations: ['reference-to-video'],
    source: page('minimax/h3/reference-to-video'),
    video: { totalSeconds: 15 },
  },
  {
    modelIds: ['alibaba/happy-wan', 'alibaba/happy-wan-prime'],
    operations: ['reference-to-video', 'video-edit', 'video-extend'],
    source: page('alibaba/happywan/reference-to-video', 'The total includes the source video.'),
    image: { maxBytes: 30 * megabyte },
    video: { totalSeconds: 45 },
    audio: { ...sounds, ...seconds(2, 45) },
  },
  {
    modelIds: ['alibaba/happy-wan', 'alibaba/happy-wan-prime'],
    operations: ['reference-to-video'],
    source: page('alibaba/happywan/reference-to-video'),
    video: { ...clips, minSeconds: 2 },
  },
  {
    modelIds: ['alibaba/happy-wan', 'alibaba/happy-wan-prime'],
    operations: ['video-edit', 'video-extend'],
    paths: ['sourceVideo'],
    source: page('alibaba/happywan/video-to-video'),
    video: { ...clips, minSeconds: 2 },
  },
  {
    modelIds: ['meta/muse-video-2'],
    operations: ['video-edit', 'video-extend'],
    source: page(
      'meta/muse-video-2.0/video-to-video',
      'Pika also asks for 24 fps and no rotation metadata, which are not measured here.',
    ),
    video: { ...clips, ...size720p, minSeconds: 4, totalSeconds: 30 },
  },
  {
    modelIds: ['openai/gpt-image-2', 'openai/gpt-image-2.5-sunburst', 'openai/gpt-image-2.5-flare'],
    operations: ['image-edit'],
    paths: ['mask'],
    source: page('openai/gpt-image-2/image-to-image', 'The PNG also needs an alpha channel.'),
    image: { mediaTypes: ['image/png'] },
    check: (manifest) =>
      manifest.some(({ path, hasAlpha }) => path === 'mask' && hasAlpha === false)
        ? {
            path: 'mask',
            message:
              'Pika needs a mask with transparency. input.mask has no alpha channel. Make the areas to edit transparent and save it as a PNG.',
          }
        : undefined,
  },
  {
    modelIds: ['pika/h3-flex'],
    operations: ['image-to-video'],
    source: page('pika/pika-h3-flex/image-to-video'),
    image: {
      mediaTypes: ['image/jpeg', 'image/png', 'image/webp'],
      maxBytes: 24 * megabyte,
      maxPixels: 40_000_000,
    },
  },
  {
    modelIds: ['pika/h3-flex'],
    operations: ['reference-to-video'],
    source: page('pika/pika-h3-flex/reference-to-video'),
    image: {
      mediaTypes: ['image/jpeg', 'image/png', 'image/webp'],
      maxBytes: 50 * megabyte,
      maxPixels: 40_000_000,
      ratio: [0.25, 4],
    },
  },
];
