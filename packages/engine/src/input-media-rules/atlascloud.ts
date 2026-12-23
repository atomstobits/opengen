import { firstReferenceShape, nearestShape } from '../image-shape.js';
import type { InputMediaRule } from '../input-media-rules.js';
import { megabyte } from '../units.js';
import { needsAlpha } from './byteplus.js';
import { pngMask } from './png-mask.js';

const checkedAt = '2026-12-23';
const source = (page: string, note: string) => ({
  url: `https://static.atlascloud.ai/model/${page}`,
  checkedAt,
  note,
});
const schema = (model: string, note: string) => source(`schema/${model}.json`, note);
const readme = (model: string, note: string) => source(`readme/${model}.md`, note);
const omni11 = 'google/gemini-omni-1.1-flash';
const omni12 = 'google/gemini-omni-1.2-flash';
const kling = 'kling/kling-4.0';
const klingFlash = 'kling/kling-4.0-flash';
const seedance20 = [
  'bytedance/seedance-2.0',
  'bytedance/seedance-2.0-fast',
  'bytedance/seedance-2.0-mini',
];
const seedance25 = ['bytedance/seedance-2.5', 'bytedance/seedance-2.5-flash'];
const happyWan = ['alibaba/happy-wan', 'alibaba/happy-wan-prime'];

const mp4 = ['video/mp4'];
const mp4OrMov = { mediaTypes: ['video/mp4', 'video/quicktime'] };
/** Audio references, for every model that names a limit. */
const sound = { mediaTypes: ['audio/wav', 'audio/mpeg'], maxBytes: 15 * megabyte };
const twoToFive = [0.4, 2.5] as const;
const klingPicture = {
  mediaTypes: ['image/jpeg', 'image/png'],
  maxBytes: 30 * megabyte,
  minSide: 300,
  ratio: twoToFive,
};
const klingClip = { ...mp4OrMov, minSide: 700, maxSide: 4553 };
/** The pages say "<= 8:1", for wide and for tall files. */
const wanPicture = { minSide: 240, maxSide: 8000, ratio: [1 / 8, 8] } as const;
const wanClip = { ...mp4OrMov, minSide: 240, maxSide: 4096 };
const h3File = { minSide: 256, maxSide: 5760, ratio: twoToFive };
/**
 * The pages give at least 409,600 pixels and also "480p", which 852x480 is with fewer. BytePlus,
 * which makes the model, takes 407,696:
 * https://docs.byteplus.com/en/docs/modelark/create-video-generation-task-api
 */
const seedanceClip = { ...mp4OrMov, minPixels: 407_696, ratio: twoToFive };

const seconds = (minSeconds: number, maxSeconds: number) => ({ minSeconds, maxSeconds });
/** The same limit for one clip and for all of them together. */
const together = (minSeconds: number, maxSeconds: number) => ({
  ...seconds(minSeconds, maxSeconds),
  totalSeconds: maxSeconds,
});

const sameSizeMask: NonNullable<InputMediaRule['check']> = (manifest) => {
  const mask = manifest.find(({ path }) => path === 'mask');
  const image = manifest.find(({ path }) => path === 'references[0].asset');
  if (!mask?.width || !mask.height || !image?.width || !image.height) return undefined;
  // A phone photo can be stored on its side, so swapped sides pass.
  const sides = ({ width = 0, height = 0 }) => [width, height].sort((a, b) => a - b).join('x');
  return sides(mask) === sides(image)
    ? undefined
    : {
        path: 'mask',
        message: `Atlas Cloud needs a mask of the same size as the first image. input.mask is ${mask.width}x${mask.height} and that image is ${image.width}x${image.height}.`,
      };
};

