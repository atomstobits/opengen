import type { Source } from './index';

export interface ModelLifecycle {
  /** Turns from deprecated to retired at `closesAt`. */
  status: 'deprecated' | 'retired';
  /** The day the maker stops the model. Leave it out while the maker has given no date. */
  shutdownOn?: string;
  /** From this moment on OpenGen starts no new job on any route of the model. */
  closesAt?: string;
  /** What the maker, or the only provider, says to use instead. */
  recommendation: string;
  /** Models in this catalog that do the same work, the closest first. */
  replacements?: string[];
  source: Source;
}

const alibabaNotice: Source = {
  url: 'https://www.alibabacloud.com/en/notice/detail?_p_lc=1&id=2345',
  checkedAt: '2026-12-27',
};
const googleNotice: Source = {
  url: 'https://ai.google.dev/gemini-api/docs/deprecations',
  checkedAt: '2026-12-27',
};
const openaiNotice: Source = {
  url: 'https://developers.openai.com/api/docs/deprecations',
  checkedAt: '2026-12-27',
};

const falNotice = (endpoint: string): Source => ({
  url: `https://fal.ai/models/fal-ai/hunyuan-3d/v3.1/${endpoint}/text-to-3d`,
  checkedAt: '2026-12-27',
});

/**
 * Models that their maker, or the only provider that serves them, is withdrawing. A date here is
 * enough: every route of the model closes by itself before that day, see `closesBefore`.
 */
export const modelLifecycles: Record<string, ModelLifecycle> = withClosing({
  'openai/gpt-4o-mini-tts': {
    shutdownOn: '2027-01-06',
    recommendation:
      'OpenAI recommends GPT Realtime 2.1 Mini. Migration requires a different API workflow.',
    replacements: ['elevenlabs/flash-v2.5'],
    source: openaiNotice,
  },
  'openai/gpt-image-2': {
    shutdownOn: '2027-02-10',
    recommendation: 'OpenAI recommends GPT Image 2.6 Sunburst or GPT Image 2.6 Flare.',
    replacements: [
      'openai/gpt-image-2.6-flare',
      'openai/gpt-image-2.6-sunburst',
      'openai/gpt-image-2.5-flare',
    ],
    source: openaiNotice,
  },
  'google/nano-banana-2': {
    recommendation:
      'Google has announced no shutdown date. It recommends Nano Banana 2.1 or Nano Banana 3.',
    replacements: ['google/nano-banana-2.1', 'google/nano-banana-3'],
    source: googleNotice,
  },
  'google/gemini-omni-1.1-flash': {
    recommendation:
      'Since December 10, 2026, Google runs these requests on Gemini Omni 1.2 Flash. Use Gemini Omni 1.2 Flash for new work.',
    replacements: ['google/gemini-omni-1.2-flash'],
    source: googleNotice,
  },
  'alibaba/cosyvoice-v3-plus': {
    shutdownOn: '2027-03-01',
    recommendation:
      'Alibaba Cloud recommends Qwen-Audio 3.1 TTS Flash, which OpenGen does not offer. It says the shutdown time may change.',
    replacements: ['alibaba/cosyvoice-v3-flash'],
    source: alibabaNotice,
  },
  'qwen/qwen3-tts-flash': {
    shutdownOn: '2027-03-01',
    recommendation:
      'Alibaba Cloud recommends Qwen-Audio 3.1 TTS Flash, which OpenGen does not offer. It says the shutdown time may change.',
    replacements: ['qwen/qwen3-tts'],
    source: alibabaNotice,
  },
  'elevenlabs/turbo-v2.5': {
    recommendation: 'ElevenLabs recommends Eleven Flash v2.5 for new requests.',
    replacements: ['elevenlabs/flash-v2.5'],
    source: { url: 'https://elevenlabs.io/docs/overview/models', checkedAt: '2026-12-27' },
  },
  'tencent/hunyuan-3d-3.1-rapid': {
    shutdownOn: '2027-02-08',
    recommendation: 'Only fal serves this model. fal recommends Hunyuan 3D 3.6.',
    replacements: ['tencent/hunyuan-3d-3.6'],
    source: falNotice('rapid'),
  },
});

/**
 * When OpenGen stops before a shutdown day: at 00:00 UTC the day before. Notices rarely name a time
 * zone, and the day starts first at UTC+14, which is 10:00 UTC the day before. The ten hours in
 * between let the jobs that are already running finish.
 */
function closesBefore(day: string): string {
  return new Date(Date.parse(day) - 86_400_000).toISOString();
}

