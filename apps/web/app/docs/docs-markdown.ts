export function buildDocsMarkdown(origin: string): string {
  const cleanOrigin = origin.replace(/\/$/, '');
  return `# OpenGen Documentation Hub

> Compare available published prices to find the cheapest provider for Seedance, Nano Banana, GPT Image, MiniMax, Kling, Wan, and other supported exact image, video, and audio models across regional routes — purely pay-as-you-go, no subscription, 0% direct markup. Connect an AI agent via MCP or CLI, or run durable generation jobs with raw HTTP.

## Agent Prompt

\`\`\`text
Read ${cleanOrigin}/docs/llms.txt and ${cleanOrigin}/openapi.json (or connect zero-auth MCP at ${cleanOrigin}/mcp/readonly).
1. Discover exact models with GET /v1/models (or MCP find_models) and inspect one variant's schema, routes, and published pricing with GET /v1/models/{provider}/{model} (or get_model).
2. Estimate cost with POST /v1/pricing/estimate (or estimate_cost) and confirm the route and maxCostMicros spend cap with the user before submitting any billable request.
3. Persist a unique Idempotency-Key before POST /v1/generations (or MCP generate) and resume on timeout using GET /v1/generations/lookup instead of blindly resubmitting.
\`\`\`

## Key Entry Points

- Quickstart (Raw HTTP, TypeScript, Python, MCP, CLI): ${cleanOrigin}/docs/quickstart.md
- Authentication & Scopes: ${cleanOrigin}/docs/authentication.md
- MCP Server & Portable CLI: ${cleanOrigin}/docs/mcp.md
- Interactive OpenAPI 3.1 Reference (38 endpoints): ${cleanOrigin}/docs/api.md (${cleanOrigin}/openapi.json)
- Agent Client Setup Guides & Evidence Matrix: ${cleanOrigin}/docs/clients.md
- World Sessions Control Plane: ${cleanOrigin}/docs/world-sessions.md
- Operation & Platform Guides: ${cleanOrigin}/docs/guides/text-to-image.md, ${cleanOrigin}/docs/guides/image-to-video.md, ${cleanOrigin}/docs/guides/text-to-audio.md, ${cleanOrigin}/docs/guides/text-to-speech.md, ${cleanOrigin}/docs/guides/text-to-3d.md, ${cleanOrigin}/docs/guides/image-to-3d.md, ${cleanOrigin}/docs/guides/world-session.md, ${cleanOrigin}/docs/guides/webhooks-nextjs.md, ${cleanOrigin}/docs/guides/self-hosting.md
- Docs LLM Index: ${cleanOrigin}/docs/llms.txt
- Full Corpus: ${cleanOrigin}/llms-full.txt
- Agent Index: ${cleanOrigin}/llms.txt
- Installable Skill: ${cleanOrigin}/skill.md
- Portable CLI (npm): https://www.npmjs.com/package/@opengen-dev/cli

## Core Safety & Evidence Contracts

- Exact model variants and regional deployments are explicit execution choices; never substitute variants or treat an endpoint region as a data residency guarantee.
- Unknown prices, latency, and success metrics remain unknown (never zero/free/100%).
- Submit once with a persisted \`Idempotency-Key\`, retain the job ID, and resume on timeout. Never blindly resubmit when upstream acceptance is unknown.
- All generations, prompts, and outputs are private to the owning workspace.
`;
}