export const atlascloudMediaRules: readonly InputMediaRule[] = [
  {
    modelIds: [omni11, omni12],
    source: schema(
      'google-gemini-omni-1.2-flash-video-edit',
      'Images have up to 20 MB and videos are MP4, in every operation and also for 1.1.',
    ),
    image: { maxBytes: 20 * megabyte },
    video: { mediaTypes: mp4 },
  },
  {
    modelIds: [omni11, omni12],
    operations: ['reference-to-video'],
    paths: ['references'],
    source: schema(
      'google-gemini-omni-1.2-flash-reference-to-video',
      'Each clip has up to 3 seconds, also for 1.1.',
    ),
    video: { maxSeconds: 3 },
  },
  {
    modelIds: [omni11],
    operations: ['video-edit', 'video-extend'],
    paths: ['sourceVideo'],
    source: schema('google-gemini-omni-1.1-flash-video-edit', 'Up to 10 seconds, also to extend.'),
    video: { maxSeconds: 10 },
  },
  {
    modelIds: [omni12],
    operations: ['video-edit'],
    paths: ['sourceVideo'],
    source: schema(
      'google-gemini-omni-1.2-flash-video-edit',
      '3 to 15 seconds. No limit is given to extend.',
    ),
    video: seconds(3, 15),
  },
  {
    modelIds: ['xai/grok-imagine-video'],
    operations: ['video-edit'],
    paths: ['sourceVideo'],
    source: schema('xai-grok-imagine-video-edit-video', 'An MP4 file of up to 8.7 seconds.'),
    video: { mediaTypes: mp4, maxSeconds: 8.7 },
  },
  {
    modelIds: ['xai/grok-imagine-video'],
    operations: ['video-extend'],
    paths: ['sourceVideo'],
    source: schema('xai-grok-imagine-video-extend-video', 'An MP4 file of 2 to 15 seconds.'),
    video: { mediaTypes: mp4, ...seconds(2, 15) },
  },
  {
    modelIds: ['xai/grok-imagine-video-1.5-lite'],
    operations: ['image-to-video'],
    source: readme(
      'xai-grok-imagine-video-1.5-lite-image-to-video',
      'Up to 20 MB, also on Developer. The pages of Grok 1.5 give no limit.',
    ),
    image: { maxBytes: 20 * megabyte },
  },
  {
    modelIds: ['bfl/flux-3-video'],
    operations: ['video-edit', 'video-extend'],
    paths: ['sourceVideo'],
    source: schema(
      'black-forest-labs-flux-3-edit-video',
      'An MP4 file of up to 15 seconds and 50 MB, also to extend.',
    ),
    video: { mediaTypes: mp4, maxSeconds: 15, maxBytes: 50 * megabyte },
  },
  {
    modelIds: [kling, klingFlash],
    operations: ['image-to-video'],
    // The pages give no limits for the last frame, the middle frames and reference images.
    paths: ['firstFrame'],
    source: schema('kwaivgi-kling-v4.0-image-to-video', 'The same for Flash.'),
    image: klingPicture,
  },
  {
    modelIds: [kling],
    operations: ['reference-to-video'],
    paths: ['references'],
    source: schema(
      'kwaivgi-kling-v4.0-reference-to-video',
      'MP4 or MOV, 700 to 4553 px, 3 to 30 seconds each and 30 in total.',
    ),
    video: { ...klingClip, ...together(3, 30) },
  },
  {
    modelIds: [klingFlash],
    operations: ['reference-to-video'],
    paths: ['references'],
    source: schema(
      'kwaivgi-kling-v4.0-flash-reference-to-video',
      'MP4 or MOV, 700 to 4553 px, 3 to 20 seconds each and 20 in total.',
    ),
    video: { ...klingClip, ...together(3, 20) },
  },
  {
    modelIds: [kling],
    operations: ['video-edit'],
    paths: ['references'],
    source: schema(
      'kwaivgi-kling-v4.0-video-edit',
      '3 to 30 seconds in total. No limit is given for each clip.',
    ),
    video: { totalSeconds: 30 },
  },
  {
    modelIds: [klingFlash],
    operations: ['video-edit'],
    paths: ['references'],
    source: readme(
      'kwaivgi-kling-v4.0-flash-video-edit',
      'MP4 or MOV, 700 to 4553 px, 3 to 20 seconds each and 20 in total.',
    ),
    video: { ...klingClip, ...together(3, 20) },
  },
  {
    modelIds: [kling],
    operations: ['video-edit'],
    paths: ['sourceVideo'],
    source: schema('kwaivgi-kling-v4.0-video-edit', 'MP4 or MOV, 700 to 4553 px, 3 to 30 seconds.'),
    video: { ...klingClip, ...seconds(3, 30) },
  },
  {
    modelIds: [klingFlash],
    operations: ['video-edit'],
    paths: ['sourceVideo'],
    source: schema(
      'kwaivgi-kling-v4.0-flash-video-edit',
      'MP4 or MOV, 700 to 4553 px, 3 to 20 seconds.',
    ),
    video: { ...klingClip, ...seconds(3, 20) },
  },
  {
    modelIds: [kling, klingFlash],
    operations: ['reference-to-video', 'video-edit'],
    paths: ['elements'],
    source: schema(
      'kwaivgi-kling-v4.0-reference-to-video',
      'refer_videos have 3 to 8 seconds, also to edit and on Flash.',
    ),
    video: seconds(3, 8),
  },
  {
    modelIds: [...seedance20, ...seedance25],
    source: schema(
      'bytedance-seedance-2.5-image-to-video',
      'Frames and reference images: 300 to 6000 px and up to 30 MB, on every model and in the US. The ratio of 0.4 to 2.5 is checked for all suppliers.',
    ),
    image: { maxBytes: 30 * megabyte, minSide: 300, maxSide: 6000 },
  },
  {
    modelIds: seedance20,
    operations: ['reference-to-video'],
    paths: ['references'],
    source: schema(
      'bytedance-seedance-2.0-reference-to-video',
      'MP4 or MOV up to 1080p and 50 MB, 2 to 15 seconds each and 15 in total, on all three models and in the US.',
    ),
    // The page gives 2,086,876 pixels, but a 1080p clip often has 1920x1088.
    video: {
      ...seedanceClip,
      maxPixels: 1920 * 1088,
      maxBytes: 50 * megabyte,
      ...together(2, 15),
    },
    audio: { ...sound, ...together(2, 15) },
  },
  {
    modelIds: seedance25,
    source: schema(
      'bytedance-seedance-2.5-reference-to-video',
      'MP4 or MOV, 480p to 4K. The same endpoint edits and extends, also for Flash and in the US.',
    ),
    // The page gives 8,295,044 pixels, but BytePlus takes the 4096x2160 of cinema 4K too.
    video: { ...seedanceClip, maxPixels: 4096 * 2160 },
    audio: sound,
  },
  {
    modelIds: seedance25,
    operations: ['reference-to-video'],
    paths: ['references'],
    source: schema(
      'bytedance-seedance-2.5-reference-to-video',
      '2 to 30 seconds each and 30 in total, also for Flash and in the US.',
    ),
    video: together(2, 30),
    audio: together(2, 30),
  },
  {
    modelIds: seedance25,
    operations: ['video-edit', 'video-extend'],
    paths: ['references'],
    source: schema(
      'bytedance-seedance-2.5-reference-to-video',
      'The same endpoint edits and extends, with the same limits for reference audio.',
    ),
    audio: together(2, 30),
  },
  {
    modelIds: seedance25,
    operations: ['video-edit'],
    paths: ['sourceVideo'],
    source: schema(
      'bytedance-seedance-2.5-reference-to-video',
      'The edited clip must have 4 to 30 seconds, also for Flash and in the US.',
    ),
    video: seconds(4, 30),
  },
  {
    modelIds: seedance25,
    operations: ['video-extend'],
    paths: ['sourceVideo'],
    source: schema(
      'bytedance-seedance-2.5-reference-to-video',
      '2 to 30 seconds, also for Flash and in the US.',
    ),
    video: seconds(2, 30),
  },
  {
    modelIds: ['bytedance/seedance-1.0-pro', 'bytedance/seedance-1.0-pro-fast'],
    operations: ['image-to-video'],
    source: schema(
      'bytedance-seedance-v1-pro-fast-image-to-video',
      'Up to 10 MB, also for both frames of Pro. JPEG and PNG are named only as examples. The page asks for at least 300*300 px, but its own example has 200*200.',
    ),
    image: { maxBytes: 10 * megabyte },
  },
  {
    modelIds: ['minimax/h3'],
    operations: ['reference-to-video'],
    source: schema(
      'minimax-h3-developer-reference-to-video',
      'MP4 or MOV, and WAV or MP3, on every deployment.',
    ),
    video: mp4OrMov,
    audio: { mediaTypes: sound.mediaTypes },
  },
  {
    modelIds: ['minimax/h3', 'minimax/h3-max'],
    operations: ['reference-to-video'],
    // The page of the Developer deployment gives no size and no length.
    deploymentIds: ['atlascloud-undisclosed'],
    paths: ['references'],
    source: readme(
      'minimax-h3-reference-to-video',
      'Clips and audio have 2 to 15 seconds each and 15 in total. The same for H3 Max.',
    ),
    image: { ...h3File, maxBytes: 30 * megabyte },
    video: { ...h3File, ...mp4OrMov, maxBytes: 50 * megabyte, ...together(2, 15) },
    audio: { ...sound, ...together(2, 15) },
  },
  {
    modelIds: ['alibaba/happy-horse-1.1'],
    operations: ['image-to-video'],
    source: schema('alibaba-happyhorse-1.1-image-to-video', 'At least 300 px, up to 20 MB.'),
    image: { maxBytes: 20 * megabyte, minSide: 300, ratio: twoToFive },
  },
  {
    modelIds: ['alibaba/happy-horse-1.1'],
    operations: ['reference-to-video'],
    source: schema('alibaba-happyhorse-1.1-reference-to-video', 'At least 400 px, up to 20 MB.'),
    image: { maxBytes: 20 * megabyte, minSide: 400 },
  },
  {
    modelIds: ['alibaba/wan-3.0', 'alibaba/wan-3.0-prime'],
    source: readme(
      'alibaba-wan-3.0-reference-to-video',
      'Frames have the same limits, also for Prime. No ratio is given for clips.',
    ),
    image: { ...wanPicture, maxBytes: 20 * megabyte },
    video: wanClip,
    audio: sound,
  },
  {
    modelIds: happyWan,
    source: schema(
      'alibaba-happywan-video-edit',
      'The same in every operation, for frames and references, also for Prime.',
    ),
    image: { ...wanPicture, maxBytes: 30 * megabyte },
    video: { ...wanClip, ratio: wanPicture.ratio },
    audio: sound,
  },
  {
    modelIds: ['alibaba/wan-3.0', 'alibaba/wan-3.0-prime'],
    operations: ['reference-to-video'],
    paths: ['references'],
    source: readme(
      'alibaba-wan-3.0-reference-to-video',
      '1 to 15 seconds each and 15 in total, for video and for audio. The same for Prime.',
    ),
    video: together(1, 15),
    audio: together(1, 15),
  },
  {
    modelIds: happyWan,
    operations: ['reference-to-video'],
    paths: ['references'],
    source: schema(
      'alibaba-happywan-reference-to-video',
      '2 to 45 seconds each and 45 in total, also for Prime.',
    ),
    video: together(2, 45),
    audio: together(2, 45),
  },
  {
    modelIds: happyWan,
    operations: ['video-edit', 'video-extend'],
    source: schema(
      'alibaba-happywan-video-edit',
      'The source has 2 to 45 seconds, also to extend. Audio has 45 seconds in total.',
    ),
    video: seconds(2, 45),
    audio: together(2, 45),
  },
  {
    modelIds: ['minimax/h3-image', 'minimax/h3-image-highspeed'],
    operations: ['image-edit'],
    source: schema('minimax-h3-image-edit', 'The same on Developer and for Highspeed.'),
    image: { maxBytes: 64 * megabyte, minSide: 128, maxSide: 8192, ratio: [1 / 4, 4] },
  },
  {
    modelIds: ['minimax/h3-image'],
    operations: ['image-edit'],
    deploymentIds: ['atlascloud-developer-undisclosed'],
    source: readme(
      'minimax-h3-image-developer-edit',
      'With size "auto" the first image must be between 1:3 and 3:1. The standard one has no such limit.',
    ),
    check: (manifest, { aspectRatio, size }) => {
      const shape = firstReferenceShape(manifest);
      return !size &&
        (aspectRatio === 'source' || aspectRatio === 'auto') &&
        shape &&
        (shape > 3 || shape < 1 / 3)
        ? {
            path: 'references[0].asset',
            message:
              'Atlas Cloud can follow the shape of the first image only between 1:3 and 3:1 with this model. Set a size or another aspectRatio, or crop the image.',
          }
        : undefined;
    },
  },
  {
    modelIds: ['bfl/flux-3-image'],
    operations: ['image-edit'],
    source: schema('black-forest-labs-flux-3-edit', 'Larger images are made smaller, not refused.'),
    image: { minSide: 256 },
  },
  {
    modelIds: ['kling/kling-image-4.0'],
    operations: ['image-edit'],
    source: schema('kwaivgi-kling-image-v4.0-text-to-image', 'reference_images'),
    image: klingPicture,
  },
  {
    modelIds: ['google/nano-banana-3', 'google/nano-banana-2.1'],
    operations: ['image-edit'],
    paths: ['references'],
    source: schema(
      'google-nano-banana-3-edit',
      'Up to 7 MB each, also for 2.1 and on Developer. No limit is given for the mask.',
    ),
    image: { maxBytes: 7 * megabyte },
  },
  {
    modelIds: ['google/nano-banana-3'],
    operations: ['image-edit'],
    source: schema(
      'google-nano-banana-3-edit',
      'mask_image: "Must be a PNG". The GPT Image pages name no format.',
    ),
    check: pngMask('Atlas Cloud'),
  },
  {
    modelIds: [
      'google/nano-banana-3',
      'openai/gpt-image-2.6-sunburst',
      'openai/gpt-image-2.6-flare',
      'openai/gpt-image-2.5-sunburst',
      'openai/gpt-image-2.5-flare',
    ],
    operations: ['image-edit'],
    source: schema(
      'openai-gpt-image-2.6-flare-edit',
      'mask: "must match the first source image\'s dimensions". Nano Banana 3 says the same.',
    ),
    check: sameSizeMask,
  },
  {
    modelIds: ['alibaba/qwen-image-3.0-pro'],
    operations: ['image-edit'],
    source: schema('qwen-image-3.0-pro-edit', 'Up to 10 MB each. The sides are only advice.'),
    image: { maxBytes: 10 * megabyte },
  },
  {
    modelIds: ['bytedance/seed-audio-1.5'],
    source: schema(
      'bytedance-seed-audio-1.5-text-to-audio',
      'reference_audios and reference_images',
    ),
    image: { maxBytes: 10 * megabyte, minSide: 300, maxSide: 6000, ratio: twoToFive },
    audio: { ...sound, ...seconds(2, 30) },
  },
  {
    modelIds: ['bytedance/seedream-5.5', 'bytedance/seedream-5.0-pro'],
    operations: ['image-edit'],
    source: readme('bytedance-seedream-v5.0-pro-edit', 'The same in the schema of 5.5.'),
    image: { maxBytes: 30 * megabyte, maxPixels: 6000 * 6000, ratio: [1 / 16, 16] },
  },
  {
    modelIds: ['bytedance/seedream-5.5'],
    operations: ['image-edit'],
    source: schema('bytedance-seedream-v5.5-edit', 'Width and height greater than 14 px.'),
    image: { minSide: 15 },
  },
  {
    modelIds: ['bytedance/seedream-5.0-pro', 'bytedance/seedream-5.0-flash'],
    operations: ['image-edit'],
    source: schema(
      'bytedance-seedream-v5.0-pro-edit',
      'background: "a JPEG (or any format without alpha) is rejected". The same for Flash.',
    ),
    check: needsAlpha('Atlas Cloud'),
  },
  {
    modelIds: ['google/nano-banana-3'],
    operations: ['image-upscale'],
    source: schema(
      'google-nano-banana-3-upscale',
      '8k needs more than about 2 megapixels or a long side of at least 4,096 px. A 1k image must be upscaled to 2k first.',
    ),
    image: { minSide: 16, maxSide: 16_384, maxPixels: 8192 * 8192, ratio: [1 / 8, 8] },
    check: (manifest, { resolution }) => {
      const small = manifest.find(
        ({ width, height }) =>
          width && height && width * height <= 2_000_000 && Math.max(width, height) < 4096,
      );
      return small && resolution?.toUpperCase() === '8K'
        ? {
            path: small.path,
            message: `Atlas Cloud upscales to 8K with Nano Banana 3 only from more than about 2 megapixels, or from a long side of at least 4,096 pixels. This image is ${small.width}x${small.height}. Upscale it to 2K first.`,
          }
        : undefined;
    },
  },
  {
    modelIds: ['bytedance/seedream-5.0-pro'],
    operations: ['image-edit'],
    source: schema(
      'bytedance-seedream-v5.0-pro-edit',
      'The only size at 1K is 1024*1024. 1.5K has five shapes, for the same price.',
    ),
    check: (manifest, { aspectRatio, resolution, size }) => {
      const shape = firstReferenceShape(manifest);
      return aspectRatio === 'source' &&
        !size &&
        resolution?.toUpperCase() === '1K' &&
        shape &&
        nearestShape(['1:1', '4:3', '3:4'], shape) !== '1:1'
        ? {
            path: 'references[0].asset',
            message:
              'Atlas Cloud makes only square images with Seedream 5.0 Pro at 1K, so it cannot keep the shape of this image. Set resolution to 1.5K or 2K, or choose aspectRatio 1:1.',
          }
        : undefined;
    },
  },
];
