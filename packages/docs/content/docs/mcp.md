---
slug: mcp
path: /docs/mcp
section: getting-started
order: 3
title: Streamable HTTP MCP Server & Tools | OpenGen
h1: MCP Server & Tools
description: Connect /mcp (26 core tools) with OAuth 2.1 to create a free workspace and generate, or try zero-auth discovery via /mcp/readonly (4 public tools; 13 with read auth).
summary: OpenGen serves two stateless Streamable HTTP MCP endpoints. Connect /mcp with automatic OAuth 2.1 DCR + PKCE browser sign-in (or an API key from /app/keys) for all 26 core tools (read, write, media utilities, and real-time world sessions across image, video, audio, 3D, and world models) — creating your free workspace in one step — or try zero-auth model, schema, pricing, and documentation discovery via /mcp/readonly (unauthenticated tools/list exposes only the 4 public tools — find_models, get_model, estimate_cost, search_docs; read auth unlocks all 13 read-only tools, and unauthenticated calls to workspace-private read tools return RFC 9728 HTTP 401). Both publish RFC 9728 metadata, CORS headers, and standard Accept compatibility.
agentPrompt: |
  Connect to OpenGen over Streamable HTTP MCP using {{ORIGIN}}/docs/mcp:
  1. For generation, 3D models, interactive world sessions, uploads, media processing, and workspace balance, connect to {{ORIGIN}}/mcp with OAuth 2.1 DCR+PKCE (discovered at {{ORIGIN}}/.well-known/oauth-protected-resource/mcp — when browser sign-in is enabled, sign-in creates a free workspace automatically; on self-hosted gateways without sign-in, authorize consent with an existing scoped workspace API key minted via POST {{ORIGIN}}/v1/keys, never the bootstrap token) or an OpenGen Bearer token from {{ORIGIN}}/app/keys (26 core tools).
  2. To try read-only model/pricing discovery with zero login first, connect to {{ORIGIN}}/mcp/readonly: unauthenticated tools/list advertises only the 4 public discovery tools (find_models, get_model, estimate_cost, search_docs) plus opengen:// resources. Supply read auth on /mcp/readonly to unlock the 9 workspace-private read tools (balance, analytics, job_get, job_preview, jobs_list, assets_list, media_task_get, world_session_get, world_session_list); unauthenticated calls to workspace-private tools return HTTP 401 with RFC 9728 WWW-Authenticate metadata. Switch to {{ORIGIN}}/mcp when ready to generate.
  3. Price first: call get_model and estimate_cost before anything about credit. There is one exception. On opengen.dev, when the user asks for a new image from words alone and names no model, call generate first with the free request that the server's own instructions name. With managed billing and a maxCostMicros of 0 it cannot spend credit: with no free image left, it is refused and no job is made. An edit, or anything that starts from the user's own image, needs its own operation and input, and its price first. A request that estimate_cost prices at $0 (a selectedRouteId with recommendedMaxCostMicros 0) needs no credit either: if the user asked to generate, submit it with managed billing and maxCostMicros 0. Call balance only when the price is above $0. If it reports availableMicros === 0 or low balance and a topUpTool (such as create_topup_link) is advertised, call that top-up tool directly (defaulting to the $5 minimum on hosted opengen.dev) and present both choices it returns — paying the minimum directly via checkoutUrl or choosing another amount via chooseOtherAmountUrl — instead of stalling to ask for an amount first or sending the user to raw /billing (which hits a sign-in wall inside embedded desktop/mobile browsers). Unless billing is managed and maxCostMicros is 0, confirm the exact model, route, and maxCostMicros spend cap (plus maxDurationSeconds for world sessions) with the user. With billing byok the user's own provider charges them and maxCostMicros does not limit it, so always confirm the price first. Persist an idempotencyKey. After a timed-out generate, call headless job_get({ idempotencyKey }) first. If it finds no job, call generate again with the same arguments and the same idempotencyKey. Never use a new key to recover. For multi-minute video or 3D models (120–240s), follow recommendedWaitMs (up to waitMs=40000), avoid tight-looping job_get back-to-back, and do NOT call job_cancel while a job is within typicalDurationSeconds or when cancellable is false. For interactive world models (operation="world-session"), use world_session_create (never generate), share the returned playgroundUrl, recover timeouts via world_session_get({ idempotencyKey }), and stop billing with world_session_end.
  4. Use job_preview({ id }) once when the user asks to view, play, or refresh the interactive preview card for an existing job ID. When job_get, job_preview, or generate returns private delivery URLs, include clickable Open/Download links alongside expiresAt and the job ID in your response.
keywords:
  - mcp
  - connect
  - claude
  - chatgpt
  - cursor
  - streamable http
  - mcp readonly
  - oauth
  - tools
  - mcp apps
  - resources
  - cli
  - vs code
  - world sessions
schemaType: TechArticle
reviewedAt: 2026-12-20
mcpTopic: mcp-cli
---

## Two Streamable HTTP MCP endpoints

