import type { RouteInputRule } from '../route-input-rules';

const checkedAt = '2026-12-23';
const omni = (note: string) => ({
  url: 'https://ai.google.dev/gemini-api/docs/omni#limitations',
  checkedAt,
  note,
});
const omni12 = 'google/gemini-omni-1.2-flash';

export const googleInputRules: readonly RouteInputRule[] = [
  {
    modelIds: [omni12, 'google/gemini-omni-1.1-flash'],
    source: omni('Up to 6 reference images. Requests for 1.1 go to 1.2.'),
    references: { image: 6 },
  },
  {
    modelIds: [omni12],
    operations: ['video-edit', 'video-extend'],
    source: omni('Reference videos are for new videos only.'),
    references: { video: 0 },
  },
  {
    modelIds: [omni12],
    operations: ['image-to-video', 'reference-to-video'],
    source: omni('3 reference videos for 3 to 10 seconds, and 1 for 11 to 15 seconds.'),
    check({ duration, references = [] }) {
      const videos = references.filter(({ type }) => type === 'video').length;
      if (videos <= 1 || !(Number(duration) > 10)) return undefined;
      return {
        code: 'too_many_references',
        field: 'input.references',
        message:
          'Google takes one reference video when the result is longer than 10 seconds. Send one, or set duration to 10 or less.',
        limit: 1,
        received: videos,
      };
    },
  },
  {
    modelIds: ['google/nano-banana-pro'],
    source: {
      url: 'https://ai.google.dev/gemini-api/docs/image-generation#aspect-ratios-and-image-size',
      checkedAt,
      note: 'The table for Gemini 3 Pro Image has ten ratios, from 9:16 to 21:9.',
    },
    check({ aspectRatio }) {
      if (!aspectRatio || !['1:4', '4:1', '1:8', '8:1'].includes(aspectRatio)) return undefined;
      return {
        code: 'unsupported_aspect_ratio',
        field: 'input.aspectRatio',
        message: `Google does not make ${aspectRatio} images with Nano Banana Pro. Choose a ratio from 9:16 to 21:9, or use Nano Banana 2.`,
        received: aspectRatio,
      };
    },
  },
  {
    modelIds: ['google/genie-4'],
    operations: ['world-session'],
    source: {
      url: 'https://ai.google.dev/gemini-api/docs/genie-4',
      checkedAt,
      note: 'Google Genie 4 real-time world sessions are bounded to 1-120 seconds per session.',
    },
    check({ maxDurationSeconds }) {
      if (
        maxDurationSeconds !== undefined &&
        (!Number.isInteger(maxDurationSeconds) ||
          maxDurationSeconds < 1 ||
          maxDurationSeconds > 120)
      ) {
        return {
          code: 'invalid_value',
          field: 'input.maxDurationSeconds',
          message:
            'Google Genie 4 sessions run for 1 to 120 seconds. Set maxDurationSeconds to 120 or less.',
          limit: '1..120',
          received: maxDurationSeconds,
        };
      }
      return undefined;
    },
  },
];
