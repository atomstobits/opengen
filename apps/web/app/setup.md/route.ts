import { webEdition } from '@opengen/web-edition';
import { firstImage, setupEstimate, setupLine } from '../agent-setup-prompt';
import { connectActions, renderConnectActionsMarkdown } from '../docs/clients/connect-actions';
import { findAgentClient } from '../docs/clients/clients';
import { clientExample, pricedFirstImage } from '../docs/clients/first-image';
import { siteOrigin } from '../origin';

export function GET() {
  const origin = siteOrigin();
  const hosted = webEdition.features.billing;
  const line = setupLine(origin, hosted);
  // Only the hosted site has this offer. An emailed code is the sign-up that misses it.
  const freeImages = hosted
    ? ' Before they sign in, tell them that 2 free Kling Image 4.0 generations go only to new accounts opened with Google or GitHub, on Kling’s official route, and an account opened with an emailed code gets none.'
    : '';
  // The same commands as on the guides. The CLI is the way in for assistants without MCP.
  const actions = connectActions(origin);
  const cli = actions.filter(({ id }) => id === 'cli');
  const own = actions.filter(
    ({ id, place }) => (place === 'terminal' && id !== 'cli') || id === 'cursor' || id === 'vscode',
  );
  // With the offer, a $0 cap is safe to send at once. Without it, that request is always refused.
  const firstImageRules = hosted
    ? `- If the person asked for a first image, as the line above does, that is their approval at $0 only. Tell them the prompt, then call generate once with this object, waitMs 25000 and a saved idempotencyKey. The zero cap refuses it if it costs anything. A $0 balance is fine here. Do not add credit first.
- If they did not ask for an image, show the prompt and wait for a clear yes.
- If it is refused, call estimate_cost with the same object, tell them the price and stop. It is free only when recommendedMaxCostMicros is 0. Offer paid work or credit only if they ask for it.
- Keep billing managed. With “byok” the person’s own provider charges them whatever the cap is, so first tell them the price and the route and wait for a clear yes.`
    : `- Call estimate_cost with this object. Tell them the prompt, the route, the price and the spending limit, which is recommendedMaxCostMicros.
- If they pay with their own provider keys, set billing to "byok" before the estimate. Tell them estimatedCostMicros and that their provider charges them directly. There is no spending limit then, so leave maxCostMicros out.
- Wait for a clear yes. The line above asks for a price and does not approve spending. Then call generate once with the same object, the agreed limit as maxCostMicros if there is one, waitMs 25000 and a saved idempotencyKey.
- If there is no key or credit to pay with, stop. Tell them to add their own provider key in ${origin}/app/providers, or to ask whoever runs this OpenGen for workspace credit.`;
  // These commands are also in version 0.1.5, which many people still have.
  const key = '--idempotency-key "$(cat first-image.key)"';
  const cliImage = hosted
    ? `The same rules apply. Tell them the prompt, then run this:

\`\`\`bash
${clientExample(findAgentClient('cli')!, origin)!.code}
\`\`\`

- If it was refused, tell them the price and stop.`
    : `The same rules apply.

1. Save the object above as request.json and run \`opengen pricing estimate --input request.json\`. Tell them the route, the price and the spending limit.
2. Wait for a clear yes. Add the agreed limit, if there is one, to request.json as maxCostMicros. Then run this once:

\`\`\`bash
test -s first-image.key || uuidgen > first-image.key
opengen generate --input request.json --wait 25 ${key}
\`\`\`
`;
  const guide = `# Set up OpenGen and make one image

OpenGen makes images, video and audio from an assistant. These instructions use ${origin}.

## What the person asked for

- “${line}” is their request to add OpenGen to this assistant. Show the command you run. You do not need to ask a second time before you add OpenGen itself.
- Ask before anything else: installing software, changing another setting or removing a server.
- Never pay, add credit or upload a file. Never ask for passwords, keys or sign-in codes. They sign in themselves, in their own browser.
- If they only asked about models or prices, do not set anything up. Go to “Check a price without an account”.

## Add OpenGen

1. Look at the tools in this session first. If you are already connected to ${origin}/mcp and have a generate tool, go to “Make one image”. Keep every other server as it is.
2. Find your own client below, show its command and run it. Where there are settings instead of a command, merge the opengen entry into the file.${freeImages}
3. The sign-in opens their browser and waits, so give the command a few minutes. Tell them the one thing to do: “Approve access in the browser page that just opened.” They choose the workspace there.
4. If the OpenGen tools are not in this session after that, your client loads them in a new one. Ask the person to start a new session and paste the same line again.

If you cannot run commands, as in a hosted chat, give the person the steps for their app from the [client directory](${origin}/docs/clients.md). Do not claim to have installed anything. The server must be reachable from the hosted client. Hosted Muse is not Muse Code, and Instinct can only use the public address.

${renderConnectActionsMarkdown(own)}

### Another client

Add ${origin}/mcp as a remote server, type HTTP or Streamable HTTP, and sign in with OAuth. If asked how the app registers, keep the option it detected.

If your client can run commands but cannot add a server, ask before you install the OpenGen CLI. To make the image, go to “With only the OpenGen CLI”.

${renderConnectActionsMarkdown(cli)}

## Make one image

Do this only when connected to ${origin}/mcp. If you use OpenGen commands instead, read the rules here and go to “With only the OpenGen CLI”.

\`\`\`json
${JSON.stringify(hosted ? firstImage : pricedFirstImage, null, 2)}
\`\`\`

${firstImageRules}
- Give them the image link, its expiry and the job ID. If the call times out, use job_get with the same idempotencyKey. If it finds no job, send the same request again with the same key. Never use a new key.
- Then say what they can do next: ask for any picture or video in their own words. For everything that costs money, tell them the price first and wait for a yes.

### With only the OpenGen CLI

${cliImage}
- If the job is still running, run \`opengen job resume JOB_ID\`. It waits for the image and gives its link.
- If no reply came, run \`opengen job recover ${key}\`. Only if it finds no job, run the same generate line again. The saved key never makes a second image.
- A new shell needs the two export lines from “OpenGen CLI” again.

## Check a price without an account

Use Streamable HTTP at ${origin}/mcp/readonly without credentials. It has find_models, get_model, estimate_cost and search_docs. No balance check, API key or sign-in is needed. If you add it, use a distinct name such as opengen-prices.

Use find_models if needed, and inspect the exact model with get_model using id and operation. For the default sample, call estimate_cost with this object.

\`\`\`json
${JSON.stringify(setupEstimate, null, 2)}
\`\`\`

If MCP is unavailable, POST the same sample JSON to ${origin}/v1/pricing/estimate without credentials. Never forward private prompts or assets to a fallback. If neither path works, link to [Compare prices](${origin}/#compare) and report that verification is pending.

Check estimateOnly. Compare eligible routes by numeric estimatedCostMicros before rounding. Divide by 1,000,000 for USD. Report the settings, all cheapest ties, the selected route ID and one alternative if available. Unknown costs stay unknown. The suggested cap is separate from the estimate. No eligible route means no quote. Never silently substitute a model.

Then offer to connect ${origin}/mcp to make images here. Do it only when the person agrees.

## Finish or recover

- After a restart, the person pastes the same line again: “${line}” If you are now connected to ${origin}/mcp, or signed in with the OpenGen CLI, continue with Make one image. If not, repeat the public estimate, then offer to connect.
- Tools missing or “not returned by tools/list”: for a custom ChatGPT plugin open Plugins → OpenGen → Settings → Refresh tools. Otherwise reload the MCP connection. Start a fresh session and rediscover tools once. Use only advertised names. Never send a paid call again with a new key.
- HTTP 401 on /mcp: they have not signed in yet. Run your client’s sign-in command again, or use /mcp/readonly without credentials.
- Report what really happened: connected, only the public prices worked, or setup is pending. A copied prompt or saved configuration is not proof of access. Say how to undo it: remove only the opengen entry, and revoke access in ${origin}/app/apps.
- Offer a link to ${origin}/playground with the returned model, operation and exact route as encoded query parameters. Keep private inputs out of URLs. Stop. Any further generation needs their yes to the inputs, who pays, the route and the spending limit. Follow the [generation guide](${origin}/docs/quickstart.md) for idempotency and recovery.
`;
  return new Response(guide, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': 'public, max-age=0, s-maxage=60',
    },
  });
}
