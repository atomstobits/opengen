import type { Deployment, GenerationArguments } from '@media-router/contracts';
import {
  adapterInputIssue,
  SubmissionUnknown,
  type AdapterContext,
  type ProviderAdapter,
} from './adapters.js';
import { persistInlineOutput, type CaptureProviderOutputs } from './adapter-output.js';
import type { StoreProviderOutput } from './openai.js';
import { detectedMediaType } from './output.js';
import { providerObject, submitProviderBytes } from './provider-http.js';
import {
  classifyProviderErrorBody,
  configurationRejected,
  credentialsRejected,
  hasNonZeroUsage,
  preflightRejected,
} from './failure-classification.js';

const BYTEPLUS_TTS_MODEL = 'dola-seed-tts-3.0';
const BYTEPLUS_DEFAULT_VOICE = 'multi_female_stokie_v3_uranus_bigtts';
/**
 * Verified 1:1 mapping between fal short Seed TTS 3.0 voice names (`*_en` / `*_zh`) and
 * official BytePlus Voice Seed TTS 3.0 `voice_id` values (`multi_*_v3_uranus_bigtts`).
 * Keeps Playground presets and cross-provider fallback between BytePlus Voice and fal consistent.
 */
const SEED_TTS_3_VOICE_PAIRS = [
  ['stokie_en', 'multi_female_stokie_v3_uranus_bigtts'],
  ['elspeth_en', 'multi_female_stokieukaudiobook_v3_uranus_bigtts'],
  ['dacey_en', 'multi_female_dacey_v3_uranus_bigtts'],
  ['jane_en', 'multi_female_jane_v3_uranus_bigtts'],
  ['dylan_en', 'multi_male_yangguangjieshuonan_v3_uranus_bigtts'],
  ['tim_en', 'multi_male_tim_v3_uranus_bigtts'],
  ['jamie_en', 'multi_male_jamie_v3_uranus_bigtts'],
  ['natasha_en', 'multi_female_natasha_v3_uranus_bigtts'],
  ['owen_en', 'multi_male_mpho_v3_uranus_bigtts'],
  ['mason_en', 'multi_male_livesteve_v3_uranus_bigtts'],
  ['blair_en', 'multi_female_nadia_v3_uranus_bigtts'],
  ['sarah_en', 'multi_female_sarah_v3_uranus_bigtts'],
  ['ryan_en', 'multi_male_ryan_v3_uranus_bigtts'],
  ['russell_en', 'multi_male_russell_v3_uranus_bigtts'],
  ['tuanzi_zh', 'multi_female_tuanzi_v3_uranus_bigtts'],
  ['skye_en', 'multi_female_skye_v3_uranus_bigtts'],
  ['rachel_en', 'multi_female_rachel_p1_v3_uranus_bigtts'],
  ['marcus_en', 'multi_male_marcus_v3_uranus_bigtts'],
  ['nora_en', 'multi_female_wens_v3_uranus_bigtts'],
] as const;

const FAL_TO_BYTEPLUS_SEED_TTS_3_VOICE = new Map<string, string>(SEED_TTS_3_VOICE_PAIRS);
const BYTEPLUS_TO_FAL_SEED_TTS_3_VOICE = new Map<string, string>(
  SEED_TTS_3_VOICE_PAIRS.map(([falId, byteplusId]) => [byteplusId, falId]),
);
const LEGACY_BYTEPLUS_TTS_2_TO_3_VOICE = new Map<string, { byteplus: string; fal: string }>([
  [
    'en_female_jane_uranus_bigtts',
    { byteplus: 'multi_female_jane_v3_uranus_bigtts', fal: 'jane_en' },
  ],
]);

export function resolveBytePlusSeedTts3Voice(voice?: string): string {
  const trimmed = voice?.trim();
  if (!trimmed) return BYTEPLUS_DEFAULT_VOICE;
  return (
    FAL_TO_BYTEPLUS_SEED_TTS_3_VOICE.get(trimmed) ??
    LEGACY_BYTEPLUS_TTS_2_TO_3_VOICE.get(trimmed)?.byteplus ??
    trimmed
  );
}

export function resolveFalSeedTts3Voice(voice?: string): string {
  const trimmed = voice?.trim();
  if (!trimmed) return 'stokie_en';
  return (
    BYTEPLUS_TO_FAL_SEED_TTS_3_VOICE.get(trimmed) ??
    LEGACY_BYTEPLUS_TTS_2_TO_3_VOICE.get(trimmed)?.fal ??
    trimmed
  );
}
interface BytePlusVoiceDeploymentConfig {
  baseUrl: string;
  credentialEnv: 'BYTEPLUS_VOICE_AP_SOUTHEAST_1_API_KEY' | 'BYTEPLUS_VOICE_EU_WEST_API_KEY';
}

