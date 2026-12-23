import type { InputMediaRule } from '../input-media-rules.js';
import { megabyte } from '../units.js';
import { pngMask } from './png-mask.js';

const checkedAt = '2026-12-23';
const page = (model: string, note: string) => ({
  url: `https://fal.ai/models/${model}/reference-to-video/llms.txt`,
  checkedAt,
  note,
});
const schema = (endpoint: string, note: string) => ({
  url: `https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=${endpoint}`,
  checkedAt,
  note,
});
const upTo = (megabytes: number) => ({ maxBytes: megabytes * megabyte });
const audioFile = upTo(15);
/** MOV and MP4 are one family of files, so MOV passes where fal names only MP4. */
const clip = { mediaTypes: ['video/mp4', 'video/quicktime'] };
const sound = { mediaTypes: ['audio/mpeg', 'audio/wav'] };
const wide = [0.4, 2.5] as const;
/** The same limit for one file and for all of them together. */
const together = (minSeconds: number, maxSeconds: number) => ({
  minSeconds,
  maxSeconds,
  totalSeconds: maxSeconds,
});

const h3 = ['minimax/h3', 'minimax/h3-max', 'fal/h3-max-turbo'];
const seedance20 = [
  'bytedance/seedance-2.0',
  'bytedance/seedance-2.0-fast',
  'bytedance/seedance-2.0-mini',
];
const seedance25 = [
  'bytedance/seedance-2.5',
  'bytedance/seedance-2.5-flash',
  'bytedance/seedance-2.6',
];
const seedanceClip = { ...clip, minSide: 300, maxSide: 6000, ratio: wide };
const seedanceSound = { ...sound, ...audioFile, ...together(1.8, 30.2) };
const seedAudio = ['bytedance/seed-audio-1.5'];

/** The pages allow 0.05 seconds more. Every limit on a video already forgives 0.2. */
const klingClips = (model: string, endpoint: string, most: number): InputMediaRule => ({
  modelIds: [model],
  operations: ['reference-to-video', 'video-edit'],
  source: schema(
    endpoint,
    `Each video has 3 to ${most} seconds, and the source, reference and element videos ${most} in total. 700 to 4,553 px per side, ratio 0.4 to 2.5.`,
  ),
  video: { minSide: 700, maxSide: 4553, ratio: wide, ...together(3, most) },
});

