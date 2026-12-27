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

const falNotice = (endpoint: string): Source => ({
  url: `https://fal.ai/models/fal-ai/hunyuan-3d/v3.1/${endpoint}/text-to-3d`,
  checkedAt: '2026-12-27',
});

/** Models that their maker, or the only provider that serves them, is withdrawing. */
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
  'tencent/hunyuan-3d-3.1-rapid': {
    status: 'deprecated',
    shutdownOn: '2027-02-08',
    recommendation:
      'Only fal serves this model. OpenGen takes no new jobs from 2027-02-07 00:00 UTC. fal recommends Hunyuan 3D 3.6.',
    source: falNotice('rapid'),
  },
};

export function modelLifecycle(id: string): { lifecycle?: ModelLifecycle } {
  const lifecycle = modelLifecycles[id];
  return lifecycle ? { lifecycle } : {};
}

/** One provider removes one route. The model itself can stay on other providers. */
export interface RouteRetirement {
  /** The day the provider removes the route. */
  removedOn: string;
  /** From this moment on OpenGen starts no new job on it. */
  closesAt: string;
  recommendation: string;
  source: Source;
}

/**
 * Routes that their provider has announced it will remove, by route ID. A provider that names no
 * time zone can mean the start of that day at UTC+14, which is 10:00 UTC the day before. Close the
 * route earlier than that, so that jobs already running can finish. Delete the route once the day
 * has passed and no job on it is left to settle.
 */
export const routeRetirements: Record<string, RouteRetirement> = {
  'fal-undisclosed/tencent-hunyuan-3d-3.1-pro': {
    removedOn: '2027-02-08',
    closesAt: '2027-02-07T00:00:00.000Z',
    recommendation:
      'Runway and Replicate still list Hunyuan 3D 3.1 Pro. fal recommends Hunyuan 3D 3.6.',
    source: falNotice('pro'),
  },
  'fal-undisclosed/tencent-hunyuan-3d-3.1-rapid': {
    removedOn: '2027-02-08',
    closesAt: '2027-02-07T00:00:00.000Z',
    recommendation: 'fal recommends Hunyuan 3D 3.6.',
    source: falNotice('rapid'),
  },
};

/** The closing moment in words, such as "2027-02-07 00:00 UTC". */
export const routeClosesAt = ({ closesAt }: RouteRetirement): string =>
  `${closesAt.slice(0, 10)} ${closesAt.slice(11, 16)} UTC`;

/** What a customer who names the route needs to know. True before and after it closes. */
export const routeRetirementNotice = (retirement: RouteRetirement): string =>
  `The provider removes this route on ${retirement.removedOn}. OpenGen takes no new jobs on it from ${routeClosesAt(retirement)}. ${retirement.recommendation}`;
