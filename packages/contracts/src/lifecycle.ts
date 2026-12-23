import type { Source } from './index';

export interface ModelLifecycle {
  status: 'deprecated';
  /** The day the maker stops the model. Leave it out while the maker has given no date. */
  shutdownOn?: string;
  recommendation: string;
  source: Source;
}

const alibabaNotice: Source = {
  url: 'https://www.alibabacloud.com/en/notice/detail?_p_lc=1&id=2345',
  checkedAt: '2026-12-23',
};
const googleNotice: Source = {
  url: 'https://ai.google.dev/gemini-api/docs/deprecations',
  checkedAt: '2026-12-23',
};
const openaiNotice: Source = {
  url: 'https://developers.openai.com/api/docs/deprecations',
  checkedAt: '2026-12-23',
};

/** Models that their maker is withdrawing, from the maker's own page. */
export const modelLifecycles: Record<string, ModelLifecycle> = {
  'openai/gpt-4o-mini-tts': {
    status: 'deprecated',
    shutdownOn: '2027-01-06',
    recommendation:
      'OpenAI recommends GPT Realtime 2.1 Mini. Migration requires a different API workflow.',
    source: openaiNotice,
  },
  'openai/gpt-image-2': {
    status: 'deprecated',
    shutdownOn: '2027-02-10',
    recommendation: 'OpenAI recommends GPT Image 2.6 Sunburst or GPT Image 2.6 Flare.',
    source: openaiNotice,
  },
  'google/nano-banana-2': {
    status: 'deprecated',
    recommendation:
      'Google has announced no shutdown date. It recommends Nano Banana 2.1 or Nano Banana 3.',
    source: googleNotice,
  },
  'google/gemini-omni-1.1-flash': {
    status: 'deprecated',
    recommendation:
      'Since December 10, 2026, Google runs these requests on Gemini Omni 1.2 Flash. Use Gemini Omni 1.2 Flash for new work.',
    source: googleNotice,
  },
  'alibaba/cosyvoice-v3-plus': {
    status: 'deprecated',
    shutdownOn: '2027-03-01',
    recommendation:
      'Alibaba Cloud recommends Qwen-Audio 3.1 TTS Flash, which OpenGen does not offer. It says the shutdown time may change.',
    source: alibabaNotice,
  },
  'qwen/qwen3-tts-flash': {
    status: 'deprecated',
    shutdownOn: '2027-03-01',
    recommendation:
      'Alibaba Cloud recommends Qwen-Audio 3.1 TTS Flash, which OpenGen does not offer. It says the shutdown time may change.',
    source: alibabaNotice,
  },
  'elevenlabs/turbo-v2.5': {
    status: 'deprecated',
    recommendation: 'ElevenLabs recommends Eleven Flash v2.5 for new requests.',
    source: { url: 'https://elevenlabs.io/docs/overview/models', checkedAt: '2026-12-22' },
  },
};

export function modelLifecycle(id: string): { lifecycle?: ModelLifecycle } {
  const lifecycle = modelLifecycles[id];
  return lifecycle ? { lifecycle } : {};
}
