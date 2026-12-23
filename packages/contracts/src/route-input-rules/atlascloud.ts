import type { GenerationIssue } from '../generation-types';
import type { RouteInputRule } from '../route-input-rules';
import { klingPromptBudget } from './kling-prompt';

const checkedAt = '2026-12-23';
const source = (page: string, note: string) => ({
  url: `https://static.atlascloud.ai/model/${page}`,
  checkedAt,
  note,
});
const schema = (model: string, note: string) => source(`schema/${model}.json`, note);
const readme = (model: string, note: string) => source(`readme/${model}.md`, note);

const developer = 'atlascloud-developer-undisclosed';
const kling = ['kling/kling-4.0', 'kling/kling-4.0-flash'];
const seedance1 = ['bytedance/seedance-1.0-pro', 'bytedance/seedance-1.0-pro-fast'];
const omni11 = 'google/gemini-omni-1.1-flash';
const omni12 = 'google/gemini-omni-1.2-flash';
const grokImage = 'xai/grok-imagine-image-2.0';

const ratioIssue = (message: string, received?: string): GenerationIssue => ({
  code: 'unsupported_aspect_ratio',
  field: 'input.aspectRatio',
  message,
  received,
});

/** For a model with no automatic shape on Atlas Cloud, which would use a fixed one. */
const noAutomaticShape =
  (model: string, used: string, ratios: string): RouteInputRule['check'] =>
  ({ aspectRatio }) =>
    aspectRatio === 'auto'
      ? ratioIssue(
          `Atlas Cloud has no automatic aspectRatio for ${model} and would use ${used}. Choose ${ratios}.`,
          aspectRatio,
        )
      : undefined;

/** Atlas Cloud reaches ElevenLabs over a connection that is cut after about 60 seconds. */
const speechLength =
  (model: string, limit: number): RouteInputRule['check'] =>
  ({ prompt = '' }) => {
    const received = [...prompt].length;
    return received > limit
      ? {
          code: 'invalid_value',
          field: 'input.prompt',
          message: `Atlas Cloud cuts off ${model} speech after about 60 seconds of work, which is enough for about ${limit.toLocaleString('en-US')} characters. Shorten the text, or use the ElevenLabs route.`,
          limit,
          received,
        }
      : undefined;
  };

