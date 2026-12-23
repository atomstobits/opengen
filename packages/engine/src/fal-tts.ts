import type { AdapterContext } from './adapters.js';
import {
  adapterInputIssue,
  isPublicHttpsAssetUrl,
  referenceTypeIssue,
  referenceUrls,
} from './adapters.js';
import { resolveRouteUpstreamModelId, type GenerationArguments } from '@media-router/contracts';
import { resolveFalSeedTts3Voice } from './byteplus-tts.js';
import {
  ELEVENLABS_PRESET_VOICE_IDS,
  firstElevenLabsVoiceId,
  isOtherElevenLabsVoiceId,
} from './elevenlabs.js';

interface FalTtsEndpointSpec {
  kind:
    | 'seed-tts-3'
    | 'seed-audio-1-5'
    | 'xai-tts'
    | 'minimax-speech-02'
    | 'minimax-speech-28'
    | 'eleven-v4-or-v3'
    | 'eleven-v2';
  fields: readonly (keyof GenerationArguments)[];
  maxPrompt: number;
  formats: readonly ('mp3' | 'wav')[];
  speedRange?: readonly [number, number];
}

const FAL_TTS_ENDPOINTS = new Map<string, FalTtsEndpointSpec>([
  [
    'bytedance/seed-tts/v3',
    {
      kind: 'seed-tts-3',
      fields: ['prompt', 'outputFormat', 'voice', 'speed', 'systemPrompt'],
      maxPrompt: 10_000,
      formats: ['mp3'],
      speedRange: [0.5, 2],
    },
  ],
  [
    'bytedance/seed-audio-1.5/text-to-audio',
    {
      kind: 'seed-audio-1-5',
      fields: ['prompt', 'outputFormat', 'references', 'speed'],
      maxPrompt: 10_000,
      formats: ['mp3', 'wav'],
      speedRange: [0.5, 2],
    },
  ],
  [
    'xai/tts/v1',
    {
      kind: 'xai-tts',
      fields: ['prompt', 'outputFormat', 'voice'],
      maxPrompt: 15_000,
      formats: ['mp3', 'wav'],
    },
  ],
  [
    'fal-ai/minimax/speech-02-hd',
    {
      kind: 'minimax-speech-02',
      fields: ['prompt', 'outputFormat', 'voice', 'speed'],
      maxPrompt: 5_000,
      formats: ['mp3'],
      speedRange: [0.5, 2],
    },
  ],
  [
    'fal-ai/minimax/speech-2.8-hd',
    {
      kind: 'minimax-speech-28',
      fields: ['prompt', 'outputFormat', 'voice', 'speed'],
      maxPrompt: 10_000,
      formats: ['mp3'],
      speedRange: [0.5, 2],
    },
  ],
  [
    'fal-ai/minimax/speech-2.8-turbo',
    {
      kind: 'minimax-speech-28',
      fields: ['prompt', 'outputFormat', 'voice', 'speed'],
      maxPrompt: 10_000,
      formats: ['mp3'],
      speedRange: [0.5, 2],
    },
  ],
  [
    'elevenlabs/tts/eleven-v4',
    {
      kind: 'eleven-v4-or-v3',
      fields: ['prompt', 'outputFormat', 'voice'],
      maxPrompt: 5_000,
      formats: ['mp3'],
    },
  ],
  [
    'elevenlabs/tts/eleven-v4-turbo',
    {
      kind: 'eleven-v4-or-v3',
      fields: ['prompt', 'outputFormat', 'voice'],
      maxPrompt: 5_000,
      formats: ['mp3'],
    },
  ],
  [
    'fal-ai/elevenlabs/tts/eleven-v3',
    {
      kind: 'eleven-v4-or-v3',
      fields: ['prompt', 'outputFormat', 'voice'],
      maxPrompt: 5_000,
      formats: ['mp3'],
    },
  ],
  [
    'fal-ai/elevenlabs/tts/multilingual-v2',
    {
      kind: 'eleven-v2',
      fields: ['prompt', 'outputFormat', 'voice', 'speed'],
      maxPrompt: 5_000,
      formats: ['mp3'],
      speedRange: [0.7, 1.2],
    },
  ],
  [
    'fal-ai/elevenlabs/tts/turbo-v2.5',
    {
      kind: 'eleven-v2',
      fields: ['prompt', 'outputFormat', 'voice', 'speed'],
      maxPrompt: 5_000,
      formats: ['mp3'],
      speedRange: [0.7, 1.2],
    },
  ],
]);