export const falMediaRules: readonly InputMediaRule[] = [
  {
    modelIds: ['google/nano-banana-3'],
    operations: ['image-edit'],
    source: schema(
      'google/nano-banana-3/edit',
      'mask_url: "lossless binary PNG mask matching the EXIF-oriented dimensions of image_urls[0]". The GPT Image pages name no format and no size.',
    ),
    check(manifest, args) {
      const issue = pngMask('fal')(manifest, args);
      if (issue) return issue;
      const mask = manifest.find(({ path }) => path === 'mask');
      const image = manifest.find(({ path }) => path === 'references[0].asset');
      if (!mask?.width || !mask.height || !image?.width || !image.height) return undefined;
      // A photo can be stored on its side, so swapped sides pass.
      const same =
        (mask.width === image.width && mask.height === image.height) ||
        (mask.width === image.height && mask.height === image.width);
      return same
        ? undefined
        : {
            path: 'mask',
            message: `fal needs a mask of the same size as the first image. input.mask is ${mask.width}x${mask.height} and that image is ${image.width}x${image.height}.`,
          };
    },
  },
  {
    modelIds: ['google/nano-banana-pro'],
    operations: ['image-edit'],
    source: {
      url: 'https://fal.ai/models/fal-ai/nano-banana-pro/edit/llms.txt',
      checkedAt,
      note: 'Images of more than 89,478,485 pixels are refused as "image_too_large".',
    },
    image: { maxPixels: 89_478_485 },
  },
  {
    modelIds: ['bytedance/seedream-5.0-pro', 'bytedance/seedream-5.0-flash'],
    operations: ['image-edit'],
    source: schema(
      'bytedance/seedream/v5/pro/edit',
      'background: "Use `transparent` with exactly one alpha-channel reference". The same on Flash. Seedream 5.5 does not ask for it.',
    ),
    check(manifest, { background }) {
      const opaque = manifest.find(
        ({ mediaType, hasAlpha }) => mediaType === 'image/jpeg' || hasAlpha === false,
      );
      return opaque && background === 'transparent'
        ? {
            path: opaque.path,
            message: `fal needs an image that already has transparency for a transparent background, and input.${opaque.path} has none. Send a PNG or WebP with transparency, or use Seedream 5.5.`,
          }
        : undefined;
    },
  },
  {
    modelIds: ['fal/qwen-image-3'],
    operations: ['image-edit'],
    source: schema(
      'alibaba/qwen-image-3/edit',
      'Up to 10 MB each. The page also gives 384 to 2,048 px per side, which the maker calls a recommendation.',
    ),
    image: upTo(10),
  },
  {
    modelIds: ['minimax/h3-image', 'minimax/h3-image-highspeed'],
    operations: ['image-edit'],
    source: schema('minimax/h3-image/edit', '"Each side must be 128 to 8192 pixels."'),
    image: { minSide: 128, maxSide: 8192 },
  },
  {
    modelIds: ['bfl/flux-3-image'],
    operations: ['image-edit'],
    source: schema(
      'blackforestlabs/flux-3/edit-image',
      'At least 256 px per side. Larger images are made smaller. Klein names no limit.',
    ),
    image: { minSide: 256 },
  },
  {
    modelIds: [
      'kling/kling-4.0',
      'kling/kling-4.0-flash',
      'kling/kling-4.5-preview',
      'kling/kling-image-4.0',
    ],
    source: schema(
      'kling/v4/image-to-video',
      'Every image field of Kling has these limits: up to 30 MB, at least 300 px per side, ratio 0.4 to 2.5.',
    ),
    image: { ...upTo(30), minSide: 300, ratio: wide },
  },
  {
    modelIds: ['kling/kling-4.0', 'kling/kling-4.0-flash'],
    operations: ['reference-to-video', 'video-edit'],
    paths: ['elements'],
    source: schema('kling/v4/reference-to-video', 'elements[].video_url has 3 to 8 seconds.'),
    video: { minSeconds: 3, maxSeconds: 8 },
  },
  klingClips('kling/kling-4.0', 'kling/v4/video-to-video/edit', 30),
  klingClips('kling/kling-4.0-flash', 'kling/v4/flash/video-to-video', 20),
  {
    modelIds: ['alibaba/happy-horse-1.1'],
    operations: ['image-to-video'],
    source: schema(
      'alibaba/happy-horse/v1.1/image-to-video',
      'At least 300 px per side, ratio 1:2.5 to 2.5:1, up to 20 MB.',
    ),
    image: { ...upTo(20), minSide: 300, ratio: wide },
  },
  {
    modelIds: ['alibaba/happy-horse-1.1'],
    operations: ['reference-to-video'],
    source: schema(
      'alibaba/happy-horse/v1.1/reference-to-video',
      'The shortest side has at least 400 px, up to 20 MB.',
    ),
    image: { ...upTo(20), minSide: 400 },
  },
  {
    modelIds: ['alibaba/happy-wan'],
    operations: ['reference-to-video'],
    source: schema(
      'alibaba/happy-wan/reference-to-video',
      'Videos have 2 to 45 seconds each and 45 in total. Frame rates are not measured here.',
    ),
    video: together(2, 45),
  },
  {
    modelIds: ['alibaba/happy-wan'],
    operations: ['video-edit', 'video-extend'],
    source: schema(
      'alibaba/happy-wan/edit-video',
      '"Video 1 is video_url; these continue from Video 2. All clips together must total at most 45 seconds." The same to extend.',
    ),
    video: { totalSeconds: 45 },
  },
  {
    modelIds: ['alibaba/happy-wan'],
    operations: ['reference-to-video', 'video-edit'],
    source: schema(
      'alibaba/happy-wan/reference-to-video',
      'Audio is WAV or MP3, 2 to 45 seconds and up to 15 MB each, 45 seconds in total. The same to edit.',
    ),
    audio: { ...sound, ...audioFile, ...together(2, 45) },
  },
  {
    modelIds: ['google/gemini-omni-1.1-flash'],
    operations: ['reference-to-video'],
    source: schema(
      'google/gemini-omni-flash/v1.1/reference-to-video',
      '"Each video must be at most ten seconds long." To edit, no limit is given.',
    ),
    video: { maxSeconds: 10 },
  },
  {
    modelIds: ['google/gemini-omni-1.2-flash'],
    operations: ['reference-to-video', 'video-edit'],
    source: schema(
      'google/gemini-omni-flash/v1.2/edit',
      '"Must be at most 15 seconds long", also for each reference. To extend, "any length is accepted".',
    ),
    video: { maxSeconds: 15 },
  },
  {
    modelIds: ['bfl/flux-3-video'],
    operations: ['video-edit', 'video-extend'],
    source: schema(
      'blackforestlabs/flux-3/edit-video',
      '"MP4, under 50 MB and under 15 seconds", also to extend.',
    ),
    video: { ...clip, ...upTo(50), maxSeconds: 15 },
  },
  {
    modelIds: ['meta/muse-video-2'],
    operations: ['video-edit'],
    source: schema(
      'meta/muse-video-2/video-to-video',
      '"Each must be at least 4 seconds and all together at most 30 seconds", with the source as the first.',
    ),
    video: { minSeconds: 4, totalSeconds: 30 },
  },
  {
    modelIds: ['meta/muse-video-2'],
    operations: ['video-extend'],
    source: schema(
      'meta/muse-video-2/continue-video',
      '"At least 4 seconds long. Only its last 30 seconds are sent."',
    ),
    video: { minSeconds: 4 },
  },
  {
    modelIds: seedAudio,
    operations: [
      'text-to-audio',
      'text-to-speech',
      'voice-cloning',
      'image-to-audio',
      'video-dubbing',
    ],
    source: schema(
      'bytedance/seed-audio-1.5/text-to-audio',
      'Audio is WAV or MP3 of 2 to 30 seconds, up to 15 MB, also to dub. An image has 300 to 6,000 px per side, ratio 0.4 to 2.5, up to 10 MB.',
    ),
    image: { ...upTo(10), minSide: 300, maxSide: 6000, ratio: wide },
    audio: { ...sound, ...audioFile, minSeconds: 2, maxSeconds: 30 },
  },
  {
    modelIds: seedAudio,
    operations: ['audio-separation'],
    source: schema(
      'bytedance/seed-audio-1.5/stem-separation',
      'WAV or MP3, 2 to 360 seconds, up to 90 MB.',
    ),
    audio: { ...sound, ...upTo(90), minSeconds: 2, maxSeconds: 360 },
  },
  {
    modelIds: seedAudio,
    operations: ['video-dubbing', 'video-translation'],
    source: schema(
      'bytedance/seed-audio-1.5/video-dubbing',
      'MP4 or MOV, 4 to 360 seconds, ratio 0.4 to 2.5, 172,800 to 2,086,876 pixels. The same to translate.',
    ),
    video: {
      ...clip,
      minSeconds: 4,
      maxSeconds: 360,
      ratio: wide,
      minPixels: 172_800,
      maxPixels: 2_086_876,
    },
  },
  {
    modelIds: ['xai/grok-imagine-video'],
    operations: ['video-edit'],
    source: schema(
      'xai/grok-imagine-video/edit-video',
      'video_url: "The video will be resized to a maximum area of 854x480 pixels and truncated to 8 seconds."',
    ),
    check(manifest) {
      const seconds = manifest.find(({ path }) => path === 'sourceVideo')?.durationSeconds ?? 0;
      // A clip that was cut to 8 seconds can measure a few frames more.
      if (seconds <= 8.2) return undefined;
      return {
        path: 'sourceVideo',
        message: `fal cuts the video after 8 seconds when it edits with this model. input.sourceVideo has ${Number(seconds.toFixed(1))} seconds. Send a shorter video, or choose another route.`,
      };
    },
  },
  {
    modelIds: ['xai/grok-imagine-video'],
    operations: ['video-extend'],
    source: schema(
      'xai/grok-imagine-video/extend-video',
      '"Must be MP4 format (H.264, H.265, or AV1 codec), 2-15 seconds long."',
    ),
    video: { ...clip, minSeconds: 2, maxSeconds: 15 },
  },
  {
    modelIds: [...seedance20, ...seedance25],
    source: schema('bytedance/seedance-2.6/image-to-video', 'Frames and references: "Max 30 MB."'),
    image: upTo(30),
  },
  {
    modelIds: seedance20,
    operations: ['reference-to-video'],
    source: page(
      'bytedance/seedance-2.0',
      'Videos are MP4 or MOV of 2 to 15 seconds and up to 50 MB in total. Audio is MP3 or WAV, up to 15 seconds in total and 15 MB per file. The same on all three models and in the US.',
    ),
    // The page says "~480p (640x640)" to "~720p (834x1112)". The model itself takes far larger
    // videos, so only what is smaller than any 480p is refused.
    video: { ...clip, totalSeconds: 15, minPixels: 640 * 480 },
    audio: { ...sound, ...audioFile, totalSeconds: 15 },
    check(manifest) {
      const clips = manifest.filter(({ type }) => type === 'video');
      const megabytes = clips.reduce((sum, { byteLength }) => sum + byteLength, 0) / megabyte;
      if (megabytes > 50)
        return {
          path: clips[0]!.path,
          message: `fal takes at most 50 MB of reference video in total for this model. These files have ${Number(megabytes.toFixed(1))} MB in total. Send smaller files.`,
        };
      // The 2 seconds are for all videos together, so one of them may be shorter.
      const total = clips.reduce((sum, clip) => sum + (clip.durationSeconds ?? Infinity), 0);
      // An encoder can leave out a frame or two.
      if (!clips.length || total >= 1.9) return undefined;
      return {
        path: clips[0]!.path,
        message: `fal needs at least 2 seconds of reference video in total for this model. These files have ${Number(total.toFixed(1))} seconds in total. Send a longer video.`,
      };
    },
  },
  {
    modelIds: seedance25,
    operations: ['reference-to-video'],
    source: page(
      'bytedance/seedance-2.5',
      'Each video (MP4 or MOV) and audio file (MP3 or WAV) has 1.8 to 30.2 seconds, and each kind 30.2 in total. Videos have 300 to 6,000 px per side, ratio 0.4 to 2.5. Audio has up to 15 MB. The same on all three models.',
    ),
    video: { ...seedanceClip, ...together(1.8, 30.2) },
    audio: seedanceSound,
  },
  {
    modelIds: ['bytedance/seedance-2.6'],
    operations: ['video-edit'],
    source: page('bytedance/seedance-2.6', 'The same endpoint edits, with the source as a video.'),
    video: { ...seedanceClip, ...together(1.8, 30.2) },
    audio: seedanceSound,
  },
  {
    modelIds: ['bytedance/seedance-2.6'],
    operations: ['video-extend'],
    paths: ['references'],
    source: page('bytedance/seedance-2.6', 'The same endpoint extends.'),
    video: { ...seedanceClip, ...together(1.8, 30.2) },
    audio: seedanceSound,
  },
  {
    modelIds: ['bytedance/seedance-2.6'],
    operations: ['video-extend'],
    paths: ['sourceVideo'],
    source: page(
      'bytedance/seedance-2.6',
      '"An extension with a single video accepts up to 120 seconds; only its last 30.2 seconds are sent to the model."',
    ),
    video: { ...seedanceClip, minSeconds: 1.8, maxSeconds: 120 },
  },
  {
    modelIds: h3,
    operations: ['reference-to-video'],
    paths: ['references'],
    source: page(
      'minimax/h3',
      '2 to 15 seconds each and 15 in total, for video and for audio. The same on H3 Max and H3 Max Turbo.',
    ),
    video: { minSeconds: 2, maxSeconds: 15, totalSeconds: 15 },
    audio: { minSeconds: 2, maxSeconds: 15, totalSeconds: 15 },
  },
  {
    modelIds: h3,
    paths: ['targetAudio'],
    source: page(
      'minimax/h3',
      'At least 2 seconds and up to 15 MB, on every H3 endpoint that takes it. A longer one is trimmed to the length of the video.',
    ),
    audio: { ...audioFile, minSeconds: 2 },
  },
  {
    modelIds: ['alibaba/wan-3.0', 'alibaba/wan-3.0-prime'],
    operations: ['reference-to-video'],
    source: page(
      'alibaba/wan-3.0',
      'At most 15 seconds in total, for video and for audio. The same on Prime.',
    ),
    video: { totalSeconds: 15 },
    audio: { totalSeconds: 15 },
  },
];