OpenGen helps you compare available published prices to find the cheapest provider for Seedance, Nano Banana, GPT Image, MiniMax, Kling, Wan, Tripo, Meshy, Hunyuan 3D, Genie 4, and other supported exact image, video, audio, 3D, and interactive world models (keeping unknown or usage-dependent rates explicit) and is **purely pay-as-you-go with no subscription** (prepaid USD credit or BYOK, 0% markup on direct routes). Connect {{ORIGIN}}/mcp with **OAuth 2.1 DCR + PKCE** (on hosted OpenGen and sign-in-enabled gateways, browser sign-in creates a free workspace with no manual API key — add prepaid USD credit in `/billing` or configure BYOK in `/app/providers` before paid generations; on self-hosted gateways without sign-in, authorize consent with a scoped workspace API key), or try read-only discovery with **zero login** via [`/mcp/readonly`]({{ORIGIN}}/mcp/readonly). Both endpoints are stateless Streamable HTTP MCP servers (`POST` only; `GET` returns `405` with `Allow: POST, OPTIONS`):

| Endpoint                | Tools                                                                            | Authentication                                                                                                                                                                                                                                                                                   | RFC 9728 Protected Resource Metadata                                                                                 |
| ----------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| {{ORIGIN}}/mcp          | **26 core tools** (13 read-only + 13 write/media/world)                          | **Recommended to generate:** OAuth 2.1 DCR + PKCE (`401` + `WWW-Authenticate` triggers automatic browser sign-in and workspace creation) or scoped API key from `/app/keys` (`read`, `generate`)                                                                                                 | [`/.well-known/oauth-protected-resource/mcp`]({{ORIGIN}}/.well-known/oauth-protected-resource/mcp)                   |
| {{ORIGIN}}/mcp/readonly | **4 public zero-auth tools** when unauthenticated (**13 read-only** with `read`) | **Zero auth** for `server/discover`, `initialize`, `tools/list` (4 public tools), `resources/*`, `prompts/*`, `find_models`, `get_model`, `estimate_cost`, `search_docs`; `read` OAuth/Bearer unlocks all 13 read-only tools (unauthenticated workspace calls return `401` + `WWW-Authenticate`) | [`/.well-known/oauth-protected-resource/mcp/readonly`]({{ORIGIN}}/.well-known/oauth-protected-resource/mcp/readonly) |