export function isFalTtsEndpoint(endpoint: string): boolean {
  return FAL_TTS_ENDPOINTS.has(endpoint);
}

export function falTtsFields(endpoint: string): readonly (keyof GenerationArguments)[] {
  return FAL_TTS_ENDPOINTS.get(endpoint)?.fields ?? [];
}

export function falTtsMediaType(
  endpoint: string,
  outputFormat?: GenerationArguments['outputFormat'],
): 'audio/mpeg' | 'audio/wav' {
  const spec = FAL_TTS_ENDPOINTS.get(endpoint);
  if (spec && outputFormat === 'wav' && spec.formats.includes('wav')) return 'audio/wav';
  return 'audio/mpeg';
}

/** fal knows the ElevenLabs presets by name, except these two, and takes any voice by its ID. */
const namelessElevenLabsVoices = ['bella', 'harry'];
function elevenLabsVoice(voice?: string): string | undefined {
  const name = voice?.trim() || 'Rachel';
  const preset = name.toLowerCase();
  if (
    Object.hasOwn(ELEVENLABS_PRESET_VOICE_IDS, preset) &&
    !namelessElevenLabsVoices.includes(preset)
  )
    return preset[0]!.toUpperCase() + preset.slice(1);
  const known = firstElevenLabsVoiceId(name);
  if (known.ok) return known.voiceId;
  return isOtherElevenLabsVoiceId(name) ? name : undefined;
}

