import type { RouteInputRule } from '../route-input-rules';

const page = (endpoint: string, note?: string) => ({
  url: `https://dev.pika.art/models/${endpoint}`,
  checkedAt: '2026-12-23',
  ...(note ? { note } : {}),
});

/** The 17 stock voices, then the 100 library voices. */
const elevenV4Voices = `
  darian talia elara baxter eldrin elowen kaelen lawrence alicia maisie warren jade caleb
  sawyer finley florence wyatt young_jamal mark_natural brittney cristina_campos hope_upbeat
  fernando_martinez allison hope_natural zara_soft zara_warm norah jon susi
  jessica_anne_bogart_chatty peter amelia sia christopher gokce_deniz spuds_oxley
  andrew_griffin hope_bubbly gabriel_ripley samara_x james bunty adam_american
  michael_c_vincent andrea alberto_rodriguez keren mark_casual jessa adam_engaging raju
  nicolas alex ms_walker jessica_anne_bogart_professional ivanna bradford ana_rita
  monika_sogam_deep zara_efficient arabella archer dan nichalia_schwartz adam_stone cindy
  sami_real lucan_rook trung_caha adam_radio anika frederick_surrey adam_serious dallin tarini
  chrissy andrew dakota alexandra david_castlemore nikolay simran siren edward tatiana_martin
  maricarmen johnny clyde kieu_linh ruhaan jarnathan angie_vendedora carolina russell manu
  sully jack_john prince_nur dakocan valeria heather_rey raquel lea carolina_ruiz hope_clear
  marlene nikita vidya alejandro carola ellen monika_sogam_friendly anjali david_martin claire
  declan_sage
`
  .trim()
  .split(/\s+/);

export const pikaInputRules: readonly RouteInputRule[] = [
  {
    modelIds: ['kling/kling-4.0'],
    operations: ['reference-to-video'],
    source: page(
      'kling/kling-4.0/omni-video',
      'frontal_image_url and 1 to 3 reference_image_urls are both required for an element.',
    ),
    elementImages: { min: 2, max: 4 },
    refuseInElement: ['voice', 'description'],
  },
  {
    modelIds: ['kling/kling-4.0'],
    operations: ['image-to-video'],
    source: page(
      'kling/kling-4.0/image-to-video',
      'One image_url and one last_frame_url. middle_frame_urls are only the frames in between.',
    ),
    check({ firstFrame, lastFrame, keyframes = [] }) {
      const pictures = (at: 'start' | 'end') => keyframes.filter((frame) => frame.at === at).length;
      const opening = pictures('start') + (firstFrame ? 1 : 0) > 1;
      if (!opening && pictures('end') + (lastFrame ? 1 : 0) <= 1) return undefined;
      return {
        code: 'incompatible_combination',
        field: 'input.keyframes',
        message: opening
          ? 'Pika takes one opening picture, from firstFrame or from a keyframe at "start". Leave out "at" for a picture in between.'
          : 'Pika takes one closing picture, from lastFrame or from a keyframe at "end". Leave out "at" for a picture in between.',
      };
    },
  },
  {
    modelIds: ['elevenlabs/eleven-v4', 'elevenlabs/eleven-v4-turbo'],
    source: page('elevenlabs/eleven-v4/text-to-speech', 'The Turbo page has the same voices.'),
    voices: {
      names: elevenV4Voices,
      // In capitals or not: the adapter sends small letters, which is all that Pika uses.
      pattern: new RegExp(`^(${elevenV4Voices.join('|')}|voice_[0-9a-f]{32})$`, 'i'),
      hint: 'Choose another supplier for an ElevenLabs voice such as George.',
    },
  },
  {
    modelIds: ['google/gemini-omni-1.1-flash', 'xai/grok-imagine-video'],
    operations: ['video-edit'],
    source: page(
      'google/gemini-omni-1.1-flash/video-to-video',
      'No resolution: the output has that of the source. x-ai/grok-imagine-video says the same.',
    ),
    refuse: {
      resolution:
        'Pika keeps the resolution of the source video for this edit. Leave resolution out.',
    },
  },
  {
    modelIds: ['minimax/h3'],
    operations: ['reference-to-video'],
    source: page('minimax/h3/reference-to-video', 'At most 12 files across the three lists.'),
    references: { total: 12 },
  },
  {
    modelIds: ['bytedance/seedream-5.0-pro'],
    operations: ['image-edit'],
    source: page(
      'bytedance/seedream-5.0-pro/image-to-image',
      'Without aspect_ratio the model picks a shape from the prompt.',
    ),
    check: ({ aspectRatio }) =>
      aspectRatio === 'source'
        ? {
            code: 'unsupported_aspect_ratio',
            field: 'input.aspectRatio',
            message:
              'Pika cannot keep the shape of the source picture with this model. Choose a shape such as 4:3, or leave aspectRatio out to let the model pick one.',
          }
        : undefined,
  },
  {
    modelIds: ['openai/gpt-image-2.5-sunburst', 'openai/gpt-image-2.5-flare'],
    source: page('openai/gpt-image-2.5-flare/text-to-image'),
    check: ({ quality }) =>
      quality === 'auto'
        ? {
            code: 'invalid_value',
            field: 'input.quality',
            message:
              'Pika has no automatic quality for this model. Choose low, medium, high, xhigh or max.',
            received: quality,
          }
        : undefined,
  },
];
