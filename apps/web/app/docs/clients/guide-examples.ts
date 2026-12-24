import { catalog, estimateGenerationPricing } from '@media-router/catalog';
import type { GenerateInput, Operation } from '@media-router/contracts';
import { firstImage } from '../../agent-setup-prompt';
import { formatUsdPrice } from '../../format-usd';
import { getPlaygroundExample } from '../../playground-example-data';
import type { AgentClient } from './clients';
import { connectActions } from './connect-actions';
import { startsFree } from './first-image';

export type GuideExample = {
  modelId: string;
  model: string;
  operation: Operation;
  kind: 'image' | 'video';
  /** What to ask for, in a few plain words. */
  title: string;
  prompt: string;
  settings: string;
  input: GenerateInput['input'];
  src: string;
  /** A video's still. */
  poster?: string;
  alt: string;
};

/** Real results from the Playground's own examples. The first can be free on the hosted site. */
const picks = [
  {
    key: 'kling/kling-image-4.0:text-to-image',
    title: 'Coffee in a sunlit workshop',
    alt: 'Coffee dripping through a speckled stoneware dripper into a glass jug, in warm window light',
  },
  {
    key: 'xai/grok-imagine-video-1.5-lite:text-to-video',
    title: 'Flying over tea hills at dawn',
    alt: 'Low flight over green tea terraces while thin clouds lift between the hills',
  },
  {
    key: 'google/nano-banana-3:text-to-image',
    title: 'A brass astrolabe with engraved letters',
    alt: 'Engraved brass pocket astrolabe on dark slate, with the words SOLSTICE III on it',
  },
  {
    key: 'kling/kling-4.0-flash:text-to-video',
    title: 'Rain on greenhouse glass',
    alt: 'Slow move towards wet greenhouse glass with fern leaves behind it',
  },
  {
    key: 'bfl/flux-3-klein:text-to-image',
    title: 'An amber bottle with a label',
    alt: 'Amber glass bottle with a cream paper label that says LUMEN, on linen',
  },
  {
    key: 'meta/muse-video-2:text-to-video',
    title: 'A cook who speaks in a night diner',
    alt: 'Cook sliding a mug across the counter of a neon-lit diner on a rainy night',
  },
] as const;

export function guideExamples(): GuideExample[] {
  return picks.flatMap(({ key, title, alt }) => {
    const [modelId, operation] = key.split(':') as [string, Operation];
    const example = getPlaygroundExample(modelId, operation);
    const model = catalog.models.find(({ id }) => id === modelId);
    const prompt = example?.input.prompt;
    if (!example?.result || !model || !prompt) return [];
    const { src, thumbnail, kind } = example.result;
    return [
      {
        modelId,
        model: model.name,
        operation,
        kind: kind === 'video' ? 'video' : 'image',
        title,
        prompt,
        settings: example.settings.replaceAll(' · ', ', '),
        input: example.input,
        src,
        ...(kind === 'video' ? { poster: thumbnail } : {}),
        alt,
      } satisfies GuideExample,
    ];
  });
}

/** Only the model the free images are for. The gateway decides who still has one. */
const canBeFree = (example: GuideExample, client?: AgentClient) =>
  example.modelId === firstImage.modelId && startsFree(client ?? { publicDiscoveryOnly: false });

/** From the published prices of every provider, at the example's own settings. Null if unknown. */
export function examplePrice(example: GuideExample): string | null {
  if (canBeFree(example)) return 'Free for new Google or GitHub accounts';
  const { modelId, operation, input } = example;
  const costs = estimateGenerationPricing({
    modelId,
    operation,
    billing: 'managed',
    input,
  } as GenerateInput).candidates.flatMap(({ estimatedCostMicros }) => estimatedCostMicros ?? []);
  return costs.length > 0 ? `From ${formatUsdPrice(Math.min(...costs))}` : null;
}

/** Where to connect: the link that adds OpenGen where there is one, else the guide. */
function connectAddress(client: AgentClient, origin: string): string {
  const link = connectActions(origin).find(({ guide }) => guide === client.slug)?.link;
  return link?.adds && link.href.startsWith('https:')
    ? link.href
    : `${origin}/docs/clients/${client.slug}`;
}

/** One line of text that also works in an assistant that has not been connected yet. */
export function examplePrompt(example: GuideExample, client: AgentClient, origin: string): string {
  const { kind, model, prompt, settings } = example;
  return [
    `Use OpenGen to make this ${kind === 'video' ? 'video' : 'picture'} with ${model}: “${prompt}”`,
    `Settings: ${settings}.`,
    canBeFree(example, client)
      ? 'Only make it if it costs $0, with managed billing and maxCostMicros 0. If it costs anything, tell me the price and stop.'
      : 'Tell me the price first and wait for my yes.',
    `If OpenGen isn’t connected, ask me to connect it first: ${connectAddress(client, origin)}`,
  ].join(' ');
}

/** Text as one word in a shell. Inside single quotes only a single quote means something. */
export const shellQuote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

/** Chat sites that open with the text already in the message box. */
const chatLinks: Record<string, string> = {
  claude: 'https://claude.ai/new?q=',
  chatgpt: 'https://chatgpt.com/?q=',
};
/** Terminal assistants that take the first message on the command line. */
const commands: Record<string, string> = { 'claude-code': 'claude', codex: 'codex' };

export type TryActions = {
  open?: { label: string; href: string };
  command?: { label: string; text: string };
  copy?: { label: string; text: string };
};

export function tryActions(example: GuideExample, client: AgentClient, origin: string): TryActions {
  if (client.slug === 'cli') {
    const { modelId, operation, input } = example;
    const request = JSON.stringify({ modelId, operation, billing: 'managed', input }, null, 2);
    return {
      command: {
        label: 'Copy command',
        text: `opengen pricing estimate --input - <<'EOF'\n${request}\nEOF`,
      },
    };
  }
  const text = examplePrompt(example, client, origin);
  const chat = chatLinks[client.slug];
  const command = commands[client.slug];
  return {
    ...(chat && {
      open: { label: `Try in ${client.name}`, href: chat + encodeURIComponent(text) },
    }),
    ...(command && { command: { label: 'Copy command', text: `${command} ${shellQuote(text)}` } }),
    copy: { label: 'Copy prompt', text },
  };
}