const BYTEPLUS_VOICE_DEPLOYMENTS: Record<string, BytePlusVoiceDeploymentConfig> = {
  'byteplus-voice-ap-southeast-1': {
    baseUrl: 'https://voice.ap-southeast-1.bytepluses.com',
    credentialEnv: 'BYTEPLUS_VOICE_AP_SOUTHEAST_1_API_KEY',
  },
  'byteplus-voice-eu-west': {
    baseUrl: 'https://voice.eu-west.bytepluses.com',
    credentialEnv: 'BYTEPLUS_VOICE_EU_WEST_API_KEY',
  },
};
/** A voice name that only fal knows. BytePlus IDs, listed or cloned, do not end in a language. */
const FAL_VOICE = /^[a-z0-9_]+_(?:en|zh|ja|ko|id|es|fr|de|it)$/;
const SAFE_VOICE_SEGMENT = /^[A-Za-z0-9._-]{1,120}$/;

export function byteplusVoiceApiKey(
  deployment: Pick<Deployment, 'id' | 'providerId'>,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  if (deployment.providerId !== 'byteplus') return null;
  const config = BYTEPLUS_VOICE_DEPLOYMENTS[deployment.id];
  if (!config) return null;
  const key = env[config.credentialEnv]?.trim();
  return key ? key : null;
}

export function isBytePlusTtsModel(upstreamModelId: string): boolean {
  return upstreamModelId === BYTEPLUS_TTS_MODEL;
}

const ttsFields: readonly (keyof GenerationArguments)[] = [
  'prompt',
  'outputFormat',
  'voice',
  'speed',
  'systemPrompt',
];

