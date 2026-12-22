import type { GenerationArguments, Operation, Source } from './index';

export const seedAudioId = 'bytedance/seed-audio-1.5';
export const translationLanguages = [
  'zh',
  'en',
  'ja',
  'ko',
  'de',
  'fr',
  'pt-BR',
  'th',
  'id',
  'vi',
  'ms',
  'fil',
  'it',
  'ru',
  'nl',
  'pl',
  'tr',
  'sv',
  'es-ES',
  'es-MX',
  'ar',
  'pt-PT',
  'fi',
  'da',
  'no',
  'cs',
  'hu',
  'el',
  'ro',
  'hi',
] as const;
export const audioCapabilityIds = [
  'speech',
  'narration',
  'voice-cloning',
  'voice-design',
  'voice-direction',
  'custom-voice-id',
  'expressive-voice',
  'vocal-effects',
  'expressive-tags',
  'dialogue',
  'music',
  'ambience',
  'sound-effects',
  'image-to-audio',
  'video-dubbing',
  'video-translation',
  'audio-separation',
  'native-audio',
  'low-latency',
] as const;
export type AudioCapability = (typeof audioCapabilityIds)[number];
export interface AudioLifecycle {
  status: 'deprecated';
  shutdownOn?: string;
  recommendation: string;
  source: Source;
}
const lifecycle: Record<string, AudioLifecycle> = {
  'openai/gpt-4o-mini-tts': {
    status: 'deprecated',
    shutdownOn: '2027-01-06',
    recommendation:
      'OpenAI recommends GPT Realtime 2.1 Mini. Migration requires a different API workflow.',
    source: { url: 'https://developers.openai.com/api/docs/deprecations', checkedAt: '2026-12-22' },
  },
  'elevenlabs/turbo-v2.5': {
    status: 'deprecated',
    recommendation: 'ElevenLabs recommends Eleven Flash v2.5 for new requests.',
    source: { url: 'https://elevenlabs.io/docs/overview/models', checkedAt: '2026-12-22' },
  },
};
const audioTraits: Record<string, AudioCapability[]> = {
  'openai/gpt-4o-mini-tts': ['voice-direction'],
  'minimax/speech-02-hd': [],
  'minimax/speech-2.8-hd': ['expressive-tags', 'vocal-effects'],
  'minimax/speech-2.8-turbo': ['expressive-tags', 'vocal-effects', 'low-latency'],
  'alibaba/cosyvoice-v3-flash': ['low-latency', 'voice-cloning'],
  'alibaba/cosyvoice-v3-plus': ['voice-cloning', 'expressive-voice'],
  'qwen/qwen3-tts-flash': [],
  'qwen/qwen3-tts': ['voice-direction', 'voice-cloning', 'voice-design'],
  'xai/grok-tts': ['expressive-tags', 'custom-voice-id'],
  'bytedance/seed-tts-3.0': ['expressive-tags', 'voice-direction'],
  [seedAudioId]: [
    'music',
    'ambience',
    'sound-effects',
    'dialogue',
    'voice-cloning',
    'image-to-audio',
    'audio-separation',
    'video-dubbing',
    'video-translation',
  ],
  'elevenlabs/eleven-v4': ['expressive-tags', 'expressive-voice', 'dialogue'],
  'elevenlabs/eleven-v4-turbo': ['expressive-tags', 'expressive-voice', 'low-latency'],
  'elevenlabs/eleven-v3': ['expressive-tags', 'expressive-voice', 'dialogue'],
  'elevenlabs/multilingual-v2': [],
  'elevenlabs/turbo-v2.5': ['low-latency'],
  'elevenlabs/flash-v2.5': ['low-latency'],
};
export function audioModelInfo(id: string): {
  audioCapabilities?: AudioCapability[];
  lifecycle?: AudioLifecycle;
} {
  const traits = audioTraits[id];
  if (!traits) return {};
  const audioCapabilities: AudioCapability[] = ['speech', 'narration', ...traits];
  return { audioCapabilities, ...(lifecycle[id] ? { lifecycle: lifecycle[id] } : {}) };
}
export function audioCapabilityLabel(capability: AudioCapability) {
  if (capability === 'custom-voice-id') return 'Custom voice ID · direct xAI';
  return capability === 'dialogue'
    ? 'Multi-speaker dialogue'
    : capability.replaceAll('-', ' ').replace(/^./, (c) => c.toUpperCase());
}
export function audioSearchTerms(c: AudioCapability) {
  const extra: Partial<Record<AudioCapability, string[]>> = {
    'sound-effects': ['sfx', 'foley'],
    'audio-separation': ['stem separation', 'split stems', 'isolate vocals'],
    'expressive-tags': ['speech tags', 'audio tags', 'emotion'],
    'voice-cloning': ['clone voice', 'voice clone'],
    'voice-design': ['design a voice'],
    'custom-voice-id': ['custom voices', 'custom voice'],
    'voice-direction': ['style instructions'],
    narration: ['voiceover', 'voice over'],
    music: ['soundtrack', 'instrumental', 'score'],
    dialogue: ['multi speaker', 'conversation'],
    ambience: ['ambient sound'],
  };
  return [c, c.replaceAll('-', ' '), audioCapabilityLabel(c), ...(extra[c] ?? [])];
}
export const audioTaskLabels = {
  'voice-cloning': 'Voice cloning',
  'voice-design': 'Voice design',
  'image-to-audio': 'Image to audio',
  'audio-separation': 'Stem separation',
  'video-dubbing': 'Video dubbing',
  'video-translation': 'Video translation',
  'text-to-dialogue': 'Multi-speaker dialogue',
} as const;
export type AudioTask = keyof typeof audioTaskLabels;
export const isAudioTask = (op: string): op is AudioTask => Object.hasOwn(audioTaskLabels, op);
export const falAudioTasks = ['audio-separation', 'video-dubbing', 'video-translation'] as const;
export const isFalAudioTask = (op: string): op is (typeof falAudioTasks)[number] =>
  falAudioTasks.some((x) => x === op);
