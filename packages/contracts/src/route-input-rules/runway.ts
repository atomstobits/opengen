import type { GenerationArguments, GenerationIssue } from '../generation-types';
import type { RouteInputRule } from '../route-input-rules';
import { klingPromptBudget } from './kling-prompt';

const checkedAt = '2026-12-23';
const schema = 'https://docs.dev.runwayml.com/openapi.json';
const inputs = 'https://docs.dev.runwayml.com/assets/inputs.md';

const issue = (
  code: GenerationIssue['code'],
  field: keyof GenerationArguments,
  message: string,
  received?: GenerationIssue['received'],
): GenerationIssue => ({
  code,
  field: `input.${field}`,
  message,
  ...(received === undefined ? {} : { received }),
});
const noPrompt = (args: GenerationArguments) => !args.prompt?.trim();

export const runwayInputRules: readonly RouteInputRule[] = [
  {
    modelIds: [
      'bytedance/seedance-2.0',
      'bytedance/seedance-2.0-fast',
      'bytedance/seedance-2.0-mini',
    ],
    operations: ['reference-to-video'],
    source: {
      url: schema,
      checkedAt,
      note: 'text_to_video requires promptText for the 2.0 family. It is optional for 2.5 and 2.6.',
    },
    prompt: { required: true },
  },
  {
    modelIds: ['xai/grok-imagine-video-1.5'],
    operations: ['reference-to-video'],
    source: {
      url: schema,
      checkedAt,
      note: 'Audio references require at least one image reference.',
    },
    // references.audioAlone would suggest a video, which this route does not take.
    check: ({ references = [] }) =>
      references.some(({ type }) => type === 'audio') &&
      !references.some(({ type }) => type === 'image')
        ? issue(
            'incompatible_combination',
            'references',
            'Runway takes audio references for this model only with at least one image. Add an image to references.',
          )
        : undefined,
  },
  {
    modelIds: ['minimax/h3'],
    operations: ['reference-to-video'],
    source: {
      url: schema,
      checkedAt,
      note: 'Use adaptive only when image or video references are provided.',
    },
    check: ({ references = [], aspectRatio }) =>
      (aspectRatio === 'auto' || aspectRatio === 'source') &&
      references.length &&
      references.every(({ type }) => type === 'audio')
        ? issue(
            'unsupported_aspect_ratio',
            'aspectRatio',
            'Runway cannot take the shape of the video from audio alone. Set aspectRatio, for example 16:9, or add an image to references.',
            aspectRatio,
          )
        : undefined,
  },
  {
    modelIds: ['kling/kling-4.0', 'kling/kling-4.0-flash'],
    source: {
      url: inputs,
      checkedAt,
      note: 'Up to 26,000 English or 11,000 non-English characters. Mixed prompts share that budget.',
    },
    check: klingPromptBudget('Runway'),
  },
  {
    modelIds: ['kling/kling-4.0', 'kling/kling-4.0-flash'],
    operations: ['image-to-video'],
    source: {
      url: inputs,
      checkedAt,
      note: 'promptText may be left out only when image-to-video uses frames and no references.',
    },
    check: (args) =>
      args.references?.length && noPrompt(args)
        ? issue(
            'required_argument',
            'prompt',
            'Runway needs a prompt when references are sent with this model. Add a prompt, or send only the first frame.',
          )
        : undefined,
  },
  {
    modelIds: ['kling/kling-4.5-preview'],
    operations: ['image-to-video'],
    source: { url: schema, checkedAt, note: 'A last frame requires promptText.' },
    check: (args) =>
      args.lastFrame && noPrompt(args)
        ? issue(
            'required_argument',
            'prompt',
            'Runway needs a prompt when lastFrame is sent with this model. Add a prompt, or send only firstFrame.',
          )
        : undefined,
  },
  {
    modelIds: ['google/gemini-omni-1.2-flash'],
    operations: ['video-extend'],
    source: { url: inputs, checkedAt, note: 'mode "extend" accepts no image references.' },
    references: { image: 0 },
  },
  {
    modelIds: ['google/gemini-omni-1.2-flash'],
    operations: ['video-edit'],
    source: {
      url: inputs,
      checkedAt,
      note: 'In edit mode omit ratio, because orientation follows the input.',
    },
    refuse: {
      aspectRatio:
        'Runway keeps the shape of the source video when it edits with this model. Leave aspectRatio out.',
    },
  },
  {
    modelIds: ['google/nano-banana-2.1'],
    source: { url: schema, checkedAt, note: 'ratio is required and its list has no auto value.' },
    check: ({ aspectRatio }, { operation }) =>
      aspectRatio === 'auto'
        ? issue(
            'unsupported_aspect_ratio',
            'aspectRatio',
            `Runway has no automatic shape for this model. Set aspectRatio, for example 16:9${
              operation === 'image-edit' ? ', or leave it out to follow the first picture' : ''
            }.`,
            aspectRatio,
          )
        : undefined,
  },
  {
    modelIds: ['openai/gpt-image-2.5-flare', 'openai/gpt-image-2.5-sunburst'],
    source: {
      url: schema,
      checkedAt,
      note: 'quality is low, medium, high, xhigh or max. There is no auto.',
    },
    check: ({ quality }) =>
      quality === 'auto'
        ? issue(
            'invalid_value',
            'quality',
            'Runway has no automatic quality for this model. Set quality to low, medium, high, xhigh or max.',
            quality,
          )
        : undefined,
  },
  {
    modelIds: ['elevenlabs/multilingual-v2'],
    operations: ['text-to-speech'],
    source: {
      url: schema,
      checkedAt,
      note: 'Up to 1000 characters, measured in UTF-16 code units.',
    },
    // validateRouteInput already reports a text of more than 1,000 Unicode characters.
    check: ({ prompt = '' }) =>
      prompt.length > 1_000 && [...prompt].length <= 1_000
        ? {
            ...issue(
              'invalid_value',
              'prompt',
              `Runway takes up to 1,000 characters for this model and counts most emoji as two. This text has ${prompt.length.toLocaleString('en-US')}.`,
              prompt.length,
            ),
            limit: 1_000,
          }
        : undefined,
  },
  {
    modelIds: ['tripo/tripo-h3.1'],
    source: {
      url: schema,
      checkedAt,
      note: 'Runway Tripo H3.1 supports standard geometry up to 1,500,000 faces and high geometry up to 2,000,000 faces, triangle topology only.',
    },
    check: ({ faceCount, geometryQuality }) => {
      const maxFaces = geometryQuality === 'high' ? 2_000_000 : 1_500_000;
      if (faceCount !== undefined && (faceCount < 1_000 || faceCount > maxFaces)) {
        return {
          ...issue(
            'invalid_value',
            'faceCount',
            `Runway Tripo H3.1 ${geometryQuality === 'high' ? 'high' : 'standard'} geometry supports faceCount from 1,000 to ${maxFaces.toLocaleString('en-US')}. Lower faceCount${geometryQuality === 'high' ? '' : ' or set geometryQuality to high'}.`,
            faceCount,
          ),
          limit: `1000..${maxFaces}`,
        };
      }
      return undefined;
    },
  },
  {
    modelIds: ['microsoft/trellis-2'],
    operations: ['image-to-3d'],
    source: {
      url: schema,
      checkedAt,
      note: 'Runway TRELLIS 2 decimationTarget accepts 5,000 to 2,000,000 faces and does not accept seed.',
    },
    refuse: {
      seed: 'Runway TRELLIS 2 does not accept seed. Leave seed out, or route via fal.',
    },
    check: ({ faceCount }) =>
      faceCount !== undefined && (faceCount < 5_000 || faceCount > 2_000_000)
        ? {
            ...issue(
              'invalid_value',
              'faceCount',
              'Runway TRELLIS 2 supports faceCount from 5,000 to 2,000,000. Adjust faceCount within that range.',
              faceCount,
            ),
            limit: '5000..2000000',
          }
        : undefined,
  },
];
