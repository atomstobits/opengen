import type { InputMediaRule } from '../input-media-rules.js';
import { megabyte } from '../units.js';

const checkedAt = '2026-12-23';
const docs = 'https://docs.byteplus.com/en/docs/modelark';
const videoSource = { url: `${docs}/create-video-generation-task-api`, checkedAt };
const frame = { maxBytes: 30 * megabyte, minSide: 300, maxSide: 6000 };
const clip = {
  mediaTypes: ['video/mp4', 'video/quicktime'],
  minSide: 300,
  maxSide: 6000,
  minPixels: 407_696,
  ratio: [0.4, 2.5],
} as const;
const sound = { mediaTypes: ['audio/wav', 'audio/mpeg'], maxBytes: 15 * megabyte };
const upTo = (seconds: number) => ({ minSeconds: 2, maxSeconds: seconds, totalSeconds: seconds });

/** For Seedream 5.0 Pro and Flash: a transparent background needs a picture with an alpha channel. */
export const needsAlpha =
  (supplier: string): NonNullable<InputMediaRule['check']> =>
  (manifest, { background }) => {
    // hasAlpha is known only for a PNG. A WebP passes, and so does a PNG that was not measured.
    const solid = manifest.find(
      ({ mediaType, hasAlpha }) => mediaType === 'image/jpeg' || hasAlpha === false,
    );
    if (!solid || background !== 'transparent') return undefined;
    const reason =
      solid.mediaType === 'image/jpeg' ? 'a JPEG has none' : `input.${solid.path} has none`;
    return {
      path: solid.path,
      message: `${supplier} needs an image that already has transparency for a transparent background, and ${reason}. Send a PNG or WebP with transparency, or use Seedream 5.5.`,
    };
  };

export const byteplusMediaRules: readonly InputMediaRule[] = [
  {
    modelIds: ['bytedance/seedance-2.6', 'bytedance/seedance-2.5', 'bytedance/seedance-2.5-flash'],
    source: videoSource,
    image: frame,
    video: { ...clip, maxPixels: 8_847_360, ...upTo(30) },
    audio: { ...sound, ...upTo(30) },
  },
  {
    modelIds: ['bytedance/seedance-2.6'],
    operations: ['video-edit'],
    paths: ['sourceVideo'],
    source: videoSource,
    video: { minSeconds: 4 },
  },
  {
    modelIds: [
      'bytedance/seedance-2.0',
      'bytedance/seedance-2.0-fast',
      'bytedance/seedance-2.0-mini',
    ],
    source: videoSource,
    image: frame,
    video: { ...clip, maxPixels: 8_295_044, ...upTo(15) },
    audio: { ...sound, ...upTo(15) },
  },
  {
    modelIds: ['bytedance/seedance-1.0-pro', 'bytedance/seedance-1.0-pro-fast'],
    operations: ['image-to-video'],
    source: videoSource,
    image: { ...frame, ratio: [0.4, 2.5] },
  },
  {
    modelIds: ['bytedance/seed-audio-1.5'],
    source: { url: 'https://docs.byteplus.com/en/docs/ModelArk/generate-audio-api', checkedAt },
    image: { maxBytes: 10 * megabyte, minSide: 300, maxSide: 6000, ratio: [0.4, 2.5] },
    audio: { ...sound, minSeconds: 2, maxSeconds: 30 },
  },
  {
    modelIds: ['5.5', '5.0-pro', '5.0-flash', '5.0-lite', '4.5', '4.0'].map(
      (version) => `bytedance/seedream-${version}`,
    ),
    operations: ['image-edit'],
    source: { url: `${docs}/image-generation-api`, checkedAt },
    image: {
      maxBytes: 30 * megabyte,
      minSide: 15,
      maxPixels: 36_000_000,
      ratio: [1 / 16, 16],
    },
  },
  {
    modelIds: ['bytedance/seedream-5.0-pro', 'bytedance/seedream-5.0-flash'],
    operations: ['image-edit'],
    source: {
      url: `${docs}/image-generation-api`,
      checkedAt,
      note: 'For background "transparent": "Input image requirements: Alpha channel required".',
    },
    // A quote sees only the name of an uploaded file. Here every file has its type.
    check: needsAlpha('BytePlus'),
  },
];
