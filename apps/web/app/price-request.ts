// The homepage and series pages share a read-only request. No generation or API key.
export function priceRequest(origin: string, request: string, panel: 'MCP prompt' | 'API request') {
  return panel === 'MCP prompt'
    ? `Use OpenGen at ${origin}/mcp/readonly. Call estimate_cost with this request. Keep the exact model and route. Show the published rate and estimated cost separately. Do not generate or spend.\n\n${request}`
    : `curl '${origin}/v1/pricing/estimate' -H 'Content-Type: application/json' --data-binary @- <<'JSON'\n${request}\nJSON`;
}
