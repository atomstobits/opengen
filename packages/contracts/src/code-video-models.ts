import {
  CODE_VIDEO_MAX_IMAGES,
  CODE_VIDEO_MAX_SECONDS,
  codeVideoRatios,
  codeVideoResolutions,
} from './code-video-options';
import type { ModelDefinition } from './generation-models';

/** Renders the customer's own Blender script. The other entries let a model write it first. */
export const OWN_SCRIPT_MODEL = 'opengen/blender-render';

const checkedAt = '2026-12-25';
const blenderManual = { url: 'https://docs.blender.org/api/5.2/', checkedAt };

function definition(options: {
  writer: boolean;
  sources: ModelDefinition['sources'];
  notices: string[];
}): ModelDefinition {
  return {
    modality: 'video',
    operations: ['code-to-video'],
    commonArguments: options.writer
      ? ['prompt', 'references', 'duration', 'resolution', 'aspectRatio']
      : ['script', 'duration', 'resolution', 'aspectRatio'],
    modelSpecificArguments: options.writer ? ['script'] : [],
    defaults: { duration: 5, resolution: '1080p', aspectRatio: '16:9' },
    capabilities: {
      outputs: ['video'],
      resolutions: codeVideoResolutions,
      aspectRatios: codeVideoRatios,
      duration: { minimum: 1, maximum: CODE_VIDEO_MAX_SECONDS, integer: true, auto: false },
      references: options.writer
        ? {
            types: ['image'],
            maximum: { image: CODE_VIDEO_MAX_IMAGES },
            totalMaximum: CODE_VIDEO_MAX_IMAGES,
          }
        : { types: [], maximum: {}, totalMaximum: 0 },
      frames: { first: false, last: false, lastOnly: false, keyframesMaximum: 0, timed: false },
      frameReferenceMix: false,
      audio: 'unsupported',
      countMaximum: 1,
    },
    promptRequired: options.writer,
    promptMaximum: options.writer ? 20_000 : null,
    verification: 'documented',
    sources: options.sources,
    notices: options.notices,
  };
}

const writes = (name: string) =>
  `${name} writes a Blender script from your description, tests it, looks at up to eleven pictures of it and improves it. OpenGen then renders it on a GPU. You get the video, the script and the Blender file. The video has no sound.`;
const openai = (id: string) => [
  { url: `https://developers.openai.com/api/docs/models/${id}`, checkedAt },
  blenderManual,
];

export const codeVideoDefinitions: Record<string, ModelDefinition> = {
  'anthropic/claude-opus-5.6': definition({
    writer: true,
    sources: [
      { url: 'https://platform.claude.com/docs/en/about-claude/models/overview', checkedAt },
      blenderManual,
    ],
    notices: [writes('Claude Opus 5.6')],
  }),
  'openai/gpt-6.3-astra': definition({
    writer: true,
    sources: openai('gpt-6.3-astra'),
    notices: [writes('GPT-6.3 Astra')],
  }),
  'openai/gpt-6.2-astra': definition({
    writer: true,
    sources: openai('gpt-6.2-astra'),
    notices: [writes('GPT-6.2 Astra')],
  }),
  [OWN_SCRIPT_MODEL]: definition({
    writer: false,
    sources: [blenderManual],
    notices: [
      'OpenGen runs your Blender Python script and renders it on a GPU. No model is involved, so you pay for GPU time only. The video has no sound.',
    ],
  }),
};
