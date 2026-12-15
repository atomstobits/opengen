import type { GenerationArguments } from '@media-router/contracts';
import {
  adapterInputIssue,
  SubmissionRejected,
  SubmissionUnknown,
  type AdapterContext,
  type ProviderAdapter,
} from './adapters.js';
import { persistInlineOutput, type CaptureProviderOutputs } from './adapter-output.js';
import type { StoreProviderOutput } from './openai.js';
import { detectedMediaType } from './output.js';
import { submitProviderBytes } from './provider-http.js';

interface ElevenLabsModelSpec {
  readonly fields: readonly (keyof GenerationArguments)[];
  readonly maxPrompt: number;
  readonly speedRange?: readonly [number, number];
}

const ELEVENLABS_TTS_MODELS = new Map<string, ElevenLabsModelSpec>([
  [
    'eleven_v4',
    {
      fields: ['prompt', 'outputFormat', 'voice'],
      maxPrompt: 10_000,
    },
  ],
  [
    'eleven_v4_turbo',
    {
      fields: ['prompt', 'outputFormat', 'voice'],
      maxPrompt: 10_000,
    },
  ],
  [
    'eleven_v3',
    {
      fields: ['prompt', 'outputFormat', 'voice'],
      maxPrompt: 5_000,
    },
  ],
  [
    'eleven_multilingual_v2',
    {
      fields: ['prompt', 'outputFormat', 'voice', 'speed'],
      maxPrompt: 10_000,
      speedRange: [0.7, 1.2],
    },
  ],
  [
    'eleven_turbo_v2_5',
    {
      fields: ['prompt', 'outputFormat', 'voice', 'speed'],
      maxPrompt: 40_000,
      speedRange: [0.7, 1.2],
    },
  ],
  [
    'eleven_flash_v2_5',
    {
      fields: ['prompt', 'outputFormat', 'voice', 'speed'],
      maxPrompt: 40_000,
      speedRange: [0.7, 1.2],
    },
  ],
]);

/**
 * Curated standard 1× ElevenLabs preset voices mapped to their official ElevenLabs API voice IDs.
 * Managed billing accepts only these standard preset names/IDs to prevent unquoted Voice Library
 * credit multipliers; arbitrary voice IDs remain supported under `billing: "byok"`.
 */
export const ELEVENLABS_PRESET_VOICE_IDS: Readonly<Record<string, string>> = {
  // Active premade voices verified via GET /v1/voices (2026-12-14)
  roger: 'CwhRBWXzGAHq8TQ4Fs17',
  sarah: 'EXAVITQu4vr4xnSDxMaL',
  laura: 'FGY2WhTYpPnrIDTdsKH5',
  charlie: 'IKne3meq5aSn9XLyUdCD',
  george: 'JBFqnCBsd6RMkjVDRZzb',
  callum: 'N2lVS1w4EtoT3dr4eOWO',
  river: 'SAz9YHcvj6GT2YYXdXww',
  harry: 'SOYHLrjzK2X1ezoPC6cr',
  liam: 'TX3LPaxmHKxFdv7VOQHJ',
  alice: 'Xb7hH8MSUJpSbSDYk0k2',
  matilda: 'XrExE9yKIg1WjnnlVkGX',
  will: 'bIHbv24MWmeRgasZH58o',
  jessica: 'cgSgspJ2msm6clMCkdW9',
  eric: 'cjVigY5qzO86Huf0OWal',
  bella: 'hpp4J3VqNfWAUOO0d1Us',
  chris: 'iP95p4xoKVk53GoZ742B',
  brian: 'nPczCjzI2devNBz1zQrb',
  daniel: 'onwK4e9ZLuTAKqWW03F9',
  lily: 'pFZP5JQG7iQjIQuC4Bku',
  adam: 'pNInz6obpgDQGcFmaJgB',
  bill: 'pqHfZKP75CvOlQylNhV4',
  // Legacy preset aliases still served by ElevenLabs API (mapped upstream to replacement voices)
  rachel: '21m00Tcm4TlvDq8ikWAM',
  aria: '9BWtsMINqrJLrRacOk9x',
  charlotte: 'XB0fDUnXU5powFXDhCwa',
};

const ELEVENLABS_STANDARD_VOICE_ID_SET = new Set(Object.values(ELEVENLABS_PRESET_VOICE_IDS));
const ELEVENLABS_DEFAULT_VOICE_ID = ELEVENLABS_PRESET_VOICE_IDS.george!;
const OPAQUE_ELEVENLABS_VOICE_ID = /^[A-Za-z0-9]{10,64}$/;

export function isElevenLabsTtsModel(upstreamModelId: string): boolean {
  return ELEVENLABS_TTS_MODELS.has(upstreamModelId);
}

export function resolveElevenLabsVoiceId(
  voice: string | undefined,
  billing: 'managed' | 'byok' | undefined,
): { ok: true; voiceId: string } | { ok: false; error: string } {
  if (voice === undefined) {
    return { ok: true, voiceId: ELEVENLABS_DEFAULT_VOICE_ID };
  }
  const trimmed = voice.trim();
  if (!trimmed) {
    return { ok: false, error: 'ElevenLabs voice must be a non-empty preset name or voice ID.' };
  }
  const lower = trimmed.toLowerCase();
  if (Object.hasOwn(ELEVENLABS_PRESET_VOICE_IDS, lower)) {
    return { ok: true, voiceId: ELEVENLABS_PRESET_VOICE_IDS[lower]! };
  }
  if (ELEVENLABS_STANDARD_VOICE_ID_SET.has(trimmed)) {
    return { ok: true, voiceId: trimmed };
  }
  if (billing === 'byok') {
    if (OPAQUE_ELEVENLABS_VOICE_ID.test(trimmed)) {
      return { ok: true, voiceId: trimmed };
    }
    return {
      ok: false,
      error:
        'ElevenLabs voice must be a documented preset name or an alphanumeric ElevenLabs voice ID (10–64 characters).',
    };
  }
  return {
    ok: false,
    error:
      'Managed ElevenLabs TTS accepts documented standard ElevenLabs preset voices only; custom or Voice Library voice IDs may carry non-standard credit multipliers and require billing: "byok".',
  };
}

