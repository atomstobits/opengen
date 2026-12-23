import type { RouteInputRule } from '../route-input-rules';
import { klingPromptBudget } from './kling-prompt';

const checkedAt = '2026-12-23';
const source = (model: string, note: string, page = 'api/schema') => ({
  url: `https://replicate.com/${model}/${page}`,
  checkedAt,
  note,
});

const refuseAspectRatio =
  (refused: (value: string) => boolean, message: string): RouteInputRule['check'] =>
  ({ aspectRatio }) =>
    aspectRatio && refused(aspectRatio)
      ? {
          code: 'unsupported_aspect_ratio',
          field: 'input.aspectRatio',
          message,
          received: aspectRatio,
        }
      : undefined;
/** The output takes its shape from the input, so only "source" and "auto" ask for what happens. */
const fixedShape = (value: string) => value !== 'source' && value !== 'auto';
const automaticShape = (value: string) => value === 'auto';

export const replicateInputRules: readonly RouteInputRule[] = [
  {
    modelIds: [
      'bytedance/seedance-2.0',
      'bytedance/seedance-2.0-fast',
      'bytedance/seedance-2.0-mini',
    ],
    source: source('bytedance/seedance-2.0', 'prompt has maxLength 4000 on all three models.'),
    prompt: { max: 4000 },
  },
  {
    modelIds: ['minimax/h3-lite', 'minimax/h3-highspeed'],
    operations: ['reference-to-video'],
    source: source(
      'minimax/h3-lite',
      'Reference audio needs a reference image or video. The minimax/h3 page has no such rule.',
      'readme',
    ),
    references: { audioAlone: false },
  },
  {
    modelIds: ['kling/kling-4.0'],
    source: source(
      'kwaivgi/kling-v4.0',
      'Up to 26,000 English characters or 11,000 non-English characters.',
    ),
    check: klingPromptBudget('Replicate'),
  },
  {
    modelIds: ['kling/kling-4.0'],
    operations: ['text-to-video', 'reference-to-video'],
    source: source('kwaivgi/kling-v4.0', 'aspect_ratio is 16:9, 9:16, 1:1 or 21:9.'),
    check: refuseAspectRatio(
      automaticShape,
      'Replicate has no automatic aspectRatio for Kling 4.0. Choose 16:9, 9:16, 1:1 or 21:9.',
    ),
  },
  {
    modelIds: ['google/nano-banana-2.1'],
    operations: ['text-to-image'],
    source: source('google/nano-banana-2.1', 'aspect_ratio has no automatic value.'),
    check: refuseAspectRatio(
      automaticShape,
      'Replicate has no automatic aspectRatio for text-to-image with Nano Banana 2.1. Choose one such as 1:1 or 16:9.',
    ),
  },
  {
    modelIds: ['alibaba/wan-3.0', 'alibaba/wan-3.0-prime', 'alibaba/qwen-image-3.0-pro'],
    source: source('alibaba/wan-3', 'seed: Range: 0-2147483647. The same on all three models.'),
    // The adapter leaves out -1, our value for a random seed.
    seed: { min: -1, max: 2_147_483_647 },
  },
  {
    modelIds: ['alibaba/wan-3.0', 'alibaba/wan-3.0-prime'],
    operations: ['image-to-video'],
    source: source('alibaba/wan-3', 'aspect_ratio is ignored when an image is provided.'),
    check: refuseAspectRatio(
      fixedShape,
      'Replicate gives Wan 3.0 videos the shape of the first frame and ignores aspectRatio. Leave it out, or crop the frame.',
    ),
  },
  {
    modelIds: ['xai/grok-imagine-image-2.0'],
    operations: ['image-edit'],
    source: source('xai/grok-imagine-image-2', 'aspect_ratio is ignored when editing an image.'),
    check: refuseAspectRatio(
      fixedShape,
      'Replicate keeps the shape of the source image in Grok Imagine Image 2.0 edits and ignores aspectRatio. Leave it out, or choose another route.',
    ),
  },
  {
    modelIds: ['xai/grok-imagine-video'],
    operations: ['video-edit'],
    source: source('xai/grok-imagine-video', 'resolution is ignored when editing a video.'),
    refuse: {
      resolution:
        'Replicate keeps the resolution of the source video in Grok Imagine Video edits. Leave resolution out.',
    },
  },
  {
    modelIds: ['google/gemini-omni-1.1-flash'],
    operations: ['video-edit'],
    source: source(
      'google/gemini-omni-1.1',
      'aspect_ratio is ignored when editing an existing video.',
    ),
    check: refuseAspectRatio(
      fixedShape,
      'Replicate keeps the shape of the source video in Gemini Omni 1.1 Flash edits and ignores aspectRatio. Leave it out, or choose another route.',
    ),
  },
];