Both hosted endpoints are listed in the [Official MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers?search=opengen) (`dev.opengen/opengen`) and inspectable online via Glama MCP connectors ([`/mcp`](https://glama.ai/mcp/connectors/dev.opengen/open-gen-opengendev) · [`/mcp/readonly`](https://glama.ai/mcp/connectors/dev.opengen/opengen)).

### Machine-readable discovery manifests (`/.well-known/*`)

OpenGen publishes standard `/.well-known/*` manifests so MCP clients, agent directories, and automated registries can inspect endpoints, transports, OAuth metadata, and live catalog coverage with zero authentication (`GET`, `HEAD`, and `OPTIONS`; `Cache-Control: public, max-age=300, s-maxage=3600`; `Access-Control-Allow-Origin: *`):

| Manifest                                                                           | Format / Spec                                      | Purpose                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`/.well-known/mcp/server-card.json`]({{ORIGIN}}/.well-known/mcp/server-card.json) | MCP Server Card (`application/json`)               | Full SEP-2127 / SEP-1649 MCP server card advertising `/mcp` and `/mcp/readonly` remotes, protocol versions, OAuth discovery links, tools, resources, prompts, and catalog coverage                                                                                                                                                    |
| [`/.well-known/mcp.json`]({{ORIGIN}}/.well-known/mcp.json)                         | Compact MCP discovery pointer (`application/json`) | Lightweight discovery document linking `/mcp`, `/mcp/readonly`, `/.well-known/mcp/server-card.json`, `/docs/mcp`, and `/llms.txt`                                                                                                                                                                                                     |
| [`/.well-known/api-catalog`]({{ORIGIN}}/.well-known/api-catalog)                   | RFC 9727 API Catalog (`application/linkset+json`)  | Linkset anchoring `/v1` (`/openapi.json`, `/docs/api`, `/health`), `/mcp`, and `/mcp/readonly`                                                                                                                                                                                                                                        |
| [`/.well-known/glama.json`]({{ORIGIN}}/.well-known/glama.json)                     | Glama ownership metadata (`application/json`)      | Glama domain verification manifest (also served at [`/mcp/.well-known/glama.json`]({{ORIGIN}}/mcp/.well-known/glama.json) and [`/mcp/readonly/.well-known/glama.json`]({{ORIGIN}}/mcp/readonly/.well-known/glama.json); configured via `OPENGEN_GLAMA_CLAIM` or `OPENGEN_GLAMA_MAINTAINERS`, defaulting to public GitHub maintainers) |

## Connect full MCP (OAuth) or get an API key

When you want to generate media, upload private assets, or check workspace balance, upgrade from `/mcp/readonly` to [`/mcp`]({{ORIGIN}}/mcp) (or create an API key for REST/non-OAuth clients):

- **Hosted assistants ([Claude](/docs/clients/claude), [ChatGPT](/docs/clients/chatgpt), [Grok Bot](/docs/clients/grok-bot)):** Add {{ORIGIN}}/mcp as a custom remote MCP connector with OAuth. On hosted OpenGen and gateways with browser sign-in enabled, approving browser sign-in creates your free personal workspace automatically — no API key copy-paste needed. On self-hosted gateways with sign-in disabled, configure OIDC first or authorize OAuth consent using an existing scoped workspace API key (`read`, `generate`) minted via `POST /v1/keys` (the `MR_API_TOKEN` bootstrap token cannot authorize MCP consent).
- **Local coding agents ([Claude Code](/docs/clients/claude-code), [Codex](/docs/clients/codex), [Cursor](/docs/clients/cursor), [Hermes](/docs/clients/hermes), [Muse](/docs/clients/muse)):** Register {{ORIGIN}}/mcp and run the client's OAuth login (when browser sign-in is disabled on a self-hosted gateway, configure OIDC first or approve consent / authenticate using a scoped workspace API key minted via `POST /v1/keys` — or set `OPENGEN_API_KEY` for the CLI):

```bash tab="Claude Code"
claude mcp add --transport http --scope user opengen {{ORIGIN}}/mcp
claude mcp login opengen
```

```bash tab="Codex"
codex mcp add opengen --url {{ORIGIN}}/mcp
```

```json tab="Cursor"
{
  "mcpServers": {
    "opengen": {
      "url": "{{ORIGIN}}/mcp"
    }
  }
}
```

```bash tab="CLI"
npm install --prefix "$HOME/.opengen/cli" @opengen-dev/cli --ignore-scripts --no-audit --no-fund
export PATH="$HOME/.opengen/cli/node_modules/.bin:$PATH"
export OPENGEN_API_URL="{{ORIGIN}}"
opengen login
opengen doctor
```

- **REST API, non-OAuth agents, or self-hosted gateways without OIDC:** On hosted OpenGen or OIDC-configured gateways, sign in at [`/auth/login?returnTo=%2Fapp%2Fkeys`](/auth/login?returnTo=%2Fapp%2Fkeys) to create a free workspace and mint a scoped `og_sk_...` key at [`/app/keys`](/app/keys) (use your own provider keys via BYOK at `0%` markup in `/app/providers`, or fund prepaid USD credit in `/billing`). On self-hosted gateways without OIDC, configure OIDC or use the `MR_API_TOKEN` operator bootstrap credential from [Self-Hosting](/docs/guides/self-hosting) to mint a scoped workspace key via [`POST /v1/keys`]({{ORIGIN}}/v1/keys) with `{"name":"mcp-agent","scopes":["read","generate"]}` — the `MR_API_TOKEN` bootstrap token itself cannot authorize MCP OAuth consent, whereas the minted `og_sk_...` key works for both MCP OAuth consent and direct `Authorization: Bearer` requests. See all 12 client setup guides in [Agent Clients](/docs/clients).

### Edge ergonomics: CORS, `Accept`, and SSE progress

- **Clean zero-auth tool surface on `/mcp/readonly`**: Unauthenticated `tools/list` advertises only the **4 public tools** (`find_models`, `get_model`, `estimate_cost`, `search_docs`) so anonymous agents and MCP directories never see auth-gated tools that fail. Calling any of the **9** workspace-private read tools (`balance`, `analytics`, `job_get`, `job_preview`, `jobs_list`, `assets_list`, `media_task_get`, `world_session_get`, `world_session_list`) on `/mcp/readonly` without credentials returns **HTTP `401`** with `WWW-Authenticate: Bearer resource_metadata="{{ORIGIN}}/.well-known/oauth-protected-resource/mcp/readonly", scope="read"` (and a valid token lacking `read` scope receives **HTTP `403`** with `error="insufficient_scope"`).
- **Zero-friction `Accept` handling**: Missing `Accept`, `*/*`, or `application/json` headers are normalized cleanly so plain `curl` and browser `fetch` JSON-RPC calls receive `200 OK` with `application/json` (never spurious `406 Not Acceptable`). Explicitly refusing JSON (such as `Accept: application/json;q=0, text/event-stream`) returns `406`.
- **Opt-in SSE progress**: Sending `Accept: application/json, text/event-stream` together with `_meta.progressToken` on `generate` (with `waitMs > 0`) or `job_get` (with `waitMs > 0` or `afterRevision`) streams live `notifications/progress` frames over `text/event-stream` (`Cache-Control: private, no-store, no-transform`, `X-Accel-Buffering: no`).
- **Dual-era protocol support (`2026-07-28` + legacy `2025-11-25`–`2024-10-07`)**: Both `/mcp` and `/mcp/readonly` natively serve modern MCP `2026-07-28` stateless requests (`server/discover` and direct per-request calls carrying `MCP-Protocol-Version: 2026-07-28`, `Mcp-Method`, `Mcp-Name` for named methods such as `tools/call`, and the `params._meta` envelope keys `io.modelcontextprotocol/protocolVersion`, `io.modelcontextprotocol/clientInfo`, and `io.modelcontextprotocol/clientCapabilities`) alongside legacy `2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05`, and `2024-10-07` `initialize` clients. Unsupported revisions fail closed with HTTP `400` (`-32022` on modern requests).
- **Browser & remote CORS**: Both `/mcp` and `/mcp/readonly` return `Access-Control-Allow-Origin: *` (never `Access-Control-Allow-Credentials: true`), allow `Mcp-Session-Id`, `Mcp-Protocol-Version`, `Mcp-Method`, and `Mcp-Name`, and emit `Cache-Control: no-store`, `Vary: Authorization`, and `204` `OPTIONS` preflight responses.

## Zero-auth test against `/mcp/readonly`

Try read-only model/pricing discovery with zero login via {{ORIGIN}}/mcp/readonly — any agent, IDE, or HTTP client can inspect OpenGen's catalog, schemas, regional privacy disclosures, published pricing, and docs with zero credentials:

```bash tab="cURL"
# 1. Modern MCP 2026-07-28 server/discover (zero auth)
curl --fail-with-body -X POST "{{ORIGIN}}/mcp/readonly" \
  -H "Content-Type: application/json" \
  -H "MCP-Protocol-Version: 2026-07-28" \
  -H "Mcp-Method: server/discover" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "server/discover",
    "params": {
      "_meta": {
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientInfo": { "name": "curl-example", "version": "1.0.0" },
        "io.modelcontextprotocol/clientCapabilities": {}
      }
    }
  }'

# 2. Modern MCP 2026-07-28 dry-run cost estimate (requires Mcp-Method + Mcp-Name headers)
curl --fail-with-body -X POST "{{ORIGIN}}/mcp/readonly" \
  -H "Content-Type: application/json" \
  -H "MCP-Protocol-Version: 2026-07-28" \
  -H "Mcp-Method: tools/call" \
  -H "Mcp-Name: estimate_cost" \
  -d '{
    "jsonrpc": "2.0",
    "id": 2,
    "method": "tools/call",
    "params": {
      "name": "estimate_cost",
      "arguments": {
        "modelId": "openai/gpt-image-2.5-flare",
        "operation": "text-to-image",
        "input": { "prompt": "Studio portrait of a ceramic vase", "resolution": "1K", "quality": "low" }
      },
      "_meta": {
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientInfo": { "name": "curl-example", "version": "1.0.0" },
        "io.modelcontextprotocol/clientCapabilities": {}
      }
    }
  }'

# 3. Legacy 2025-era stateless request (still supported on the same endpoints)
curl --fail-with-body -X POST "{{ORIGIN}}/mcp/readonly" \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 3,
    "method": "tools/list",
    "params": {}
  }'
```

```ts tab="TypeScript"
const res = await fetch('{{ORIGIN}}/mcp/readonly', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      name: 'find_models',
      arguments: { modality: 'video', operation: 'image-to-video', inputRole: 'firstFrame' },
    },
  }),
});

const rpc = await res.json();
console.log(rpc.result.structuredContent.models.length);
```

```python tab="Python"
import httpx

response = httpx.post(
    "{{ORIGIN}}/mcp/readonly",
    json={
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {
            "name": "search_docs",
            "arguments": {"query": "ed25519 webhook signature", "topic": "webhooks"},
        },
    },
    timeout=20.0,
)
response.raise_for_status()
print(response.json()["result"]["structuredContent"]["docs"][0]["url"])
```

```json tab="MCP"
{
  "tool": "find_models",
  "arguments": {
    "collection": "image-to-video"
  }
}
```

```bash tab="CLI"
# Equivalent portable CLI discovery (zero auth required for public catalog & pricing)
opengen catalog search --modality video --operation image-to-video --input-role firstFrame
opengen collections
```

## Spending limits and rejected requests

For managed generation, call `estimate_cost` with the exact model, operation, input and routing. Compare `recommendedMaxCostMicros` with the approved limit. The required hold can be higher than `estimatedCostMicros`. If the hold exceeds the limit, reduce the request or ask for approval before increasing it.

A confirmed `budget_exceeded` rejection creates no job. Stop polling that attempt. Estimate the corrected request and persist a fresh key before submitting it once. If acceptance is uncertain, recover the original request with the original key. A missing lookup alone never proves rejection. Sending the same request again with the same key is safe, because one key never makes two jobs.

### Requests that must be free

A managed request with `maxCostMicros: 0` can never cost anything. OpenGen runs it only when it is free, so an assistant can send it without a price check. While a workspace has free images left on [opengen.dev](https://opengen.dev), on current gateways these `/mcp` replies carry `freeOffer.arguments` (and `freeOffer.editArguments` when the offer also covers `image-edit`, with the same parameters inlined in plain text): `balance`, `find_models` when its results include the free model or on unfiltered and image-oriented searches, `estimate_cost` when credit is too low, refusals with `insufficient_balance` or `budget_exceeded`, and ready image uploads from `upload_asset` or `upload_attachment` on a `$0` workspace. A search for a non-image model (such as video) leaves `freeOffer` out, which does not mean that no free image is left. On single image and `image-edit` requests with free generations remaining, `estimate_cost` and `insufficient_balance` present the free option ahead of `topUpTool`; non-image requests keep the price and top-up first. When the user asked for a new image from words alone and named no model, pass `freeOffer.arguments` to `generate` with `input.prompt` and a new `idempotencyKey`. When the user asked for an image edit (or uploaded an image on a `$0` workspace) and `freeOffer.editArguments` is returned, offer the free `image-edit` first and, only if they say yes, call `generate` with `freeOffer.editArguments`, canonical `input.references` containing `{ "type": "image", "asset": { "assetKey": "..." } }`, `input.prompt`, and a new `idempotencyKey`. When the user asked for any other model or modality, only offer the free generation, and run it only if they say yes.

This holds only for managed billing. With `billing: "byok"` your own provider charges you and `maxCostMicros` does not limit it, so the assistant must always tell you the price and route and wait for a yes.

When the request is not free, `generate` returns `budget_exceeded` and makes no job. On current gateways the error also gives the price in `estimatedCostMicros` and `recommendedMaxCostMicros`, says what this workspace has left for free, and names the next step in `nextAction`. The assistant must confirm that price with you before it submits the request again with a new key. Once a `$0` workspace completes its last free starter image (`freeOfferExhausted: true`, with no remaining or in-flight free units), `generate`, `job_get`, and `job_preview` also return `upgradeBridge` and allow calling the non-charging `topUpTool` directly if the user wants to keep going with paid video or image-editing models (still confirming the estimated price before any paid `generate`).

When a primary route rejects a managed request **before upstream acceptance** due to provider rate limits, overload (`503`), upstream quota, or managed authentication errors (with verified zero billing), OpenGen places the affected managed supply or route in a temporary cooldown (auto-clearing on the next accepted submission) and automatically fails over unless `routeId` was pinned or `routing.fallback: false` was set — using an eligible healthy backup within the primary hold, or (when no equal-or-cheaper healthy backup exists and the caller explicitly passed `maxCostMicros` with headroom on a non-fee, non-promo, non-draft request) at most one healthy backup bounded by `min(maxCostMicros, +25%, +$0.05, availableMicros, keyMonthlyCap)`, never raising the hold when `maxCostMicros` is omitted and never retrying `submission-unknown` jobs. If the route was pinned, `routing.fallback: false` was set, or no healthy backup fits the active hold, the failure attaches `structuredError.alternativeRoute` (`routeId`, `estimatedCostMicros`, `recommendedMaxCostMicros`) for the cheapest healthy alternative (omitted if no healthy alternative remains) so you can re-estimate and ask the user to approve a fresh submission.

## Complete MCP tool reference (26 core tools)

Every gateway has the 26 core tools below. A gateway can add its own tools to `/mcp`: hosted [opengen.dev](https://opengen.dev) adds `create_topup_link` (`read` scope; optional `amountUsd` from `$5` to `$500` defaulting to `$5`, plus optional `idempotencyKey` — returns two in-app payment choices in one call for personal and enrolled billing owners: `checkoutUrl` to pay `$5` directly on Stripe without signing in again, and `chooseOtherAmountUrl` for a single-use 10-minute `/auth/billing-handoff` link landing on `/billing?...&topup=1` to pick any `$5–$500` amount, alongside structured `options[]` and compact plain-text summary lines; unenrolled team workspaces receive a single-use `billing_handoff` URL) and `create_upload_link` (`generate` scope; 10-minute browser upload link up to `100 MiB` without signing in). `tools/list` always returns the full list for the gateway you are connected to.

Every tool advertises an explicit human-readable MCP `title` alongside `annotations` (`title`, `readOnlyHint`, `destructiveHint`, `idempotentHint`, and `openWorldHint`) on both `/mcp` and `/mcp/readonly` for host approval UIs and directory discovery.

### Public zero-auth discovery tools (4 — `/mcp/readonly` & `/mcp`)

| Tool            | Required Auth           | Key Arguments                                                                                                                                                       | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `find_models`   | None on `/mcp/readonly` | `query?`, `listCollections?`, `collection?`, `modality?`, `providerId?`, `region?`, `familyId?`, `operation?`, `inputRole?`, `capability?`, `sort?`                 | Search exact catalog variants across `image`, `video`, `audio`, `3d`, and `world` modalities or one of the 12 curated collections. Returns one short row per model with its `operations` and lowest `startingPrices`. A price is what `estimate_cost` gives for a small request on the cheapest matching route, at the `resolution` and `quality` it names. For video edits, upscaling and audio it is the published rate, because the total depends on your file or text. A fixed price per second of video is the published rate too: a route's fee for input images comes on top, and `estimate_cost` includes it. A discount that everyone gets is already taken off and shown as `discountPercent`. A price is for the operation the filters ask for, and lists its `operations` when it does not cover them all. `offers` says which models have free generations and who gets them. Search for `free` to find them. `unlistedPrices` names operations that a matching route offers without a listed price, so an estimate may be lower. `noMatchingRoute` means no matching route offers the operation. Plain words such as `cheap video` work too, and `note` says how they were read. `sort: "price"` puts the lowest starting price first within each unit. When nothing matches, `suggestion` names what to use instead, such as the replacement that the maker of a retired model gives. Call `get_model` for inputs, routes and privacy facts |
| `get_model`     | None on `/mcp/readonly` | `id` (or `modelId`), `operation?`, `detail?` (`compact` default \| `full`)                                                                                          | Single-call inspection of an exact model, alias, series, or route: returns compact `generationProfiles`, regional routes with `privacyDisclosure`, and each route's starting price, worked out as in `find_models`, by default (`detail: "full"` returns raw JSON Schemas and complete published pricing matrices)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `estimate_cost` | None on `/mcp/readonly` | Single (`modelId` (or `id`, or `routeId`), `operation`, `input?`, `billing?`, `routeId?`, `routing?`, `maxCostMicros?`) or Batch (`requests: [...]`, 1–20 requests) | Stateless dry-run single or batch cost estimator (`estimatedCostMicros`, `recommendedMaxCostMicros`, aggregate batch totals, route candidates, plus `workspaceEligibility` when authenticated) for jobs and world sessions. Accepts confirmed exact catalog aliases (matching `get_model`) and infers `modelId` when only `routeId` is provided. For dry-run estimates only (never `generate`, which requires canonical fields), `input` may be omitted for default settings, `prompt` may be omitted on fixed-price text operations (`text-to-image`, `text-to-video`, `text-to-3d`, `world-session`), `input.text` maps to `input.prompt` on prompt-based models, and exact `WxH` `input.size` presets map to `resolution` + `aspectRatio` on non-`size` models only when both are supported; character-priced audio and media-input operations still require their inputs. On `invalid_generation`, replies include `suggestedFix`, `allowedValues`, and an optional byte-bounded `suggestedRequest` (preserving envelope constraints and `{ requests: [...] }` batch shape; inspect any output-changing repairs before approving `generate`). When credit is too low on `/mcp`, the reply also gives `shortfallMicros` and a `nextAction` that names the top-up tool or billing page                                                                                                                                                                   |
| `search_docs`   | None on `/mcp/readonly` | `query`, `topic?`, `limit?` (`1–10`, default `3`), `fullContent?` (`false` default)                                                                                 | Search OpenGen documentation across `quickstart`, `models`, `generation`, `pricing`, `assets`, `webhooks`, `recovery`, `analytics`, `privacy`, and `mcp-cli`; returns query-relevant excerpts + `markdownUrl` by default (`fullContent: true` for full pages)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

### Workspace read-only tools (9 — `/mcp` & `read`-authenticated `/mcp/readonly`)

These 9 workspace-private read tools are hidden from unauthenticated `/mcp/readonly` `tools/list` responses and revealed once a valid `read` Bearer or OAuth token is supplied; invoking them without auth on `/mcp/readonly` returns HTTP `401` with `WWW-Authenticate` pointing to `/.well-known/oauth-protected-resource/mcp/readonly` (or HTTP `403` `insufficient_scope` for a valid token missing `read` scope).

| Tool                 | Required Scope | Key Arguments                                                                                                                                         | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `balance`            | `read`         | `{}`                                                                                                                                                  | Read `availableMicros`, `reservedMicros`, `currency`, `workspaceId`, and funding guidance (`fundingRequired`, `nextAction`, plus an advertised `topUpTool` or `billingUrl`/`minTopUpUsd` when hosted top-ups are active — at `$0.00` or low balance for a paid request, call `topUpTool` directly with its `$5` default and present both choices it returns, `checkoutUrl` and `chooseOtherAmountUrl`, instead of linking raw `/billing` in embedded apps). On current gateways `freeOffer` is there while the workspace has free images left |
| `analytics`          | `read`         | `since?`, `until?`, `modelId?`, `providerId?`, `deploymentId?`, `endpointRegion?`, `operation?`, `keyId?`, `status?`, `project?`                      | Bounded (max 31-day) workspace usage, spend (`settledMicros`, `heldMicros`, `byKey`, `byTag`), and per-route latency/reliability `cohorts`                                                                                                                                                                                                                                                                                                                                                                                                    |
| `job_get`            | `read`         | `id?` **or** `idempotencyKey?`, plus optional `waitMs` (`0–40000`), `afterRevision`                                                                   | Headless status check, long-poll with live progress (`elapsedSeconds`, `typicalDurationSeconds`, `recommendedWaitMs`, `cancellable`, `pollGuidance` on active jobs), lost-submit recovery by `idempotencyKey`, and signed URL refresh without spawning extra inline preview cards                                                                                                                                                                                                                                                             |
| `job_preview`        | `read`         | `id`                                                                                                                                                  | Render or refresh the interactive inline MCP App preview card (`ui://opengen/job-result`) once for an existing job ID (auto-updates in place while running in hosts with `serverTools`)                                                                                                                                                                                                                                                                                                                                                       |
| `jobs_list`          | `read`         | `status?`, `modelId?`, `providerId?`, `deploymentId?`, `endpointRegion?`, `operation?`, `keyId?`, `project?`, `since?`, `until?`, `limit?`, `cursor?` | List private workspace generation jobs newest-first with `{ data, nextCursor }` pagination                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `assets_list`        | `read`         | `state?` (default `ready`), `mediaTypePrefix?` (`image/`, `video/`, `audio/`, `application/pdf`, `model/gltf-binary`), `limit?` (`1–100`), `cursor?`  | List private workspace-owned uploaded/imported input assets with cursor pagination                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `media_task_get`     | `read`         | `id`, `waitMs?` (`0–25000`)                                                                                                                           | Poll or retrieve a workspace-private media utility task (`inspect_video`, `prepare_video_clip`, `render_composition`, `diff_video`, `check_blender_script`) and refresh private download URLs                                                                                                                                                                                                                                                                                                                                                 |
| `world_session_get`  | `read`         | `id?` **or** `idempotencyKey?`                                                                                                                        | Inspect a private real-time world session by `id` (`GET /v1/world-sessions/{id}`) or recover read-only by `idempotencyKey` (`GET /v1/world-sessions/lookup`)                                                                                                                                                                                                                                                                                                                                                                                  |
| `world_session_list` | `read`         | `status?`, `modelId?`, `providerId?`, `project?`, `limit?` (`1–25`, default `20`), `cursor?`                                                          | List private workspace real-time world sessions newest-first with `{ items, nextCursor }` pagination                                                                                                                                                                                                                                                                                                                                                                                                                                          |

### Workspace write, billable, media & world-session tools (12 — `/mcp` only)

| Tool                   | Required Scope | Key Arguments                                                                                                                                                                                                          | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `generate`             | `generate`     | `modelId`, `operation`, `input`, `idempotencyKey`, `billing?`, `routeId?`, `routing?`, `maxCostMicros?`, `metadata?`, `webhookUrl?`, `webhookEvents?`, `waitMs?` (`0–40000`)                                           | Submit one async generation (image, video, audio, or `.glb` 3D) once with a persisted `idempotencyKey`; optionally wait up to 40s for fast results + inline MCP App preview. The answer comes within about 43s, with the finished files or with a job to follow in `job_get`. Rejects `world-session` (use `world_session_create`). A gateway on an older release accepts up to `25000`                                                                                                                                                            |
| `job_cancel`           | `generate`     | `id`                                                                                                                                                                                                                   | Cancel a queued job immediately (releasing its hold) or request upstream cancellation on a supported running job (`cancellable: true`); non-cancellable running tasks return `409 cancellation_unconfirmed` with actionable poll guidance while continuing to process (never cancel within `typicalDurationSeconds`)                                                                                                                                                                                                                               |
| `upload_asset`         | `generate`     | `source` (`url` \| `job_output` \| `presign_prepare` \| `presign_complete` \| `base64`), plus source-specific fields (supports `model/gltf-binary` / `type: "mesh"`)                                                   | Ingest private workspace input media and obtain a reusable `assetKey`: `url` (public HTTPS), `job_output` (prior output), `presign_prepare`/`presign_complete` (local/shell agents with outbound HTTP PUT up to `100 MiB`, not hosted Claude Desktop/Mobile chats), or `base64` (standard/URL-safe with optional `data:` URI prefix strictly capped at `64 KiB`). On a `$0` workspace with free `image-edit` generations remaining, ready image uploads also include `freeOffer` and a plain-text `$0` edit tip using canonical `input.references` |
| `upload_attachment`    | `generate`     | `file` (`download_url`, `file_id`, `mime_type?`, `file_name?`), `type` (`image` \| `video` \| `audio` \| `document` \| `mesh`), `idempotencyKey`                                                                       | Hosted-chat attachment ingestion (`_meta['openai/fileParams']`) via SSRF-safe public HTTPS import without passing file bytes through LLM tokens; ready image uploads on a `$0` workspace with free `image-edit` generations remaining also include `freeOffer` and a plain-text `$0` edit tip using canonical `input.references`                                                                                                                                                                                                                   |
| `delete_asset`         | `generate`     | `key`                                                                                                                                                                                                                  | Tombstone and delete a workspace-owned input asset key (blocks new admissions while preserving in-flight job pins)                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `purge_job_outputs`    | `generate`     | `id`                                                                                                                                                                                                                   | Permanently delete archived output media bytes for a terminal settled job while preserving metadata and accounting history                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `inspect_video`        | `generate`     | `asset`, `idempotencyKey`, `includeTranscript?`, `includeBeats?`, `includeContactSheet?`, `maxFrames?`, `maxDurationSeconds?`, `waitMs?`                                                                               | Analyze a workspace-owned private video server-side for dimensions/fps/codecs, shot boundaries, keyframe contact sheet, beats, and transcript                                                                                                                                                                                                                                                                                                                                                                                                      |
| `prepare_video_clip`   | `generate`     | `asset`, `operation` (`trim` \| `extract-frame` \| `extract-audio` \| `remove-background` \| `normalize-audio`), `idempotencyKey`, timing/format options, `waitMs?`                                                    | Trim shots, extract reference keyframes or audio stems, normalize loudness, or remove backgrounds server-side and register reusable private `assetKey` handles                                                                                                                                                                                                                                                                                                                                                                                     |
| `render_composition`   | `generate`     | `mode` (`timeline` \| `composition`), `width`, `height`, `fps?`, `durationSeconds`, `clips`, `audioTracks?`, `overlays?`, `compositionHtml?`, `idempotencyKey`, `waitMs?`                                              | Assemble clips/audio/overlays into private MP4 via FFmpeg (`timeline`) or headless HTML+CSS/WAAPI+SVG (`composition`, no GSAP, `noNetwork=true`)                                                                                                                                                                                                                                                                                                                                                                                                   |
| `check_blender_script` | `generate`     | `script`, `idempotencyKey`, `duration?`, `resolution?`, `aspectRatio?`, `waitMs?`                                                                                                                                      | Try your own Blender script for free before a render: up to 11 pictures, measured notes, or the error with its line and what to change                                                                                                                                                                                                                                                                                                                                                                                                             |
| `diff_video`           | `generate`     | `referenceAsset`, `candidateAsset`, `idempotencyKey`, `maxFrames?`, `waitMs?`                                                                                                                                          | Compare a generated candidate video against a reference video server-side with duration delta, SSIM/PSNR metrics, and a side-by-side comparison contact sheet                                                                                                                                                                                                                                                                                                                                                                                      |
| `world_session_create` | `generate`     | `idempotencyKey`, `modelId`, `operation?` (`"world-session"`), `input` (`maxDurationSeconds`, `prompt?`, `firstFrame?`), `billing?`, `routeId?`, `routing?`, `maxCostMicros?`, `heartbeatTimeoutSeconds?`, `metadata?` | Create a bounded 2-phase interactive world session (`status: "creating"`, `$0` upstream spend until connected) returning `reservedMicros`, `creatingExpiresAt`, and `playgroundUrl`                                                                                                                                                                                                                                                                                                                                                                |
| `world_session_end`    | `generate`     | `id`                                                                                                                                                                                                                   | Immediately end a `creating` or `active` world session (`POST /v1/world-sessions/{id}/end`) to halt upstream billing and release unused wallet hold                                                                                                                                                                                                                                                                                                                                                                                                |

## MCP resources, prompts, and interactive preview apps

Both `/mcp` and `/mcp/readonly` register six MCP Resources and five guided Prompts:

- **Resources**:
  - `ui://opengen/job-result` (`text/html;profile=mcp-app`) — sandboxed interactive MCP App preview card attached to `generate` and `job_preview` responses (while keeping `job_get` polling headless so multi-poll runs never stack duplicate cards). Shows the result with its model, settings and price and a **Download** button, in the chat app's own colors and font. With your own provider key it shows no price, because the provider bills you. **Try again** on a failed job asks in the chat for a new price and submits nothing itself. Auto-updates in place with short `job_get` status reads (`uiPoll: true`) while running in compatible hosts (`serverTools`), asks again when a read goes unanswered, reads at once when the person returns to the chat, and renders first-party signed images, videos, audio, and CSP-safe `.glb` 3D model output cards with explicit CSP `resourceDomains`.
  - `opengen://skill` (`text/markdown`) — safe discovery, estimation, upload, submit, and recovery workflow instructions.
  - `opengen://skills/{slug}` (`text/markdown`) — ResourceTemplate listing and serving OpenGen's core and workflow feature skills (for example `opengen://skills/reverse-video` and `opengen://skills/blender-video`).
  - `opengen://llms` (`text/plain`) — compact endpoint and discovery index.
  - `opengen://pricing` (`application/json`) — full single-source published route pricing table from `@media-router/catalog`.
  - `opengen://models/{provider}/{model}` (`application/json`) — resource template listing all 103 exact models with schemas, regional routes, privacy disclosures, and pricing.
    `reverse-video` generates new images and sound in both modes. Request exceptions explicitly. Pass `reuseVisuals="yes"` or `reuseAudio="yes"` only to retain the entire corresponding channel. Name individual exceptions in your message instead. See [asset reuse rules](/docs/media-processing).

- **Prompts**: `generate-image`, `image-to-video`, `troubleshoot-job`, `reverse-video`, and `blender-video`.

> [!TIP]
> Not every MCP host renders interactive MCP App cards. Always surface clickable Open/Download URLs alongside `expiresAt` and the job UUID directly in chat text whenever `deliveryStatus` is `"available"` or `"partial"`.

## Supported clients and verification status

Client-specific setup guides live under [Agent Clients](/docs/clients). OpenGen distinguishes live-verified integrations from documentation-only configurations:

- **Live generation verified** (`openai/gpt-image-2` `1K` `low` + first-party `/media` delivery, reviewed `2026-11-30`): [ChatGPT](/docs/clients/chatgpt) (web), [Claude](/docs/clients/claude) (web), [Grok Bot](/docs/clients/grok-bot) (web), [Codex](/docs/clients/codex) (`codex-cli 0.155.1`), and [OpenGen CLI](/docs/clients/cli) (`@opengen-dev/cli` on [npm](https://www.npmjs.com/package/@opengen-dev/cli)).
- **Live OAuth connection verified** (tool/generation turns separately pending): [Claude Code](/docs/clients/claude-code), [Hermes Agent](/docs/clients/hermes), and [Muse Code](/docs/clients/muse).
- **Documentation-based (unverified end-to-end)**: [Cursor](/docs/clients/cursor), [OpenClaw](/docs/clients/openclaw), [OpenCode](/docs/clients/opencode), and [pi](/docs/clients/pi).

Desktop and mobile apps for hosted assistants remain separately unverified. For raw HTTP integrations outside MCP, see [Quickstart](/docs/quickstart) and [API Reference](/docs/api).
