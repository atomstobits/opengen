import { webEdition } from '@opengen/web-edition';
import { cliFreeImage, firstImage, firstImageStep, freeImages } from '../../agent-setup-prompt';
import { agentSetupPrompt, type AgentClient } from './clients';

// The hosted site gives some new accounts free images, so its guides start with one. A self-hosted
// copy has no such offer. The estimate decides who gets it, never this text.
const hosted = () => webEdition.features.billing;

/** Whether a guide's first image is the free one. */
export const startsFree = (client: AgentClient) =>
  hosted() && !client.publicDiscoveryOnly && (client.slug !== 'cli' || cliFreeImage.published);

/** Who gets the free images and what to do otherwise. Null on a self-hosted copy. */
export function freeImageNote(client?: AgentClient): string | null {
  if (!hosted()) return null;
  const otherwise =
    !client || startsFree(client)
      ? 'If it isn’t, the image isn’t free for you.'
      : 'You can use them from an [MCP client](/docs/clients) or the [Playground](/playground) today, but not from the CLI yet. The image in this guide isn’t free.';
  return `${freeImages} ${otherwise} [Add workspace credit ↗](/billing) or connect [your own provider keys](/app/providers).`;
}

/** The note as a paragraph for a Markdown copy, with full addresses. */
export function freeImageMarkdown(origin: string, client?: AgentClient): string[] {
  const note = freeImageNote(client);
  return note ? ['', note.replaceAll('](/', `](${origin}/`)] : [];
}

/** The first thing to ask for once connected. The page and its text copies all use this one. */
export function firstPrompt(client: AgentClient, origin: string): string {
  if (client.publicDiscoveryOnly) return agentSetupPrompt(client, origin);
  const cli = client.slug === 'cli';
  if (startsFree(client)) {
    return cli
      ? `Use the OpenGen CLI to run \`opengen doctor\`. Save the request below as request.json and run \`opengen pricing estimate --input request.json\`. If it costs $0, ask to make that image and run \`opengen generate --input request.json\` once, with a saved --idempotency-key, after I say yes. If it costs anything, tell me the price and stop.\n${JSON.stringify(firstImage)}`
      : `Use my OpenGen workspace to make one image. With the prompt “${firstImage.input.prompt}”, ${firstImageStep()}`;
  }
  const price =
    'inspect `openai/gpt-image-2` for `text-to-image`, and estimate the price of a 1K low-quality studio product photo of a matte ceramic teapot on dark slate with';
  const approval =
    'Check my balance only if that price is above $0. Confirm the route and maxCostMicros spend cap, and wait for my approval before';
  return cli
    ? `Use the OpenGen CLI to run \`opengen doctor\`, ${price} \`opengen pricing estimate\`. ${approval} running \`opengen generate\` with a saved --idempotency-key.`
    : `Use my OpenGen workspace to ${price} estimate_cost. ${approval} generating.`;
}

/** A guide's second code example. The CLI one makes the free image where that works. */
export function clientExample(client: AgentClient, origin: string) {
  if (client.slug !== 'cli' || !startsFree(client)) return client.secondarySnippet?.(origin);
  return {
    label: 'Make your first image · check it costs $0',
    code: `cat <<'EOF' > request.json
${JSON.stringify(firstImage, null, 2)}
EOF

opengen pricing estimate --input request.json

# Only if the estimate is $0 (save OPENGEN_IDEMPOTENCY_KEY once and reuse it on retry):
opengen generate --input request.json --idempotency-key "\${OPENGEN_IDEMPOTENCY_KEY:?Set and save a unique ID before submitting}"`,
  };
}
