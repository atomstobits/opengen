import { isDeepStrictEqual } from 'node:util';
import { promptCharacterCount } from '@media-router/contracts/generation';
import { parseDialogue } from '@media-router/contracts';
import type { GenerationArguments } from '@media-router/contracts';
import {
  adapterInputIssue,
  SubmissionRejected,
  SubmissionUnknown,
  type AdapterContext,
  type ProviderAdapter,
} from './adapters.js';
import { persistInlineOutput, type CaptureProviderOutputs } from './adapter-output.js';
import {
  configurationRejected,
  credentialsRejected,
  preflightRejected,
} from './failure-classification.js';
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
      maxPrompt: 100_000,
    },
  ],
  [
    'eleven_v4_turbo',
    {
      fields: ['prompt', 'outputFormat', 'voice'],
      maxPrompt: 100_000,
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
 * Both `billing: "managed"` and `billing: "byok"` accept only these documented standard preset
 * names/IDs so every executable voice option maintains full managed-billing parity without
 * unquoted Voice Library credit multipliers.
 */
export const ELEVENLABS_PRESET_VOICE_IDS: Readonly<Record<string, string>> = {
  // Active premade voices verified via GET /v1/voices (2026-12-14)
  roger: 'CwhRBWXzGAHq8TQ4Fs17',
  sarah: 'EXAVITQu4vr4xnSDxMaL',
  laura: 'FGY2WhTYpPnrIDTdsKH5',
  charlie: 'IKne3meq5aSn9XLyUdCD',
  george: 'JBFqnCBsd6RMkjVDRZzb',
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

const ELEVENLABS_DEFAULT_VOICES_END = Date.parse('2026-12-31T00:00:00Z');

/**
 * ElevenLabs stops serving its Default voices on 2026-12-31. This is its own table of the voice
 * that replaces each one, by the old name. Until that day no voice suits every account: one opened
 * since March 2026 does not have the old voices, and a free one cannot use the replacements, which
 * are Voice Library voices, through the API. So an old name asks for the old voice first.
 * https://elevenlabs.io/docs/help-center/product/voices/my-voices/what-are-default-voices
 *
 * Checked against its Voice Library on 2026-12-23, with two differences from the table:
 * - Adam and Bella are not in the table. The library has both under their old names.
 * - The table gives fs2OqxduwXgp9foh2xjK for Callum. The library does not have it and a request
 *   for it gets `voice_not_found`, so we do not offer Callum at any supplier.
 */
const ELEVENLABS_REPLACEMENTS: Readonly<Record<string, readonly [name: string, id: string]>> = {
  roger: ['darian', 'gOupLcAkjEnguROwi4oS'],
  sarah: ['talia', 'OZ0L6eISlOejga3XjDFt'],
  laura: ['elara', 'WQP7cQUF5aAS6Axh5yaa'],
  charlie: ['baxter', 'jSuBIjxMKhqIfb0wCK1F'],
  george: ['eldrin', '6WwXjDDEMyNmFG95zycZ'],
  river: ['elowen', 'dvbL7qkNGZY1IqPGZAjM'],
  harry: ['kaelen', '10NkTYmU7tSz3Kkl3Lex'],
  liam: ['lawrence', 'ktkP7Nsj67dw2zcplQYt'],
  alice: ['alicia', 'BFd5oBc2DDna33pSi4Gf'],
  matilda: ['maisie', 'QtY3JBOUKEB5xzrRfOKc'],
  will: ['warren', '7QN34D2r3hCNwbOYIeK0'],
  jessica: ['jade', 'g7LVvkPWALzPxOQbF6OE'],
  eric: ['eddie', 'l7kNoIfnJKPg7779LI2t'],
  chris: ['caleb', 'AaOhDHYJ1XLZk74lXhdE'],
  brian: ['sawyer', '8dEUmyPMdDdK91vboYih'],
  daniel: ['finley', 'fnYMz3F5gMEDGMWcH1ex'],
  lily: ['florence', '22N9cF8z0o7y23njdyaY'],
  bill: ['wyatt', 'FrS6cKLB1wg4WYgPa9GW'],
  adam: ['adam', 'eGSd0uV8dNQnZuEEX9lu'],
  bella: ['bella', 'dsigZNN9uZvzbZVKvb6a'],
};
/** ElevenLabs sends the IDs of these older voices on to the replacement, and gives no new ID. */
const ELEVENLABS_FORWARDED = { rachel: 'janet', aria: 'zoe', charlotte: 'helen' } as const;

/** The ID that lasts, for an old name, an old ID, a new name or a new ID. */
const ELEVENLABS_CURRENT_VOICE_IDS = new Map<string, string>([
  ...Object.entries(ELEVENLABS_REPLACEMENTS).flatMap(([oldName, [name, id]]) =>
    [oldName, ELEVENLABS_PRESET_VOICE_IDS[oldName]!, name, id].map((key) => [key, id] as const),
  ),
  ...Object.entries(ELEVENLABS_FORWARDED).map(
    ([oldName, name]) => [name, ELEVENLABS_PRESET_VOICE_IDS[oldName]!] as const,
  ),
]);

/** The voice that lasts, by an old or a new name or ID, where it has an ID of its own. */
export function elevenLabsReplacement(
  voice: string,
): readonly [name: string, id: string] | undefined {
  const id =
    ELEVENLABS_CURRENT_VOICE_IDS.get(voice) ??
    ELEVENLABS_CURRENT_VOICE_IDS.get(voice.toLowerCase());
  return Object.values(ELEVENLABS_REPLACEMENTS).find((replacement) => replacement[1] === id);
}

/** Callum, and the replacement that ElevenLabs published for it but does not serve. */
const ELEVENLABS_ENDED_VOICE_IDS = ['N2lVS1w4EtoT3dr4eOWO', 'fs2OqxduwXgp9foh2xjK'];

/** The ID of a voice that is not ours, for suppliers that take any. An ID has 20 letters and digits. */
export const isOtherElevenLabsVoiceId = (voice: string) =>
  /^[a-z0-9]{16,}$/i.test(voice) && !ELEVENLABS_ENDED_VOICE_IDS.includes(voice);

export function isElevenLabsTtsModel(upstreamModelId: string): boolean {
  return ELEVENLABS_TTS_MODELS.has(upstreamModelId);
}

function resolveElevenLabsVoiceId(
  voice: string | undefined,
): { ok: true; voiceId: string } | { ok: false; error: string } {
  if (voice === undefined) {
    return { ok: true, voiceId: ELEVENLABS_DEFAULT_VOICE_ID };
  }
  const trimmed = voice.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: 'ElevenLabs voice must be a non-empty standard preset name or voice ID.',
    };
  }
  const lower = trimmed.toLowerCase();
  if (Object.hasOwn(ELEVENLABS_PRESET_VOICE_IDS, lower)) {
    return { ok: true, voiceId: ELEVENLABS_PRESET_VOICE_IDS[lower]! };
  }
  if (ELEVENLABS_STANDARD_VOICE_ID_SET.has(trimmed)) {
    return { ok: true, voiceId: trimmed };
  }
  return {
    ok: false,
    error:
      'ElevenLabs TTS routes accept documented standard ElevenLabs preset voices only (for example Eldrin, Talia, Darian, Elara, Baxter, or their voice IDs). Custom voices and other Voice Library voices are not supported.',
  };
}

/** For ElevenLabs itself: the voice that lasts. */
function currentVoiceId(voice = 'eldrin'): ReturnType<typeof resolveElevenLabsVoiceId> {
  const key = voice.trim();
  const voiceId =
    ELEVENLABS_CURRENT_VOICE_IDS.get(key) ?? ELEVENLABS_CURRENT_VOICE_IDS.get(key.toLowerCase());
  return voiceId ? { ok: true, voiceId } : resolveElevenLabsVoiceId(voice);
}

/** The voice to ask for first: the old one while ElevenLabs still serves it, then the one that lasts. */
export function firstElevenLabsVoiceId(
  voice?: string,
): ReturnType<typeof resolveElevenLabsVoiceId> {
  const old = resolveElevenLabsVoiceId(voice);
  return old.ok && Date.now() < ELEVENLABS_DEFAULT_VOICES_END ? old : currentVoiceId(voice);
}

/** ElevenLabs refused before it made or charged anything, because the account lacks the voice. */
const lacksVoice = (error: unknown) =>
  error instanceof SubmissionRejected && error.providerCode === 'unsupported_voice';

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
    if (
      input.operation === 'text-to-dialogue' &&
      ['eleven_v3', 'eleven_v4'].includes(route.upstreamModelId)
    ) {
      const turns = parseDialogue(input.input.prompt ?? '');
      if (!turns || turns.some((t) => !currentVoiceId(t.voice).ok))
        return 'Use one standard ElevenLabs voice and line of dialogue per turn.';
      return adapterInputIssue(context, ['prompt', 'outputFormat']);
    }
    if (input.operation !== 'text-to-speech') {
      return 'ElevenLabs routes support text-to-speech only.';
    }
    const issue = adapterInputIssue(context, spec.fields);
    if (issue) return issue;
    const args = input.input;
    if (!args.prompt || args.prompt.trim().length === 0) {
      return 'ElevenLabs text-to-speech requires non-empty text.';
    }
    if (promptCharacterCount(input.modelId, input.operation, args.prompt) > spec.maxPrompt) {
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
    const voice = currentVoiceId(args.voice);
    if (!voice.ok) return voice.error;
    return null;
  }

  return {
    id: 'elevenlabs',
    supportedOperations: ['text-to-speech', 'text-to-dialogue'],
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
      if (issue) throw preflightRejected(issue);
      const apiKey = env.ELEVENLABS_API_KEY;
      if (!apiKey) throw credentialsRejected('Configure ELEVENLABS_API_KEY for ElevenLabs.');
      if (!(options.captureOutputs || options.storeOutput)) {
        throw configurationRejected('Configure a private output store for ElevenLabs.');
      }

      const { route, input } = context;
      const args = input.input;
      const spec = ELEVENLABS_TTS_MODELS.get(route.upstreamModelId)!;
      const requestWith = (voiceIdOf: typeof currentVoiceId) => {
        const idOf = (name?: string) => {
          const voice = voiceIdOf(name);
          if (!voice.ok) throw preflightRejected(voice.error);
          return voice.voiceId;
        };
        const settings = {
          model_id: route.upstreamModelId,
          ...(args.speed !== undefined ? { voice_settings: { speed: args.speed } } : {}),
        };
        const turns =
          input.operation === 'text-to-dialogue' ? parseDialogue(args.prompt!) : undefined;
        return turns
          ? {
              path: 'text-to-dialogue',
              body: {
                inputs: turns.map((t) => ({ voice_id: idOf(t.voice), text: t.text })),
                ...settings,
              },
            }
          : {
              path: `text-to-speech/${encodeURIComponent(idOf(args.voice))}`,
              body: { text: args.prompt, ...settings },
            };
      };
      const send = ({ path, body }: ReturnType<typeof requestWith>) =>
        submitProviderBytes(
          request,
          'ElevenLabs',
          `https://api.elevenlabs.io/v1/${path}?output_format=mp3_44100_128`,
          {
            'xi-api-key': apiKey,
            Accept: 'audio/mpeg',
          },
          body,
          {
            timeoutMs: spec.maxPrompt === 100_000 ? 300_000 : 90_000,
            maxBytes: spec.maxPrompt === 100_000 ? 200_000_000 : 48_000_000,
            renewSubmissionLease: context.renewSubmissionLease,
            leaseMs: context.submissionLeaseMs,
          },
        );
      const first = requestWith(firstElevenLabsVoiceId);
      const lasting = requestWith(currentVoiceId);
      const bytes = await send(first).catch((error: unknown) => {
        if (!lacksVoice(error) || isDeepStrictEqual(first, lasting)) throw error;
        return send(lasting);
      });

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