export const atlascloudInputRules: readonly RouteInputRule[] = [
  {
    modelIds: ['alibaba/wan-3.0', 'alibaba/wan-3.0-prime'],
    operations: ['reference-to-video'],
    source: schema(
      'alibaba-wan-3.0-reference-to-video',
      'file requires enable_thinking. The adapter turns it on when thinking is left out.',
    ),
    check: ({ references, thinking }) =>
      thinking === false && references?.some(({ type }) => type === 'document')
        ? {
            code: 'incompatible_combination',
            field: 'input.thinking',
            message:
              'Atlas Cloud reads a document for Wan 3.0 only with thinking on. Leave thinking out or set it to true.',
          }
        : undefined,
  },
  {
    modelIds: ['openai/gpt-image-2'],
    operations: ['image-edit'],
    source: schema('openai-gpt-image-2-edit', 'Up to 10 images, also on Developer.'),
    references: { image: 10 },
  },
  {
    modelIds: ['bytedance/seedream-4.5', 'bytedance/seedream-4.0'],
    operations: ['image-edit'],
    source: schema('bytedance-seedream-v4.5-edit', 'Up to 10 images, also on 4.0.'),
    references: { image: 10 },
  },
  {
    modelIds: ['minimax/h3-image'],
    operations: ['image-edit'],
    deploymentIds: [developer],
    source: schema('minimax-h3-image-developer-edit', 'Up to 8 images. The standard one takes 16.'),
    references: { image: 8 },
  },
  {
    modelIds: [grokImage],
    operations: ['image-edit'],
    deploymentIds: [developer],
    source: schema(
      'xai-grok-imagine-image-2.0-developer-edit',
      'Up to 3 images. The standard one takes 5.',
    ),
    references: { image: 3 },
  },
  {
    modelIds: [omni12],
    operations: ['reference-to-video'],
    source: readme(
      'google-gemini-omni-1.2-flash-reference-to-video',
      'When duration is 11 seconds or longer, only 1 reference clip is supported.',
    ),
    check: ({ duration, references = [] }) => {
      const clips = references.filter(({ type }) => type === 'video').length;
      return typeof duration === 'number' && duration > 10 && clips > 1
        ? {
            code: 'too_many_references',
            field: 'input.references',
            message:
              'Atlas Cloud takes only one video reference for Gemini Omni 1.2 Flash videos longer than 10 seconds. Send one, or set duration to 10 or less.',
            limit: 1,
            received: clips,
          }
        : undefined;
    },
  },
  {
    modelIds: kling,
    operations: ['reference-to-video', 'video-edit'],
    source: readme(
      'kwaivgi-kling-v4.0-reference-to-video',
      '15 items in total: images, frames, videos and elements. The same to edit, and on Flash.',
    ),
    check: ({ references = [], elements = [], firstFrame, lastFrame, sourceVideo }) => {
      const received =
        references.length +
        elements.length +
        [firstFrame, lastFrame, sourceVideo].filter(Boolean).length;
      return received > 15
        ? {
            code: 'too_many_references',
            field: 'input.references',
            message: `Atlas Cloud takes at most 15 inputs in total for Kling 4.0: references, frames, elements and the source video. This request has ${received}.`,
            limit: 15,
            received,
          }
        : undefined;
    },
  },
  {
    modelIds: kling,
    operations: ['reference-to-video', 'video-edit'],
    source: schema(
      'kwaivgi-kling-v4.0-reference-to-video',
      'element_description has at most 100 characters. The same to edit, and on Flash.',
    ),
    check: ({ elements = [] }) => {
      const lengths = elements.map(({ description = '' }) => [...description.trim()].length);
      const index = lengths.findIndex((length) => length > 100);
      return index < 0
        ? undefined
        : {
            code: 'invalid_value',
            field: `input.elements[${index}].description`,
            message:
              'Atlas Cloud takes up to 100 characters to describe a Kling 4.0 element. Shorten the description.',
            limit: 100,
            received: lengths[index],
          };
    },
  },
  {
    modelIds: ['kling/kling-4.0'],
    operations: ['image-to-video'],
    source: schema(
      'kwaivgi-kling-v4.0-image-to-video',
      'middle_images go between the first and last frame, in order. They have no position.',
    ),
    // A time in seconds is already refused for this model on every route.
    check: ({ keyframes = [] }) => {
      const index = keyframes.findIndex(({ at }) => typeof at === 'string');
      return index < 0
        ? undefined
        : {
            code: 'unsupported_argument',
            field: `input.keyframes[${index}].at`,
            message:
              'Atlas Cloud places Kling 4.0 keyframes in order between the first and last frame. Leave out at, and use firstFrame and lastFrame for the start and the end.',
            received: keyframes[index]!.at,
          };
    },
  },
  {
    modelIds: ['bytedance/seedream-5.0-lite'],
    operations: ['image-edit'],
    source: schema(
      'bytedance-seedream-v5.0-lite-edit-sequential',
      'Input images plus generated images must not exceed 15.',
    ),
    check: ({ references = [], count = 1 }) =>
      count > 1 && references.length + count > 15
        ? {
            code: 'incompatible_combination',
            field: 'input.count',
            message: `Atlas Cloud takes at most 15 images for Seedream 5.0 Lite, references and results together. Set count to ${15 - references.length} or less, or send fewer references.`,
            limit: 15 - references.length,
            received: count,
          }
        : undefined,
  },
  {
    modelIds: seedance1,
    source: schema('bytedance-seedance-v1-pro-t2v-1080p', 'prompt has maxLength 2000.'),
    prompt: { max: 2_000 },
  },
  {
    modelIds: ['alibaba/happy-horse-1.1'],
    source: schema('alibaba-happyhorse-1.1-text-to-video', 'Up to 2500 characters.'),
    prompt: { max: 2_500 },
    seed: { min: -1, max: 2_147_483_647 },
  },
  {
    modelIds: ['alibaba/happy-wan', 'alibaba/happy-wan-prime'],
    source: schema('alibaba-happywan-text-to-video', 'Longer prompts are truncated.'),
    prompt: { max: 20_000 },
  },
  {
    modelIds: ['alibaba/wan-3.0', 'alibaba/wan-3.0-prime'],
    source: schema('alibaba-wan-3.0-text-to-video', 'Up to 20000 characters.'),
    prompt: { max: 20_000 },
  },
  {
    modelIds: [omni11, omni12],
    source: schema('google-gemini-omni-1.2-flash-text-to-video', 'Up to 20,000 characters.'),
    prompt: { max: 20_000 },
  },
  {
    modelIds: [grokImage],
    source: schema(
      'xai-grok-imagine-image-2.0-text-to-image',
      'Up to 8000 characters, also on Developer.',
    ),
    prompt: { max: 8_000 },
  },
  {
    modelIds: kling,
    source: readme(
      'kwaivgi-kling-v4.0-text-to-video',
      'Up to 26,000 English characters or 11,000 non-English characters.',
    ),
    check: klingPromptBudget('Atlas Cloud'),
  },
  {
    modelIds: kling,
    operations: ['text-to-video'],
    source: schema(
      'kwaivgi-kling-v4.0-text-to-video',
      'aspect_ratio is 16:9, 9:16, 1:1 or 21:9, and 16:9 by default.',
    ),
    check: noAutomaticShape('Kling 4.0', '16:9', '16:9, 9:16, 1:1 or 21:9'),
  },
  {
    modelIds: seedance1,
    operations: ['text-to-video'],
    source: schema(
      'bytedance-seedance-v1-pro-t2v-1080p',
      'aspect_ratio has six values and is 16:9 by default.',
    ),
    check: noAutomaticShape('Seedance 1.0', '16:9', '21:9, 16:9, 4:3, 1:1, 3:4 or 9:16'),
  },
  {
    modelIds: [grokImage],
    operations: ['text-to-image'],
    source: schema(
      'xai-grok-imagine-image-2.0-text-to-image',
      'aspect_ratio has no automatic value and is 1:1 by default, also on Developer.',
    ),
    check: noAutomaticShape('Grok Imagine Image 2.0', '1:1', 'one such as 1:1, 16:9 or 9:16'),
  },
  {
    modelIds: [
      'bytedance/seedance-2.0',
      'bytedance/seedance-2.0-fast',
      'bytedance/seedance-2.0-mini',
    ],
    source: schema('bytedance-seedance-2.0-text-to-video', 'The same on all three, and in the US.'),
    seed: { min: -1, max: 4_294_967_295 },
  },
  {
    modelIds: ['alibaba/qwen-image-3.0-pro'],
    source: schema('qwen-image-3.0-pro-text-to-image', 'seed is 0 to 2147483647.'),
    // The adapter leaves out -1, our value for a random seed.
    seed: { min: -1, max: 2_147_483_647 },
  },
  {
    modelIds: ['elevenlabs/eleven-v4'],
    source: schema('elevenlabs-v4-text-to-speech', 'Reliable up to about 3,000 characters.'),
    check: speechLength('Eleven v4', 3_000),
  },
  {
    modelIds: ['elevenlabs/eleven-v4-turbo'],
    source: schema('elevenlabs-v4-turbo-text-to-speech', 'Reliable up to about 5,000 characters.'),
    check: speechLength('Eleven v4 Turbo', 5_000),
  },
  {
    modelIds: ['minimax/h3', 'minimax/h3-max'],
    source: schema(
      'minimax-h3-text-to-video',
      'prompt_expansion is true or false, also on H3 Max and Developer.',
    ),
    check: ({ promptExpansion }) =>
      promptExpansion === 'balanced' || promptExpansion === 'quality'
        ? {
            code: 'invalid_value',
            field: 'input.promptExpansion',
            message:
              'Atlas Cloud has no levels of prompt expansion for MiniMax H3. Set promptExpansion to true or false.',
            received: promptExpansion,
          }
        : undefined,
  },
];