/** The clock is read each time, so a process that is already running changes over on time. */
function withClosing(
  entries: Record<string, Omit<ModelLifecycle, 'status' | 'closesAt'>>,
): Record<string, ModelLifecycle> {
  return Object.fromEntries(
    Object.entries(entries).map(([id, entry]) => {
      const lifecycle: ModelLifecycle = { status: 'deprecated', ...entry };
      if (entry.shutdownOn) {
        lifecycle.closesAt = closesBefore(entry.shutdownOn);
        const closes = Date.parse(lifecycle.closesAt);
        Object.defineProperty(lifecycle, 'status', {
          configurable: true,
          enumerable: true,
          get: () => (Date.now() >= closes ? 'retired' : 'deprecated'),
        });
      }
      return [id, lifecycle];
    }),
  );
}

export function modelLifecycle(id: string): { lifecycle?: ModelLifecycle } {
  const lifecycle = modelLifecycles[id];
  return lifecycle ? { lifecycle } : {};
}

/** A route that ends: its provider removes it, or the whole model shuts down. */
export interface RouteRetirement {
  /** `route` when the model can stay on other providers, `model` when every route of it closes. */
  scope: 'route' | 'model';
  /** The day the provider removes the route, or the day the model shuts down. */
  removedOn: string;
  /** From this moment on OpenGen starts no new job on it. */
  closesAt: string;
  recommendation: string;
  /** Models in this catalog that do the same work, the closest first. */
  replacements?: string[];
  source: Source;
}

/**
 * Single routes that their provider has announced it will remove, by route ID, while the model
 * stays elsewhere. A model that ends altogether belongs in `modelLifecycles`. Delete the route once
 * the day has passed and no job on it is left to settle.
 */
export const routeRetirements: Record<string, RouteRetirement> = {
  'fal-undisclosed/tencent-hunyuan-3d-3.1-pro': {
    scope: 'route',
    removedOn: '2027-02-08',
    closesAt: closesBefore('2027-02-08'),
    recommendation:
      'Runway and Replicate still list Hunyuan 3D 3.1 Pro. fal recommends Hunyuan 3D 3.6.',
    source: falNotice('pro'),
  },
};

/** What a model's shutdown means for each of its routes. */
export function modelRetirement(id: string): RouteRetirement | undefined {
  const { shutdownOn, closesAt, recommendation, replacements, source } = modelLifecycles[id] ?? {};
  if (!shutdownOn || !closesAt || !recommendation || !source) return undefined;
  return {
    scope: 'model',
    removedOn: shutdownOn,
    closesAt,
    recommendation,
    ...(replacements ? { replacements } : {}),
    source,
  };
}

/** The closing moment in words, such as "2027-02-07 00:00 UTC". */
export const routeClosesAt = ({ closesAt }: Pick<RouteRetirement, 'closesAt'>): string =>
  `${closesAt.slice(0, 10)} ${closesAt.slice(11, 16)} UTC`;

/** From when, or since when, no new job starts. */
export const closingNotice = (closesAt: string, closed: boolean): string =>
  `OpenGen ${closed ? 'has taken no new jobs on it since' : 'takes no new jobs on it from'} ${routeClosesAt({ closesAt })}.`;

/** What a customer who names the route needs to know, before and after it closes. */
export function routeRetirementNotice(retirement: RouteRetirement): string {
  const { scope, removedOn, closesAt, recommendation, replacements } = retirement;
  const closed = Date.now() >= Date.parse(closesAt);
  const what =
    scope === 'model'
      ? closed
        ? `This model is retired. Its shutdown date is ${removedOn}.`
        : `This model shuts down on ${removedOn}.`
      : closed
        ? `This route is closed. Its provider set ${removedOn} as the removal date.`
        : `The provider removes this route on ${removedOn}.`;
  return [
    what,
    closingNotice(closesAt, closed),
    recommendation,
    ...(replacements ? [`On OpenGen, use ${replacements.join(' or ')}.`] : []),
  ].join(' ');
}

/** No new job can start on this model any more. It stays in the catalog for old jobs and links. */
export const isRetired = (model: { lifecycle?: ModelLifecycle }): boolean =>
  model.lifecycle?.status === 'retired';

/** The state of a model in a few words, for a list or a badge. */
export const lifecycleLabel = ({ status, shutdownOn }: ModelLifecycle): string =>
  status === 'retired'
    ? `Retired · Shut down ${shutdownOn}`
    : `Deprecated${shutdownOn ? ` · Shuts down ${shutdownOn}` : ''}`;
