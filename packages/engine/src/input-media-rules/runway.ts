import type { InputMediaRule } from '../input-media-rules.js';
import { megabyte } from '../units.js';

const checkedAt = '2026-12-23';
const schema = 'https://docs.dev.runwayml.com/openapi.json';
const inputs = 'https://docs.dev.runwayml.com/assets/inputs.md';

/** For Kling clips: Runway trims each to `most` seconds first, and then counts them together. */
const trimmedTotal =
  (most: number, paths: RegExp): NonNullable<InputMediaRule['check']> =>
  (manifest) => {
    const clips = manifest.filter(({ type, path }) => type === 'video' && paths.test(path));
    const total = clips.reduce((sum, clip) => sum + Math.min(clip.durationSeconds ?? 0, most), 0);
    // Encoders often add a frame or some padding to a clip.
    if (total <= most + clips.length * 0.2) return undefined;
    return {
      path: clips[0]!.path,
      message: `Runway takes at most ${most} seconds of video in total for this model. These files have ${Number(total.toFixed(1))} seconds in total.`,
    };
  };

export const runwayMediaRules: readonly InputMediaRule[] = [
  {
    modelIds: [
      'alibaba/wan-3.0',
      'alibaba/wan-3.0-prime',
      'bytedance/seedance-2.0',
      'bytedance/seedance-2.0-fast',
      'bytedance/seedance-2.0-mini',
      'bytedance/seedance-2.5',
      'bytedance/seedance-2.5-flash',
      'bytedance/seedance-2.6',
      'bytedance/seedream-5.0-pro',
      'google/gemini-omni-1.1-flash',
      'google/gemini-omni-1.2-flash',
      'google/nano-banana-2.1',
      'kling/kling-4.0',
      'kling/kling-4.0-flash',
      'kling/kling-4.5-preview',
      'microsoft/trellis-2',
      'minimax/h3',
      'minimax/h3-max',
      'openai/gpt-image-2',
      'openai/gpt-image-2.5-flare',
      'openai/gpt-image-2.5-sunburst',
      'tencent/hunyuan-3d-3.1-pro',
      'tripo/tripo-h3.1',
      'xai/grok-imagine-image-2.0',
      'xai/grok-imagine-video-1.5',
      'xai/grok-imagine-video-1.5-lite',
    ],
    source: {
      url: inputs,
      checkedAt,
      note: 'The limits for files sent by URL, as we send them. Audio is MP3, WAV, FLAC, M4A or AAC.',
    },
    image: { maxBytes: 16 * megabyte },
    video: { maxBytes: 32 * megabyte },
    audio: {
      maxBytes: 32 * megabyte,
      mediaTypes: ['audio/mpeg', 'audio/wav', 'audio/flac', 'audio/mp4'],
    },
  },
  {
    modelIds: [
      'bytedance/seedance-2.0',
      'bytedance/seedance-2.0-fast',
      'bytedance/seedance-2.0-mini',
      'bytedance/seedance-2.5',
      'bytedance/seedance-2.5-flash',
      'bytedance/seedance-2.6',
    ],
    operations: ['image-to-video'],
    source: {
      url: schema,
      checkedAt,
      note: 'With a first frame the video keeps its shape, and ratio sets only the resolution.',
    },
    check(manifest, { aspectRatio = '' }) {
      const frame = manifest.find(({ path }) => path === 'firstFrame');
      const [width, height] = aspectRatio.split(':').map(Number);
      if (!frame?.width || !frame.height || !width || !height) return undefined;
      const difference = (frame.width * height) / (frame.height * width);
      return difference > 0.95 && difference < 1.05
        ? undefined
        : {
            path: frame.path,
            message: `Runway gives the video the shape of input.firstFrame, which is ${frame.width}x${frame.height}, not ${aspectRatio}. Set aspectRatio to source, or crop the frame.`,
          };
    },
  },
  {
    modelIds: ['kling/kling-4.5-preview'],
    operations: ['image-to-video'],
    source: {
      url: inputs,
      checkedAt,
      note: 'Frames are JPG, JPEG or PNG, at least 300 px on each side, ratio 0.4 to 2.5.',
    },
    image: { mediaTypes: ['image/png', 'image/jpeg'], minSide: 300, ratio: [0.4, 2.5] },
  },
  {
    modelIds: ['kling/kling-4.0'],
    source: {
      url: inputs,
      checkedAt,
      note: 'Prompt and reference images have at least 300 px on each side, ratio 0.4 to 2.5.',
    },
    image: { minSide: 300, ratio: [0.4, 2.5] },
  },
  {
    modelIds: ['kling/kling-4.0-flash'],
    source: { url: inputs, checkedAt, note: 'Images have at least 300 px on each side.' },
    image: { minSide: 300 },
  },
  {
    modelIds: ['kling/kling-4.0-flash'],
    paths: ['firstFrame'],
    source: {
      url: inputs,
      checkedAt,
      note: 'The ratio of the first frame is 0.4 to 2.5. None is given for reference images.',
    },
    image: { ratio: [0.4, 2.5] },
  },
  {
    modelIds: ['minimax/h3', 'minimax/h3-max'],
    source: { url: inputs, checkedAt, note: 'Frames and reference images: ratio 0.2 to 4.' },
    image: { ratio: [0.2, 4] },
  },
  {
    modelIds: ['minimax/h3-max'],
    source: { url: inputs, checkedAt, note: 'Frames have at least 256 px on both sides.' },
    image: { minSide: 256 },
  },
  {
    modelIds: ['google/gemini-omni-1.2-flash'],
    operations: ['image-to-video'],
    source: {
      url: inputs,
      checkedAt,
      note: 'First and last frames: ratio 0.5 to 2. The page has no row for 1.1.',
    },
    image: { ratio: [0.5, 2] },
  },
  {
    modelIds: ['google/gemini-omni-1.2-flash'],
    source: {
      url: inputs,
      checkedAt,
      note: '"All input images and videos together must fit within 64 MiB."',
    },
    check(manifest) {
      const files = manifest.filter(({ type }) => type === 'image' || type === 'video');
      const total = files.reduce((sum, { byteLength }) => sum + byteLength, 0) / megabyte;
      if (total <= 64) return undefined;
      return {
        path: files[0]!.path,
        message: `Runway takes at most 64 MB of images and videos in total for this model. These files have ${Math.ceil(total * 10) / 10} MB in total.`,
      };
    },
  },
  {
    modelIds: ['google/nano-banana-2.1'],
    source: { url: inputs, checkedAt, note: 'Reference images: ratio 0.25 to 4.' },
    image: { ratio: [0.25, 4] },
  },
  {
    modelIds: ['xai/grok-imagine-video-1.5', 'xai/grok-imagine-video-1.5-lite'],
    operations: ['image-to-video'],
    source: { url: schema, checkedAt, note: 'promptImage: ratio 0.4 to 2.5.' },
    image: { ratio: [0.4, 2.5] },
  },
  {
    modelIds: ['bytedance/seedance-2.6', 'bytedance/seedance-2.5', 'bytedance/seedance-2.5-flash'],
    source: {
      url: inputs,
      checkedAt,
      note: '"Input and reference videos must be at least 480p." 2.0 has no such limit.',
    },
    check(manifest) {
      // Runway's own 480p sizes go from 992x432 to 640x640, so a clip needs the height or the area.
      const small = manifest.find(
        ({ type, width, height }) =>
          type === 'video' &&
          width &&
          height &&
          Math.min(width, height) < 480 &&
          width * height < 848 * 480,
      );
      return (
        small && {
          path: small.path,
          message: `Runway takes videos of at least 480p for this model. input.${small.path} is ${small.width}x${small.height}.`,
        }
      );
    },
  },
  {
    modelIds: ['google/gemini-omni-1.1-flash', 'google/gemini-omni-1.2-flash'],
    operations: ['reference-to-video'],
    source: {
      url: inputs,
      checkedAt,
      note: 'Each reference video has at most 10 seconds. For 1.1 the schema says it, at videoUri.',
    },
    video: { maxSeconds: 10 },
  },
  {
    modelIds: ['google/gemini-omni-1.1-flash', 'google/gemini-omni-1.2-flash'],
    operations: ['video-extend'],
    source: { url: inputs, checkedAt, note: 'For 1.1 the schema says it, at videoUri.' },
    video: { maxSeconds: 30 },
  },
  {
    modelIds: ['google/gemini-omni-1.1-flash'],
    operations: ['video-edit'],
    source: { url: schema, checkedAt, note: 'Edited videos may be up to 10 seconds.' },
    video: { maxSeconds: 10 },
  },
  {
    modelIds: ['google/gemini-omni-1.2-flash'],
    operations: ['video-edit'],
    source: { url: inputs, checkedAt, note: 'mode "edit" requires input shorter than 10 seconds.' },
    check(manifest) {
      const seconds = manifest.find(({ path }) => path === 'sourceVideo')?.durationSeconds ?? 0;
      if (seconds < 10) return undefined;
      return {
        path: 'sourceVideo',
        message: `Runway edits videos that are shorter than 10 seconds with this model. input.sourceVideo has ${Number(seconds.toFixed(2))} seconds. Send a shorter video, or choose another route.`,
      };
    },
  },
  {
    modelIds: ['xai/grok-imagine-video-1.5'],
    operations: ['reference-to-video'],
    source: { url: schema, checkedAt, note: 'Each audio clip has 3 to 15 seconds.' },
    audio: { minSeconds: 3, maxSeconds: 15 },
  },
  {
    modelIds: ['kling/kling-4.0-flash'],
    operations: ['video-edit'],
    source: {
      url: inputs,
      checkedAt,
      note: 'Clips have 3 to 21 seconds, are trimmed to 20 and have 20 together with the source. At least 700 px on each side, ratio 0.4 to 2.5.',
    },
    video: { minSeconds: 3, maxSeconds: 21, minSide: 700, ratio: [0.4, 2.5] },
    check: trimmedTotal(20, /^(sourceVideo|references)/),
  },
  {
    modelIds: ['kling/kling-4.0'],
    operations: ['video-edit'],
    paths: ['references'],
    source: {
      url: inputs,
      checkedAt,
      note: 'Reference videos have 3 to 31 seconds, are trimmed to 30 and have 30 together. At least 700 px on each side, ratio 0.4 to 2.5. No limit is given for the source.',
    },
    video: { minSeconds: 3, maxSeconds: 31, minSide: 700, ratio: [0.4, 2.5] },
    check: trimmedTotal(30, /^references/),
  },
  {
    modelIds: ['bytedance/seedance-2.5', 'bytedance/seedance-2.5-flash', 'bytedance/seedance-2.6'],
    operations: ['reference-to-video', 'video-edit', 'video-extend'],
    source: {
      url: schema,
      checkedAt,
      note: 'referenceVideos, with promptVideo, "must not exceed 30 seconds" combined, and referenceAudio "must be less than 30 seconds".',
    },
    video: { totalSeconds: 30 },
    audio: { totalSeconds: 30 },
  },
  {
    modelIds: [
      'bytedance/seedance-2.0',
      'bytedance/seedance-2.0-fast',
      'bytedance/seedance-2.0-mini',
      'minimax/h3',
    ],
    operations: ['reference-to-video'],
    source: {
      url: schema,
      checkedAt,
      note: 'The combined duration of referenceVideos, and that of referenceAudio, "must not exceed 15 seconds".',
    },
    video: { totalSeconds: 15 },
    audio: { totalSeconds: 15 },
  },
];