/** First-party ElevenLabs Text-to-Speech HTTP adapter (`POST /v1/text-to-speech/{voice_id}`). */
export function createElevenLabsAdapter(
  options: {
    env?: NodeJS.ProcessEnv;
    fetch?: typeof fetch;
    storeOutput?: StoreProviderOutput;
    captureOutputs?: CaptureProviderOutputs;
  } = {},
): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? fetch;

  const fields = (context: Omit<AdapterContext, 'jobId'>): readonly (keyof GenerationArguments)[] =>
    ELEVENLABS_TTS_MODELS.get(context.route.upstreamModelId)?.fields ?? [];

  function preflight(context: Omit<AdapterContext, 'jobId'>): string | null {
    const { input, route, deployment } = context;
    if (deployment.providerId !== 'elevenlabs' || deployment.id !== 'elevenlabs-undisclosed') {
      return 'Unsupported ElevenLabs deployment.';
    }
    const spec = ELEVENLABS_TTS_MODELS.get(route.upstreamModelId);
    if (!spec) return 'Unsupported ElevenLabs text-to-speech model.';
    if (input.operation !== 'text-to-speech') {
      return 'ElevenLabs routes support text-to-speech only.';
    }
    const issue = adapterInputIssue(context, spec.fields);
    if (issue) return issue;
    const args = input.input;
    if (!args.prompt || args.prompt.trim().length === 0) {
      return 'ElevenLabs text-to-speech requires non-empty text.';
    }
    if (args.prompt.length > spec.maxPrompt) {
      return `ElevenLabs ${route.upstreamModelId} accepts at most ${spec.maxPrompt.toLocaleString('en-US')} characters per request.`;
    }
    if (args.outputFormat !== undefined && args.outputFormat !== 'mp3') {
      return 'ElevenLabs text-to-speech routes output MP3.';
    }
    if (args.speed !== undefined) {
      if (!spec.speedRange) {
        return `ElevenLabs ${route.upstreamModelId} does not support speed.`;
      }
      const [min, max] = spec.speedRange;
      if (!Number.isFinite(args.speed) || args.speed < min || args.speed > max) {
        return `ElevenLabs ${route.upstreamModelId} requires speed between ${min} and ${max}.`;
      }
    }
    const voice = resolveElevenLabsVoiceId(args.voice, input.billing);
    if (!voice.ok) return voice.error;
    return null;
  }

  return {
    id: 'elevenlabs',
    supportedOperations: ['text-to-speech'],
    inputFields: fields,
    preflight,
    isConfigured: (route, deployment) =>
      route.adapter === 'elevenlabs' &&
      deployment.providerId === 'elevenlabs' &&
      deployment.id === 'elevenlabs-undisclosed' &&
      ELEVENLABS_TTS_MODELS.has(route.upstreamModelId) &&
      Boolean(env.ELEVENLABS_API_KEY && (options.captureOutputs || options.storeOutput)),
    async submit(context) {
      const issue = preflight(context);
      if (issue) throw new SubmissionRejected(issue);
      const apiKey = env.ELEVENLABS_API_KEY;
      if (!apiKey || !(options.captureOutputs || options.storeOutput)) {
        throw new SubmissionRejected(
          'Configure ELEVENLABS_API_KEY and a private output store for ElevenLabs.',
        );
      }

      const { route, input } = context;
      const args = input.input;
      const voice = resolveElevenLabsVoiceId(args.voice, input.billing);
      if (!voice.ok) throw new SubmissionRejected(voice.error);

      const bytes = await submitProviderBytes(
        request,
        'ElevenLabs',
        `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice.voiceId)}?output_format=mp3_44100_128`,
        {
          'xi-api-key': apiKey,
          Accept: 'audio/mpeg',
        },
        {
          text: args.prompt,
          model_id: route.upstreamModelId,
          ...(args.speed !== undefined ? { voice_settings: { speed: args.speed } } : {}),
        },
        { timeoutMs: 90_000, maxBytes: 48_000_000 },
      );

      if (bytes.byteLength === 0 || detectedMediaType(bytes) !== 'audio/mpeg') {
        throw new SubmissionUnknown('Generated audio did not match the requested MP3 format.');
      }

      // ElevenLabs' `character-cost` response header reports plan-denominated account credits
      // rather than raw characters or USD (live-verified 2026-12-14: 0.4 credits/char on $0.08/1k
      // models and 0.2 credits/char on $0.04/1k models on Starter). Return `null` so verified MP3
      // delivery settles deterministically via OpenGen's opaque published-tariff path at the exact
      // ElevenAPI list rate while leaving supplier-invoice cost reconciliation independent.
      return {
        immediateResult: await persistInlineOutput(options, context, bytes, 'audio/mpeg', null),
      };
    },
    async poll() {
      throw new Error(
        'ElevenLabs text-to-speech returns a synchronous result, not a pollable task.',
      );
    },
  };
}