export const audioTaskSources: Record<AudioTask, string> = {
  'audio-separation': 'https://fal.ai/models/bytedance/seed-audio-1.5/stem-separation/api',
  'video-dubbing': 'https://fal.ai/models/bytedance/seed-audio-1.5/video-dubbing/api',
  'video-translation': 'https://fal.ai/models/bytedance/seed-audio-1.5/video-translation/api',
  'text-to-dialogue': 'https://elevenlabs.io/docs/api-reference/text-to-dialogue/convert',
  'voice-design': 'https://replicate.com/qwen/qwen3-tts/api/schema',
  'voice-cloning': 'https://replicate.com/qwen/qwen3-tts/api/schema',
  'image-to-audio': 'https://fal.ai/seed-audio-1.5',
};
export function audioTasksFor(id: string, adapter?: string | null): AudioTask[] {
  if (id === seedAudioId)
    return [
      'voice-cloning',
      'image-to-audio',
      ...(!adapter || adapter === 'fal' ? falAudioTasks : []),
    ];
  if (id === 'qwen/qwen3-tts') return ['voice-cloning', 'voice-design'];
  if (id === 'alibaba/cosyvoice-v3-plus' || id === 'alibaba/cosyvoice-v3-flash')
    return ['voice-cloning'];
  if (
    (id === 'elevenlabs/eleven-v3' || id === 'elevenlabs/eleven-v4') &&
    (!adapter || adapter === 'elevenlabs')
  )
    return ['text-to-dialogue'];
  return [];
}
export function taskCapabilities(id: string, operation: Operation): AudioCapability[] {
  if (operation === 'text-to-dialogue') return ['dialogue', 'expressive-tags'];
  if (isAudioTask(operation)) return [operation];
  const traits = audioModelInfo(id).audioCapabilities ?? [];
  if (operation === 'text-to-audio')
    return traits.filter((t) => !isAudioTask(t) || t === 'image-to-audio' || t === 'voice-cloning');
  if (operation === 'text-to-speech')
    return traits.filter(
      (t) =>
        ![
          'dialogue',
          'music',
          'sound-effects',
          'ambience',
          'image-to-audio',
          'voice-design',
          'audio-separation',
          'video-dubbing',
          'video-translation',
        ].includes(t),
    );
  return [];
}
export function parseDialogue(prompt: string) {
  const turns = prompt
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => {
      const i = line.indexOf(':');
      return { voice: i > 0 ? line.slice(0, i).trim() : '', text: line.slice(i + 1).trim() };
    });
  if (
    turns.length < 2 ||
    turns.some((t) => !t.voice || !t.text) ||
    new Set(turns.map((t) => t.voice.toLowerCase())).size > 10 ||
    turns.reduce((n, t) => n + t.text.length, 0) > 2000
  )
    return null;
  return turns;
}
export function spokenText(operation: Operation, prompt: string) {
  return operation === 'text-to-dialogue'
    ? (parseDialogue(prompt)
        ?.map((t) => t.text)
        .join('') ?? '')
    : prompt;
}
export function audioTaskExample(operation: AudioTask): GenerationArguments {
  const asset = { assetKey: 'REPLACE_WITH_OWNED_ASSET_KEY' };
  switch (operation) {
    case 'voice-design':
      return {
        prompt: 'The first train leaves at dawn.',
        systemPrompt:
          'A soft, low adult voice with a relaxed pace and a warm, slightly rough texture.',
      };
    case 'voice-cloning':
      return { prompt: 'The first train leaves at dawn.', references: [{ type: 'audio', asset }] };
    case 'image-to-audio':
      return {
        prompt: '[Create natural ambience for this scene. No speech.]',
        references: [{ type: 'image', asset }],
      };
    case 'audio-separation':
      return { references: [{ type: 'audio', asset }] };
    case 'video-dubbing':
      return {
        sourceVideo: asset,
        prompt: '[Quiet, measured delivery] The first train leaves at dawn.',
      };
    case 'video-translation':
      return { sourceVideo: asset, targetLanguage: 'fr' };
    case 'text-to-dialogue':
      return { prompt: 'George: What time is the train?\nSarah: It leaves at dawn.' };
  }
}
// The workspace supports at most 15 independently addressable generation outputs.
export const maxStemOutputs = 15;
export const seedMediaLimits = {
  maxSeconds: 360,
  maxDubSeconds: 720,
  stemMicrosPerMinute: 50000,
  dubMicrosPerSecond: 10000,
  translationMicrosPerSecond: 15000,
};
// Only settle measured service. An estimate or a maximum reservation is never
// evidence that the corresponding duration/number of stems was delivered.
export function seedMediaCost(operation: Operation, seconds: number, stems = 1) {
  if (
    !Number.isFinite(seconds) ||
    seconds <= 0 ||
    seconds >
      (operation === 'video-dubbing' ? seedMediaLimits.maxDubSeconds : seedMediaLimits.maxSeconds)
  )
    return null;
  if (operation === 'audio-separation') {
    if (!Number.isSafeInteger(stems) || stems < 1 || stems > maxStemOutputs) return null;
    return Math.ceil(
      Number(((seconds * stems * seedMediaLimits.stemMicrosPerMinute) / 60).toFixed(6)),
    );
  }
  if (operation === 'video-dubbing' || operation === 'video-translation')
    return Math.ceil(
      Number(
        (
          seconds *
          (operation === 'video-dubbing'
            ? seedMediaLimits.dubMicrosPerSecond
            : seedMediaLimits.translationMicrosPerSecond)
        ).toFixed(6),
      ),
    );
  return null;
}
