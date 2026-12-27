import { webEdition } from '@opengen/web-edition';
import {
  FREE_ONLY_APPROVAL,
  firstImage,
  freeFirstImageStep,
  freeImages,
} from '../../agent-setup-prompt';
import { agentSetupPrompt, type AgentClient } from './clients';

// The hosted site gives some new accounts free images, so its guides start with one. A self-hosted
// copy has no such offer. The estimate decides who gets it, never this text.
const hosted = () => webEdition.features.billing;

/** Whether a guide's first image is the free one. */
export const startsFree = (client: Pick<AgentClient, 'publicDiscoveryOnly'>) =>
  hosted() && !client.publicDiscoveryOnly;

/** Who gets the free images and what to do otherwise. Null on a self-hosted copy. */
export function freeImageNote(): string | null {
  if (!hosted()) return null;
  return `${freeImages} If it isn’t, the image isn’t free for you. [Add workspace credit ↗](/billing) or connect [your own provider keys](/app/providers).`;
}

/** The note as a paragraph for a Markdown copy, with full addresses. */
export function freeImageMarkdown(origin: string): string[] {
  const note = freeImageNote();
  return note ? ['', note.replaceAll('](/', `](${origin}/`)] : [];
}

/** What setup.md prices on a self-hosted copy: the same image as the prompt below asks for. */
export const pricedFirstImage = {
  modelId: 'openai/gpt-image-2.5-flare',
  operation: 'text-to-image',
  billing: 'managed',
  input: {
    prompt: 'A studio product photo of a matte ceramic teapot on dark slate.',
    resolution: '1K',
    quality: 'low',
  },
} as const;

/** The first thing to ask for once connected. The page and its text copies all use this one. */
export function firstPrompt(client: AgentClient, origin: string): string {
  if (client.publicDiscoveryOnly) return agentSetupPrompt(client, origin);
  const cli = client.slug === 'cli';
  if (startsFree(client)) {
    return cli
      ? `Use the OpenGen CLI to make one image. Save the request below as request.json and run \`opengen generate --input request.json --wait 25\` once, with a saved --idempotency-key. ${FREE_ONLY_APPROVAL} \`opengen pricing estimate --input request.json\` shows the price.\n${JSON.stringify(firstImage)}`
      : `Use OpenGen to make one image: ${freeFirstImageStep()}`;
  }
  const price =
    'inspect `openai/gpt-image-2.5-flare` for `text-to-image`, and estimate the price of a 1K low-quality studio product photo of a matte ceramic teapot on dark slate with';
  const approval =
    'Check my balance only if that price is above $0. Confirm the route and maxCostMicros spend cap, and wait for my approval before';
  return cli
    ? `Use the OpenGen CLI to run \`opengen doctor\`, ${price} \`opengen pricing estimate\`. ${approval} running \`opengen generate\` with a saved --idempotency-key.`
    : `Use my OpenGen workspace to ${price} estimate_cost. ${approval} generating.`;
}

/** A guide's second code example. The CLI one makes the free image on the hosted site. */
export function clientExample(client: AgentClient, origin: string) {
  if (client.slug !== 'cli' || !startsFree(client)) return client.secondarySnippet?.(origin);
  return {
    label: 'Make your first image · refused unless it costs $0',
    code: `cat <<'EOF' > request.json
${JSON.stringify(firstImage, null, 2)}
EOF

# With managed billing, maxCostMicros 0 is your approval at $0 only. Anything that costs money is refused.
# One saved key, so running this again never makes a second image.
test -s first-image.key || uuidgen > first-image.key
opengen generate --input request.json --wait 25 --idempotency-key "$(cat first-image.key)"

# If it was refused, see what it would cost:
opengen pricing estimate --input request.json`,
  };
}
