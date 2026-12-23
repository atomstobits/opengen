import type { Operation, Source } from '@media-router/contracts';
import { catalog } from './data';

/** A well-known model that people search for and OpenGen does not sell. */
export interface UnsoldModel {
  /** What people call it: lower case, with a space for every other sign and before a version. */
  names: readonly string[];
  label: string;
  maker: string;
  /** The work it is known for, used to find other models. */
  operation: Operation;
  /** Exact catalog IDs. Only when the maker itself names them as the replacement at `source`. */
  replacedBy?: readonly string[];
  /** One more sentence that `source` supports. */
  note?: string;
  source: Source;
}

const checkedAt = '2026-12-23';
const google: Source = { url: 'https://aistudio.google.com/docs/deprecations', checkedAt };
const openai: Source = { url: 'https://developers.openai.com/api/docs/deprecations', checkedAt };
const byteplus: Source = {
  url: 'https://docs.byteplus.com/en/docs/modelark/model-deprecation-notice',
  checkedAt,
};

/**
 * Every entry is checked by hand at its source. An older version of a family that OpenGen sells,
 * such as Kling 2.6, needs an entry only when the maker names its replacement: without one, the
 * search offers the rest of the family.
 */
export const unsoldModels: readonly UnsoldModel[] = [
  {
    names: ['veo'],
    label: 'Veo',
    maker: 'Google',
    operation: 'text-to-video',
    replacedBy: ['google/gemini-omni-1.2-flash'],
    source: google,
  },
  {
    names: ['imagen'],
    label: 'Imagen',
    maker: 'Google',
    operation: 'text-to-image',
    replacedBy: ['google/nano-banana-3'],
    source: google,
  },
  {
    names: ['gemini 2 5 flash image'],
    label: 'Gemini 2.5 Flash Image, the first Nano Banana',
    maker: 'Google',
    operation: 'text-to-image',
    replacedBy: ['google/nano-banana-2-lite'],
    source: google,
  },
  {
    names: ['gpt image 1'],
    label: 'GPT Image 1',
    maker: 'OpenAI',
    operation: 'text-to-image',
    replacedBy: ['openai/gpt-image-2.5-sunburst', 'openai/gpt-image-2.5-flare'],
    source: openai,
  },
  {
    names: ['gpt image 1 5', 'gpt image 1 mini'],
    label: 'GPT Image 1.5 or GPT Image 1 Mini',
    maker: 'OpenAI',
    operation: 'text-to-image',
    replacedBy: ['openai/gpt-image-2.6-sunburst', 'openai/gpt-image-2.6-flare'],
    source: openai,
  },
  {
    names: ['seedance 1 5'],
    label: 'Seedance 1.5 Pro',
    maker: 'BytePlus',
    operation: 'text-to-video',
    replacedBy: ['bytedance/seedance-2.0-mini'],
    source: byteplus,
  },
  {
    names: ['seedance 1 0 lite', 'seedance 1 lite'],
    label: 'Seedance 1.0 Lite',
    maker: 'BytePlus',
    operation: 'text-to-video',
    replacedBy: ['bytedance/seedance-1.0-pro-fast'],
    source: byteplus,
  },
  {
    names: ['seedream 3'],
    label: 'Seedream 3.0',
    maker: 'BytePlus',
    operation: 'text-to-image',
    replacedBy: ['bytedance/seedream-5.0-lite'],
    source: byteplus,
  },
  {
    names: ['sora'],
    label: 'Sora',
    maker: 'OpenAI',
    operation: 'text-to-video',
    note: 'OpenAI shut down its Sora API on September 24, 2026 and gives no one-to-one replacement.',
    source: openai,
  },
  {
    names: ['dall e', 'dalle'],
    label: 'DALL-E',
    maker: 'OpenAI',
    operation: 'text-to-image',
    note: 'OpenAI shut down DALL-E 2 and 3 in its API on May 12, 2026.',
    source: openai,
  },
  {
    names: ['hailuo'],
    label: 'Hailuo',
    maker: 'MiniMax',
    operation: 'text-to-video',
    note: 'MiniMax lists Hailuo 2.3 and 02 as legacy models and the H3 models as current.',
    source: { url: 'https://platform.minimax.io/docs/guides/models-intro', checkedAt },
  },
  {
    names: ['runway', 'runwayml', 'gen 3', 'gen 4'],
    label: 'Runway’s own Gen models',
    maker: 'Runway',
    operation: 'text-to-video',
    note: 'Runway also runs models of other makers: set providerId to runway to see those.',
    source: { url: 'https://docs.dev.runwayml.com/guides/pricing/', checkedAt },
  },
  {
    names: ['luma', 'ray 2', 'ray 3', 'dream machine'],
    label: 'Luma Ray',
    maker: 'Luma',
    operation: 'text-to-video',
    source: { url: 'https://lumalabs.ai/ray', checkedAt },
  },
  {
    names: ['pixverse'],
    label: 'PixVerse',
    maker: 'PixVerse',
    operation: 'text-to-video',
    source: { url: 'https://docs.platform.pixverse.ai/', checkedAt },
  },
  {
    names: ['vidu'],
    label: 'Vidu',
    maker: 'Vidu',
    operation: 'text-to-video',
    source: { url: 'https://www.vidu.com/', checkedAt },
  },
  {
    names: ['midjourney', 'mid journey'],
    label: 'Midjourney',
    maker: 'Midjourney',
    operation: 'text-to-image',
    source: {
      url: 'https://docs.midjourney.com/hc/en-us/articles/51096804557965-Amended-Public-Summary-V8',
      checkedAt,
    },
  },
  {
    names: ['stable diffusion', 'stable image', 'sdxl', 'sd 3'],
    label: 'Stable Diffusion',
    maker: 'Stability AI',
    operation: 'text-to-image',
    source: { url: 'https://stability.ai/stable-image', checkedAt },
  },
  {
    names: ['ideogram'],
    label: 'Ideogram',
    maker: 'Ideogram',
    operation: 'text-to-image',
    source: { url: 'https://developer.ideogram.ai/ideogram-api/api-overview', checkedAt },
  },
  {
    names: ['recraft'],
    label: 'Recraft',
    maker: 'Recraft',
    operation: 'text-to-image',
    source: { url: 'https://www.recraft.ai/docs', checkedAt },
  },
  {
    names: ['suno'],
    label: 'Suno',
    maker: 'Suno',
    operation: 'text-to-audio',
    source: { url: 'https://suno.com/', checkedAt },
  },
  {
    names: ['lyria'],
    label: 'Lyria',
    maker: 'Google',
    operation: 'text-to-audio',
    source: { url: 'https://aistudio.google.com/docs/music-generation', checkedAt },
  },
];

/** The entry that a search or a model ID names. The longest name wins, so 1.5 is not taken for 1. */
export function findUnsoldModel(query: string): UnsoldModel | undefined {
  const words = query
    .toLowerCase()
    .replace(/([a-z])(?=\d)/g, '$1 ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  let found: { entry: UnsoldModel; length: number } | undefined;
  for (const entry of unsoldModels)
    for (const name of entry.names)
      if (` ${words} `.includes(` ${name} `) && name.length > (found?.length ?? 0))
        found = { entry, length: name.length };
  return found?.entry;
}

/** That OpenGen does not sell it, and what its maker says about a replacement. */
export function describeUnsoldModel({ label, maker, replacedBy, note }: UnsoldModel): string {
  const replacements = (replacedBy ?? []).map(
    (id) => `${catalog.models.find((model) => model.id === id)?.name ?? id} (${id})`,
  );
  return [
    `OpenGen does not sell ${label}.`,
    ...(replacements.length
      ? [
          `${maker} names ${replacements.join(' or ')} as the replacement. It is a different model, so check its inputs and price.`,
        ]
      : []),
    ...(note ? [note] : []),
  ].join(' ');
}