export function falTtsInput(
  context: Omit<AdapterContext, 'jobId'>,
): { error: string } | { body: Record<string, unknown> } | null {
  const endpoint = resolveRouteUpstreamModelId(context.route, context.input.operation);
  const spec = FAL_TTS_ENDPOINTS.get(endpoint);
  if (!spec) return null;
  if (
    context.input.operation !== 'text-to-speech' &&
    !(
      spec.kind === 'seed-audio-1-5' &&
      ['text-to-audio', 'voice-cloning', 'image-to-audio'].includes(context.input.operation)
    )
  ) {
    return { error: 'This fal text-to-speech endpoint supports text-to-speech only.' };
  }
  const issue = adapterInputIssue(context, spec.fields);
  if (issue) return { error: issue };
  const args = context.input.input;
  if (!args.prompt || args.prompt.trim().length === 0) {
    return { error: 'fal text-to-speech requires non-empty text.' };
  }
  if (args.prompt.length > spec.maxPrompt) {
    return {
      error: `This fal text-to-speech endpoint accepts at most ${spec.maxPrompt.toLocaleString('en-US')} characters.`,
    };
  }
  const format = args.outputFormat ?? 'mp3';
  if (!spec.formats.includes(format as 'mp3' | 'wav')) {
    return {
      error:
        spec.formats.length === 1
          ? `This fal text-to-speech endpoint outputs ${spec.formats[0]!.toUpperCase()} only.`
          : `This fal text-to-speech endpoint supports ${spec.formats.map((f) => f.toUpperCase()).join(' or ')} output.`,
    };
  }
  if (args.speed !== undefined) {
    if (!spec.speedRange) {
      return { error: 'This fal text-to-speech endpoint does not support speed.' };
    }
    const [min, max] = spec.speedRange;
    if (!Number.isFinite(args.speed) || args.speed < min || args.speed > max) {
      return {
        error: `This fal text-to-speech endpoint requires speed between ${min} and ${max}.`,
      };
    }
  }

  switch (spec.kind) {
    case 'seed-tts-3': {
      const voice = resolveFalSeedTts3Voice(args.voice?.toLowerCase());
      if (voice.endsWith('_bigtts'))
        return {
          error:
            'fal has no match for this BytePlus voice. Use one of the voice names that fal lists, such as stokie_en.',
        };
      return {
        body: {
          text: args.prompt,
          voice,
          output_format: 'mp3',
          ...(args.speed !== undefined ? { speed: args.speed } : {}),
          ...(args.systemPrompt !== undefined ? { voice_instruction: args.systemPrompt } : {}),
        },
      };
    }
    case 'seed-audio-1-5': {
      const refIssue = referenceTypeIssue(context.input, ['audio', 'image']);
      if (refIssue) return { error: refIssue };
      const audioRefs = referenceUrls(context.input, 'audio');
      const imageRefs = referenceUrls(context.input, 'image');
      if (audioRefs.length > 6) {
        return { error: 'fal Seed Audio 1.5 supports at most 6 reference audio clips.' };
      }
      if (imageRefs.length > 1) {
        return { error: 'fal Seed Audio 1.5 supports at most 1 reference image.' };
      }
      if (audioRefs.length > 0 && imageRefs.length > 0) {
        return {
          error: 'fal Seed Audio 1.5 cannot combine image references with audio references.',
        };
      }
      if ([...audioRefs, ...imageRefs].some((url) => !isPublicHttpsAssetUrl(url))) {
        return { error: 'References must use public HTTPS URLs without embedded credentials.' };
      }
      return {
        body: {
          prompt: args.prompt,
          output_format: format,
          ...(audioRefs.length > 0 ? { audio_urls: audioRefs } : {}),
          ...(imageRefs[0] ? { image_url: imageRefs[0] } : {}),
          ...(args.speed !== undefined ? { speed: args.speed } : {}),
          enable_safety_checker: true,
        },
      };
    }
    case 'xai-tts':
      return {
        body: {
          text: args.prompt,
          voice: args.voice?.trim().toLowerCase() || 'eve',
          language: 'auto',
          enable_safety_checker: true,
          output_format: {
            codec: format,
            sample_rate: 24_000,
            ...(format === 'mp3' ? { bit_rate: 128_000 } : {}),
          },
        },
      };
    case 'minimax-speech-02':
      return {
        body: {
          text: args.prompt,
          output_format: 'url',
          enable_safety_checker: true,
          voice_setting: {
            voice_id: args.voice ?? 'Wise_Woman',
            speed: args.speed ?? 1,
            vol: 1,
            pitch: 0,
          },
          audio_setting: {
            format: 'mp3',
            sample_rate: 32_000,
            bitrate: 128_000,
            channel: 1,
          },
        },
      };
    case 'minimax-speech-28':
      return {
        body: {
          prompt: args.prompt,
          output_format: 'url',
          enable_safety_checker: true,
          voice_setting: {
            voice_id: args.voice ?? 'Wise_Woman',
            speed: args.speed ?? 1,
            vol: 1,
            pitch: 0,
          },
          audio_setting: {
            format: 'mp3',
            sample_rate: 32_000,
            bitrate: 128_000,
            channel: 1,
          },
        },
      };
    case 'eleven-v4-or-v3':
    case 'eleven-v2': {
      const voice = elevenLabsVoice(args.voice);
      if (!voice)
        return {
          error: `fal does not have the voice ${args.voice} for this model. Use a name such as George, Sarah or Brian, or an ElevenLabs voice ID.`,
        };
      return {
        body: {
          text: args.prompt,
          voice,
          enable_safety_checker: true,
          ...(spec.kind === 'eleven-v4-or-v3' ? { output_format: 'mp3_44100_128' } : {}),
          ...(args.speed !== undefined ? { speed: args.speed } : {}),
        },
      };
    }
  }
}
