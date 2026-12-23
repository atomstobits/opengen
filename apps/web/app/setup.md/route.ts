import { webEdition } from '@opengen/web-edition';
import { firstImage, setupEstimate } from '../agent-setup-prompt';
import { siteOrigin } from '../origin';

export function GET() {
  const origin = siteOrigin();
  // Only the hosted site has this offer. An emailed code is the sign-up that misses it.
  const freeImages = webEdition.features.billing
    ? ' Before they sign in, tell them that 2 free Kling Image 4.0 generations go only to new accounts opened with Google or GitHub, on Kling’s official route, and an account opened with an emailed code gets none.'
    : '';
  const guide = `# Connect OpenGen and make one image

Start with read-only calls. Do not pay, upload or ask for secrets. Sign-in and generation each need the user's approval first. Ask before installing software or changing configuration. Keep the user's chosen gateway. These examples use ${origin}.

## Pick one path

1. Reuse an existing connection to the intended gateway. Inspect the tools available in this session before adding a server. Preserve the user's model, operation, provider, region and input choices.
2. For a first try or a price question, use Streamable HTTP at ${origin}/mcp/readonly without credentials. Skip optional login prompts. Anonymous tools are find_models, get_model, estimate_cost and search_docs. No balance check, API key or sign-in is needed.
3. To make images or use a workspace, connect ${origin}/mcp with browser OAuth if configured. Offer this after the price check. Do it only when the user agrees. Let the user review permissions and select the workspace.${freeImages} If asked how the app registers, keep the option it detected. Verify with balance after authorization, or opengen doctor for the CLI. Confirm the intended workspace. A balance response alone does not prove generation permission.

## If setup is needed

Ask which client only when the next step depends on it. Look up its slug in the [client directory](${origin}/docs/clients.md) and read the matching guide. Follow the selected access mode even if the guide also describes paid work.

- Hosted chat: give the user one settings step to enable the connector. The server must be reachable from the hosted client. Do not claim to have installed it for them.
- Local client: preview the exact change. Preserve existing servers. Use a distinct name such as opengen-prices for public discovery. Explain how to undo only the new entry.
- If custom MCP is unavailable, offer the public API below. Treat hosted Muse separately from Muse Code. Instinct has a conditional public-only path.

## Prove access with one estimate

Use find_models for discovery if needed. Inspect the exact model with get_model using id and operation. Confirm supported inputs. For the default sample, call estimate_cost with this object.

\`\`\`json
${JSON.stringify(setupEstimate, null, 2)}
\`\`\`

If MCP is unavailable, POST the same sample JSON to ${origin}/v1/pricing/estimate without credentials. Never forward private prompts or assets to a fallback. If neither path works, link to [Compare prices](${origin}/#compare) and report that verification is pending.

Check estimateOnly. Compare eligible routes by numeric estimatedCostMicros before rounding. Divide by 1,000,000 for USD. Report the settings, all cheapest ties, the selected route ID and one alternative if available. Unknown costs stay unknown. The suggested cap is separate from the estimate. No eligible route means no quote. Never silently substitute a model.

## Make one image

Do this only when connected to ${origin}/mcp. Call estimate_cost with this object. The zero cap means it cannot spend credit.

\`\`\`json
${JSON.stringify(firstImage, null, 2)}
\`\`\`

- If appliedPromotion shows a free generation and recommendedMaxCostMicros is 0, show the prompt and the $0 price. Ask to make the image and wait for a clear yes. Then call generate once with the same object and a saved idempotencyKey. A $0 balance is fine here. Do not add credit first.
- Otherwise report the price and stop. Offer paid work or credit only if the user asks for it.
- Give the user the image link, its expiry and the job ID. If the call times out, use job_get with the same idempotencyKey. Never call generate twice.

## Finish or recover

- Tools missing or “not returned by tools/list”: for a custom ChatGPT plugin open Plugins → OpenGen → Settings → Refresh tools. Otherwise reload the MCP connection. Start a fresh session and rediscover tools once. Use only advertised names. Never retry a paid call during setup.
- HTTP 401 on /mcp: authorize only once the user agrees to connect. Otherwise use /mcp/readonly without credentials.
- Report whether the MCP price check passed, only the API worked, or setup is pending. Verify workspace access separately. A copied prompt or saved configuration is not proof of access.
- After a restart, resume with “Check the available OpenGen tools. If you are connected to ${origin}/mcp, continue with Make one image in ${origin}/setup.md. If not, repeat the public estimate there, then offer to connect.”
- Offer a link to ${origin}/playground with the returned model, operation and exact route as encoded query parameters. Keep private inputs out of URLs. Stop. Any further generation needs confirmation of workspace, inputs, billing, route and spending limit. Follow the [generation guide](${origin}/docs/quickstart.md) for idempotency and recovery.
`;
  return new Response(guide, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': 'public, max-age=0, s-maxage=60',
    },
  });
}
