import type { InputMediaRule } from '../input-media-rules.js';
import { pngMask } from './png-mask.js';

const source = {
  url: 'https://ai.google.dev/gemini-api/docs/omni#limitations',
  checkedAt: '2026-12-23',
};
const omni12 = 'google/gemini-omni-1.2-flash';
/** Google sends requests for 1.1 to 1.2. */
const omni = [omni12, 'google/gemini-omni-1.1-flash'];

export const googleMediaRules: readonly InputMediaRule[] = [
  { modelIds: [omni12], paths: ['references'], source, video: { maxSeconds: 3 } },
  {
    modelIds: omni,
    operations: ['video-edit'],
    paths: ['sourceVideo'],
    source,
    video: { maxSeconds: 15 },
  },
  {
    modelIds: omni,
    operations: ['video-extend'],
    paths: ['sourceVideo'],
    source: { ...source, note: 'The result has at most 30 seconds, and at least 3 are new.' },
    video: { maxSeconds: 27 },
    check: (manifest, { duration }) => {
      const seconds = manifest.find(({ path }) => path === 'sourceVideo')?.durationSeconds;
      // Encoders often add a frame or some padding.
      const longest = Math.floor(30.2 - (seconds ?? 0));
      return seconds && typeof duration === 'number' && duration > longest
        ? {
            path: 'sourceVideo',
            message: `Google makes videos of at most 30 seconds, and the source video counts too. It has ${seconds.toFixed(1)} seconds. Set duration to ${longest} or less.`,
          }
        : undefined;
    },
  },
  {
    modelIds: ['google/nano-banana-3'],
    operations: ['image-edit'],
    source: {
      url: 'https://ai.google.dev/gemini-api/docs/image-generation#hard-mask-editing',
      checkedAt: '2026-12-23',
      note: 'The mask is a binary PNG of the same size as the image. White may change.',
    },
    check: pngMask('Google'),
  },
  {
    modelIds: ['google/nano-banana-3'],
    operations: ['image-upscale'],
    source: {
      url: 'https://ai.google.dev/gemini-api/docs/image-generation#direct-upsampling-rules',
      checkedAt: '2026-12-23',
      note: '8K needs more than 2,048 patches of 32x32 px or a long side of at least 4,096 px. Others get a 400.',
    },
    check: (manifest, { resolution }) => {
      const small = manifest.find(
        ({ width, height }) =>
          width &&
          height &&
          Math.ceil(width / 32) * Math.ceil(height / 32) <= 2048 &&
          Math.max(width, height) < 4096,
      );
      return small && resolution?.toUpperCase() === '8K'
        ? {
            path: small.path,
            message: `Google upscales to 8K with Nano Banana 3 only from more than about 2 megapixels, or from a long side of at least 4,096 pixels. This image is ${small.width}x${small.height}. Upscale it to 2K first.`,
          }
        : undefined;
    },
  },
];
