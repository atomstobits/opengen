import { setupEstimate } from '../agent-setup-prompt';
import { siteOrigin } from '../origin';

export function GET() {
  const origin = siteOrigin();
  const guide = `# Connect OpenGen and verify it

Verify access with read-only calls. Do not generate, upload, pay or ask for secrets. Ask before installing software or changing configuration. Keep the user's chosen gateway. These examples use ${origin}.

## Pick one path

1. Reuse an existing connection to the intended gateway. Inspect the tools available in this session before adding a server. Preserve the user's model, operation, provider, region and input choices.
2. For a first try or a price question, use Streamable HTTP at ${origin}/mcp/readonly without credentials. Skip optional login prompts. Anonymous tools are find_models, get_model, estimate_cost and search_docs. No balance check, API key or sign-in is needed.
3. Only for explicit workspace setup, use ${origin}/mcp with browser OAuth if configured. Let the user review permissions and select the workspace. Choose dynamic registration (DCR) if asked. Verify with balance after authorization, or opengen doctor for the CLI. Confirm the intended workspace. A balance response alone does not prove generation permission.

## If setup is needed

Ask which client only when the next step depends on it. Look up its slug in the [client directory](${origin}/docs/clients.md) and read the matching guide. Follow the selected access mode even if the guide also describes paid work.

- Hosted chat: give the user one settings step to enable the connector. The server must be reachable from the hosted client. Do not claim to have installed it for them.
- Local client: preview the exact change. Preserve existing servers. Use a distinct name such as opengen-prices for public discovery. Explain how to undo only the new entry.
- If custom MCP is unavailable, offer the public API below. Use the CLI guide for pi. Treat hosted Muse separately from Muse Code. Instinct has a conditional public-only path.

## Prove access with one estimate

Use find_models for discovery if needed. Inspect the exact model with get_model using id and operation. Confirm supported inputs. For the default sample, call estimate_cost with this object.

\`\`\`json
${JSON.stringify(setupEstimate, null, 2)}
\`\`\`

If MCP is unavailable, POST the same sample JSON to ${origin}/v1/pricing/estimate without credentials. Never forward private prompts or assets to a fallback. If neither path works, link to [Compare prices](${origin}/#compare) and report that verification is pending.

Check estimateOnly. Compare eligible routes by numeric estimatedCostMicros before rounding. Divide by 1,000,000 for USD. Report the settings, all cheapest ties, the selected route ID and one alternative if available. Unknown costs stay unknown. The suggested cap is separate from the estimate. No eligible route means no quote. Never silently substitute a model.

## Finish or recover

- Tools missing or “not returned by tools/list”: for a custom ChatGPT plugin open Plugins → OpenGen → Settings → Refresh tools. Otherwise reload the MCP connection. Start a fresh session and rediscover tools once. Use only advertised names. Never retry a paid call during setup.
- HTTP 401 on /mcp: authorize only for requested workspace access. Otherwise use /mcp/readonly without credentials.
- Report whether the MCP price check passed, only the API worked, or setup is pending. Verify workspace access separately. A copied prompt or saved configuration is not proof of access.
- After a restart, resume with “Check the available OpenGen tools. Repeat the public estimate in ${origin}/setup.md. Do not generate.”
- Offer a link to ${origin}/playground with the returned model, operation and exact route as encoded query parameters. Keep private inputs out of URLs. Stop. A later generation needs confirmation of workspace, inputs, billing, route and spending limit. Follow the [generation guide](${origin}/docs/quickstart.md) for idempotency and recovery.
`;
  return new Response(guide, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': 'public, max-age=0, s-maxage=60',
    },
  });
}