export function createBytePlusTtsAdapter(
  options: {
    env?: NodeJS.ProcessEnv;
    fetch?: typeof fetch;
    storeOutput?: StoreProviderOutput;
    captureOutputs?: CaptureProviderOutputs;
  } = {},
): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? fetch;

  function preflight(context: Omit<AdapterContext, 'jobId'>): string | null {
    const { input, route, deployment } = context;
    if (
      deployment.providerId !== 'byteplus' ||
      !BYTEPLUS_VOICE_DEPLOYMENTS[deployment.id] ||
      !isBytePlusTtsModel(route.upstreamModelId)
    )
      return 'Unsupported BytePlus Voice deployment or model.';
    if (input.operation !== 'text-to-speech')
      return 'BytePlus Voice Seed TTS 3.0 supports text-to-speech only.';
    const issue = adapterInputIssue(context, ttsFields);
    if (issue) return issue;
    const args = input.input;
    if (!args.prompt || args.prompt.trim().length === 0)
      return 'BytePlus Voice Seed TTS 3.0 requires non-empty text.';
    if (args.prompt.length > 10_000)
      return 'BytePlus Voice Seed TTS 3.0 accepts at most 10,000 characters.';
    if (args.outputFormat !== undefined && args.outputFormat !== 'mp3')
      return 'BytePlus Voice Seed TTS 3.0 outputs MP3.';
    if (
      args.speed !== undefined &&
      (!Number.isFinite(args.speed) || args.speed < 0.5 || args.speed > 2)
    )
      return 'BytePlus Voice Seed TTS 3.0 speed must be between 0.5 and 2.0.';
    if (args.voice !== undefined) {
      const trimmed = args.voice.trim();
      if (!SAFE_VOICE_SEGMENT.test(trimmed) || trimmed === '.' || trimmed === '..')
        return 'BytePlus Voice voice ID must contain only letters, digits, dots, hyphens, or underscores.';
      if (FAL_VOICE.test(resolveBytePlusSeedTts3Voice(trimmed)))
        return `BytePlus does not have the voice ${trimmed}. Use an ID from its Seed TTS 3.0 voice list, such as multi_female_jane_v3_uranus_bigtts.`;
    }
    return null;
  }

  return {
    id: 'byteplus',
    supportedOperations: ['text-to-speech'],
    inputFields: () => ttsFields,
    preflight,
    isConfigured: (route, deployment) =>
      route.adapter === 'byteplus' &&
      deployment.providerId === 'byteplus' &&
      isBytePlusTtsModel(route.upstreamModelId) &&
      Boolean(
        byteplusVoiceApiKey(deployment, env) && (options.captureOutputs || options.storeOutput),
      ),
    async submit(context) {
      const issue = preflight(context);
      if (issue) throw preflightRejected(issue);
      const config = BYTEPLUS_VOICE_DEPLOYMENTS[context.deployment.id];
      const apiKey = byteplusVoiceApiKey(context.deployment, env);
      if (!config || !apiKey)
        throw credentialsRejected(
          `Configure ${config?.credentialEnv ?? 'a regional BytePlus Voice API key'} for BytePlus Voice.`,
        );
      if (!(options.captureOutputs || options.storeOutput))
        throw configurationRejected('Configure a private output store for BytePlus Voice.');
      const baseUrl = config.baseUrl;
      const args = context.input.input;
      const voiceId = resolveBytePlusSeedTts3Voice(args.voice);
      const voiceSettings: Record<string, unknown> = {};
      if (args.speed !== undefined) voiceSettings.speed = args.speed;
      if (args.systemPrompt !== undefined) voiceSettings.instructions = [args.systemPrompt];

      const raw = await submitProviderBytes(
        request,
        'BytePlus Voice',
        `${baseUrl}/api/v3/text-to-speech/${encodeURIComponent(voiceId)}/streaming`,
        {
          'X-Api-Key': apiKey,
          'X-Request-Id': context.jobId,
        },
        {
          text: args.prompt,
          model_id: BYTEPLUS_TTS_MODEL,
          output_format: {
            format: 'mp3',
            sample_rate: 24_000,
            bit_rate: 160_000,
          },
          enable_subtitle: false,
          ...(Object.keys(voiceSettings).length > 0 ? { voice_settings: voiceSettings } : {}),
        },
        {
          timeoutMs: 90_000,
          maxBytes: 48_000_000,
          providerKind: 'byteplus',
          renewSubmissionLease: context.renewSubmissionLease,
          leaseMs: context.submissionLeaseMs,
        },
      );

      const audioChunks: Buffer[] = [];
      let finished = false;
      for (const line of raw.toString('utf8').split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let parsed: Record<string, unknown>;
        try {
          parsed = providerObject(JSON.parse(trimmed));
        } catch {
          throw new SubmissionUnknown(
            'BytePlus Voice returned an unreadable audio stream event. Billing requires reconciliation.',
          );
        }
        if (parsed.event === 'audio') {
          if (
            typeof parsed.audio !== 'string' ||
            !parsed.audio ||
            !/^[A-Za-z0-9+/]+={0,2}$/.test(parsed.audio) ||
            parsed.audio.length % 4 !== 0
          ) {
            throw new SubmissionUnknown(
              'BytePlus Voice returned a malformed audio chunk. Billing requires reconciliation.',
            );
          }
          audioChunks.push(Buffer.from(parsed.audio, 'base64'));
        } else if (parsed.event === 'error') {
          const classified = classifyProviderErrorBody(parsed, { provider: 'byteplus' });
          const hasUsage = hasNonZeroUsage(parsed.usage, [
            'characters',
            'duration_ms',
            'total_tokens',
          ]);
          const confirmedZeroBill =
            audioChunks.length === 0 && classified.failureCategory !== 'unknown' && !hasUsage;
          return {
            immediateResult: {
              status: 'failed',
              failureCategory: classified.failureCategory,
              structuredError: classified.structuredError,
              error: classified.error,
              billedCostMicros: confirmedZeroBill ? 0 : null,
              ...(confirmedZeroBill ? { verifiedZeroBill: true } : {}),
            },
          };
        } else if (parsed.event === 'final') {
          finished = parsed.is_final === true && parsed.reason === 'TTS_STREAM_FINAL_REASON_CLOSED';
        }
      }

      if (!finished || audioChunks.length === 0) {
        throw new SubmissionUnknown(
          'BytePlus Voice returned an incomplete audio stream. Billing requires reconciliation.',
        );
      }
      const bytes = Buffer.concat(audioChunks);
      if (bytes.byteLength === 0 || detectedMediaType(bytes) !== 'audio/mpeg') {
        throw new SubmissionUnknown('Generated audio did not match the requested MP3 format.');
      }

      return {
        immediateResult: await persistInlineOutput(options, context, bytes, 'audio/mpeg', null),
      };
    },
    async poll() {
      throw new Error(
        'BytePlus Voice HTTP streaming returns a synchronous result, not a pollable task.',
      );
    },
  };
}
