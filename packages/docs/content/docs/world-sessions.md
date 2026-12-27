---
slug: world-sessions
path: /docs/world-sessions
section: concepts
order: 7
title: Real-Time World Sessions Control Plane & Billing | OpenGen
h1: Real-Time World Sessions
description: Reference for OpenGen's 7 /v1/world-sessions endpoints: 2-phase deferred start, credential-safe WebRTC signaling, heartbeat reaper, and per-second billing.
summary: OpenGen manages live interactive streaming World Models (Google DeepMind Genie 4 and fal Worlds WMA models) through seven private /v1/world-sessions REST endpoints and four MCP tools (world_session_create, world_session_get, world_session_list, world_session_end). Sessions use 2-phase deferred start (creating -> active -> closing -> ended -> settled), server-frozen provider credentials with zero browser key leakage, hard maxDurationSeconds and heartbeat_timeout teardown reapers, and exact per-second or token settlement that refunds unused wallet holds.
agentPrompt: |
  Manage real-time interactive world sessions safely using {{ORIGIN}}/docs/world-sessions:
  1. Never submit operation="world-session" to POST {{ORIGIN}}/v1/generations (it returns 400 operation_requires_world_session). Discover world models via GET {{ORIGIN}}/v1/models?modality=world (or MCP find_models) and estimate the maxDurationSeconds hold via POST {{ORIGIN}}/v1/pricing/estimate (or MCP estimate_cost). Only if the price is above $0, check balance via GET {{ORIGIN}}/v1/balance (or MCP balance).
  2. Ask the user to confirm the exact model, route, maxDurationSeconds ceiling, and maxCostMicros spend cap before submitting. Persist a unique Idempotency-Key before calling POST {{ORIGIN}}/v1/world-sessions (or MCP world_session_create). Sessions start in status="creating" with $0 upstream spend until activated via POST {{ORIGIN}}/v1/world-sessions/{id}/signal or the returned playgroundUrl.
  3. On submit timeout, recover read-only via GET {{ORIGIN}}/v1/world-sessions/lookup?idempotencyKey=... or MCP world_session_get({ idempotencyKey }). Never mint a second Idempotency-Key blindly.
  4. Active sessions require periodic POST {{ORIGIN}}/v1/world-sessions/{id}/heartbeat calls and explicit termination via POST {{ORIGIN}}/v1/world-sessions/{id}/end (or MCP world_session_end) to halt upstream billing and release unused hold immediately.
keywords: [world-sessions, webrtc, signaling, genie 4, fal wma, heartbeat, reaper, session-second]
schemaType: TechArticle
reviewedAt: 2026-12-24
mcpTopic: generation
mcpTopics: [generation, models, pricing]
---

## All 7 world-session endpoints

Every endpoint under the `world-sessions` OpenAPI tag is strictly workspace-private (cross-tenant IDs return `404 not_found`), emits RFC `RateLimit` / `RateLimit-Policy` headers, and returns `Cache-Control: no-store`:

| Method & Path                            | Operation ID              | Scope      | Purpose                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------- | ------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /v1/world-sessions`                | `worldSessions.create`    | `generate` | Atomically validates input/caps, reserves the conservative `maxDurationSeconds` wallet hold, freezes encrypted provider credentials, acquires a concurrency slot, and returns `201 Created` (`status: "creating"`, `playgroundUrl`, `creatingExpiresAt`) with `$0` upstream spend started yet. Requires `Idempotency-Key` (1–200 chars) |
| `GET /v1/world-sessions`                 | `worldSessions.list`      | `read`     | Cursor-paginated list of private workspace world sessions newest-first (`X-Next-Cursor`). Filters: `status`, `modelId`, `providerId`, `project`, `limit` (`1–100`), `cursor`                                                                                                                                                            |
| `GET /v1/world-sessions/lookup`          | `worldSessions.lookup`    | `read`     | Read-only recovery of a world session by `?idempotencyKey=<key>` when the original create response was lost. Never creates a session                                                                                                                                                                                                    |
| `GET /v1/world-sessions/{id}`            | `worldSessions.get`       | `read`     | Read customer-safe session details (`status`, `protocol`, `maxDurationSeconds`, `deadlineAt`, `reservedMicros`, `settledMicros`, `endReason`, `playgroundUrl`, `structuredError`). Never exposes provider keys or upstream cost internals                                                                                               |
| `POST /v1/world-sessions/{id}/signal`    | `worldSessions.signal`    | `generate` | Credential-safe WebRTC / WebSocket signaling broker (`action: "ice" \| "offer" \| "activate" \| "refresh-token"`). Activates the upstream session (`creating -> active`), persists `upstream_session_id`, and returns answer SDP / ICE servers or a single-session scoped ephemeral token                                               |
| `POST /v1/world-sessions/{id}/heartbeat` | `worldSessions.heartbeat` | `generate` | Refreshes `lastHeartbeatAt` (and forwards WMA heartbeat where applicable), returning `{ id, status, serverNow, deadlineAt, remainingSeconds, heartbeatIntervalSeconds, alive }` so clients stay synchronized with the hard server deadline                                                                                              |
| `POST /v1/world-sessions/{id}/end`       | `worldSessions.end`       | `generate` | Immediately transitions `creating` (settling `$0` and releasing 100% of hold) or `active` (`active -> closing`) to terminate the upstream session, halt provider billing, and trigger final settlement                                                                                                                                  |

> [!IMPORTANT]
> `POST /v1/generations` rejects `operation: "world-session"` with HTTP `400` (`operation_requires_world_session`). Use `POST /v1/world-sessions` for live interactive streaming worlds and `POST /v1/generations` for durable async image, video, audio, and `.glb` 3D jobs.

## 2-phase deferred start and lifecycle state machine

Real-time world models run on stateful GPU or streaming-token runners that charge continuously while active. OpenGen uses a strict 2-phase handshake so unclaimed sessions and dropped browser tabs never cause runaway bills:

| Status     | Terminal? | Meaning & Billing State                                                                                                                                                                                           |
| ---------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `creating` | No        | Wallet hold (`reservedMicros`), frozen credentials, and concurrency slot acquired; **zero upstream spend started**. Expires to `failed` (`handshake_timeout`, `$0` settled) if unclaimed past `creatingExpiresAt` |
| `active`   | No        | Upstream session activated via `POST /v1/world-sessions/{id}/signal`; `activatedAt` and hard `deadlineAt = activatedAt + maxDurationSeconds` locked. Requires periodic `/heartbeat` calls                         |
| `closing`  | No        | Teardown requested by `POST /v1/world-sessions/{id}/end`, `heartbeat_timeout`, or `deadline_reached`. Server/reaper invokes upstream close/`cancel` with exponential backoff                                      |
| `ended`    | No        | Upstream teardown confirmed, or the provider's own hard session cap has safely passed, and concurrency slot released; awaiting authoritative provider billing/usage collection (up to deferred polling window)    |
| `settled`  | Yes       | Final `settledMicros <= reservedMicros` recorded in `mr_ledger` and every unused micro-USD released back to `availableMicros`                                                                                     |
| `failed`   | Yes       | Unclaimed `creating` expiry, explicit upstream 4xx rejection, or fatal admission error (`$0` settled when upstream never started; unknown-outcome failures hold funds for operator reconciliation)                |

Supported `endReason` values: `client_ended`, `deadline_reached`, `heartbeat_timeout`, `handshake_timeout`, `provider_ended`, `provider_failed`, `admission_failed`, and `operator_reconciled`.

## Credential-safe WebRTC signaling protocols

OpenGen never exposes `FAL_KEY`, `GEMINI_API_KEY`, or workspace BYOK credentials to browsers, and never deploys an unrestricted URL proxy. Each session freezes encrypted credentials at creation (`mr_world_session_credentials`) and routes `/signal` strictly to hardcoded upstream origins derived from the frozen `route_snapshot`:

### 1. fal Worlds WMA (`protocol: "fal-wma-webrtc-proxy"`)

Used by `alibaba/abot-world-0`, `vast/eden-live-5b-game`, `vast/eden-live-14b-game`, `minimax/h3-max-director`, `minimax/h3-max-reference-director`, and `robbyant/lingbot-world-2`:

1. Browser calls `POST /v1/world-sessions/{id}/signal` with `{ "action": "ice" }` to retrieve TURN/STUN `iceServers` via OpenGen's server-side `https://wma.fal.run/ice` call.
2. Browser builds a local `RTCPeerConnection` (video/audio `recvonly` + `"fal"` `RTCDataChannel`), gathers non-trickle ICE candidates into an SDP offer (`v=0...`, max `64 KiB`), and POSTs `{ "action": "offer", "sdp": "..." }` to `POST /v1/world-sessions/{id}/signal`.
3. OpenGen resolves accepted conditioning assets safely server-side, validates SDP framing, proxies the offer to `https://wma.fal.run/session` with server-side `FAL_KEY`, persists the upstream session/request ID, transitions `creating -> active`, and returns `answerSdp`, `configurePayload`, `activatedAt`, `deadlineAt`, and `heartbeatIntervalSeconds`.
4. Once the `"fal"` data channel opens, the browser sends the model-specific `configurePayload` before live steering begins; media and control messages then flow directly between the browser and fal's edge runner while the browser calls `POST /v1/world-sessions/{id}/heartbeat` (stopping server-side WMA heartbeats acts as OpenGen's hard kill switch).

### 2. Google DeepMind Genie 4 (`protocol: "google-interactions-ws"` / `"google-interactions-webrtc"`)

Used by `google/genie-4` (Paid Tier; US / Western Europe / Japan eligibility; `120`s hard cap):

1. Browser calls `POST /v1/world-sessions/{id}/signal` with `{ "action": "activate", "transport": "websocket" }` (or `{ "action": "activate", "transport": "webrtc" }` for BYOK).
2. OpenGen resolves any accepted owned or public-HTTPS `firstFrame` seed image into an inline `reference_image` payload **before** creating upstream compute (failing closed with `422` and `$0` settled if the image cannot be resolved), then calls `POST https://generativelanguage.googleapis.com/v1beta/interactions` and persists `upstream_session_id`.
3. **Managed sessions (`relayMode: "server-metered"`)**: OpenGen never exposes raw upstream Google ephemeral tokens to untrusted clients. Instead, `/signal` returns `{ protocol: "google-interactions-ws", action: "activate", relayMode: "server-metered", relayPath, relayUrl, relayToken, tokenExpiresAt, activatedAt, deadlineAt, heartbeatIntervalSeconds, steeringBudget }`. The client connects once to `relayUrl` using `Sec-WebSocket-Protocol: opengen-relay-v1, opengen-ticket.<relayToken>` (atomically consumed in PostgreSQL on upgrade; `refresh-token` is rejected). If that WebSocket never opens, try the same `relayUrl` and ticket once more: the ticket works only once, so a second try can never start or charge a second session. If that fails too, call `/end`. OpenGen sends the validated `world_setup` event upstream and strictly enforces the exact cumulative steering text-token (`2,048` tokens, max `400` UTF-8 bytes per message) and `user_action` (`1,200` events) ceilings derived in the managed reservation.
4. **BYOK sessions (`relayMode: "byok-direct"`)**: OpenGen returns `{ protocol, action, relayMode: "byok-direct", interactionId, ephemeralToken, tokenExpiresAt, activatedAt, deadlineAt, heartbeatIntervalSeconds, worldSetupPayload }`. Ephemeral tokens are **never** stored in PostgreSQL or logs, and total ephemeral token mints are capped at `3` per session (the initial `activate` plus up to `2` `refresh-token` calls) without ever extending `deadlineAt`.
5. Closing the browser WebRTC/WS connection does **not** halt Genie 4 server-side video token billing (`5,760` video output tokens/sec ≈ `$0.1008/s`). OpenGen's relay disconnect handler, `/end` handler, and 1-second background reaper enforce explicit server-side `cancel` / `complete` calls while ephemeral tokens expire automatically at their short session `expire_time`.
6. **Connection speed**: Genie 4 sends every frame as a separate picture, about 120 Mbit/s or close to 900 MB a minute at `720p` (measured on a managed session). On a slower connection the picture can stutter or fall behind.

## Managed billing holds, settlement, and reaper guarantees

- **Conservative upper-bound hold**: At `POST /v1/world-sessions`, OpenGen holds `max(minBillableSeconds, maxDurationSeconds) * worstCaseRate + headroom` (for example, `minimax/h3-max-director` reserves at worst-case `1080p` `$0.16/s` because control-channel switches happen browser→runner; `google/genie-4` reserves `5,760` video tok/s × `$17.50/1M` plus 2s teardown-latency and prompt-steering headroom).
- **Never over-floor short sessions**: Actual settlement uses authoritative provider billing (`FAL_BILLING_KEY` `/v1/models/billing-events` or Google Interactions token usage at `$1.50/1M` input, `$9.00/1M` text output, `$17.50/1M` video output) — or, when authoritative provider billing is unavailable, server-observed active duration clamped to `[minBillableSeconds, maxDurationSeconds]`. Stopping a 60-second session after 12 seconds settles 12 seconds (or `minBillableSeconds` when larger) and refunds the rest immediately.
- **1-second server reaper**: Runs continuously in the worker to expire unclaimed `creating` sessions (`$0` settled), recover orphaned activations, tear down sessions past `heartbeatTimeoutSeconds` (default `30`s) or hard `deadlineAt`, and finalize deferred billing settlement.
- **Concurrency & budget isolation**: World sessions enforce per-workspace and per-provider concurrency caps (`429`), API key monthly spending caps (`402`), workspace routing policies, and billing holds identically to `/v1/generations`.

## Signaling, heartbeat, and teardown examples

```bash tab="cURL"
export OPENGEN_API_URL="{{ORIGIN}}"

# 1. Create a bounded world session (deferred start; $0 upstream spend until /signal)
curl --fail-with-body -X POST "$OPENGEN_API_URL/v1/world-sessions" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: world-demo-001" \
  -d '{
    "modelId": "google/genie-4",
    "operation": "world-session",
    "input": {
      "prompt": "A sunlit coastal cliff trail overlooking turquoise waves, photorealistic first-person exploration.",
      "resolution": "720p",
      "maxDurationSeconds": 60
    },
    "billing": "managed",
    "maxCostMicros": 6500000
  }' > session.json

SESSION_ID="$(jq -r '.id' session.json)"

# 2. Activate (managed Genie 4 returns a single-use server-metered relayUrl/relayToken; BYOK returns ephemeralToken; fal WMA uses action="ice" then action="offer")
curl --fail-with-body -X POST "$OPENGEN_API_URL/v1/world-sessions/$SESSION_ID/signal" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"action":"activate","transport":"websocket"}'

# 3. Send periodic heartbeat while active
curl --fail-with-body -X POST "$OPENGEN_API_URL/v1/world-sessions/$SESSION_ID/heartbeat" \
  -H "Authorization: Bearer $OPENGEN_API_KEY"

# 4. End session explicitly to halt upstream billing and refund unused hold
curl --fail-with-body -X POST "$OPENGEN_API_URL/v1/world-sessions/$SESSION_ID/end" \
  -H "Authorization: Bearer $OPENGEN_API_KEY"

# 5. List recent sessions or recover by idempotency key
curl --fail-with-body "$OPENGEN_API_URL/v1/world-sessions?limit=20" \
  -H "Authorization: Bearer $OPENGEN_API_KEY"
curl --fail-with-body \
  "$OPENGEN_API_URL/v1/world-sessions/lookup?idempotencyKey=world-demo-001" \
  -H "Authorization: Bearer $OPENGEN_API_KEY"
```

```ts tab="TypeScript"
const baseUrl = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const headers = {
  Authorization: `Bearer ${process.env.OPENGEN_API_KEY}`,
  'Content-Type': 'application/json',
};

const session = await fetch(`${baseUrl}/v1/world-sessions`, {
  method: 'POST',
  headers: { ...headers, 'Idempotency-Key': 'world-demo-001' },
  body: JSON.stringify({
    modelId: 'google/genie-4',
    operation: 'world-session',
    input: {
      prompt: 'A sunlit coastal cliff trail overlooking turquoise waves.',
      resolution: '720p',
      maxDurationSeconds: 60,
    },
    billing: 'managed',
    maxCostMicros: 6500000,
  }),
}).then((r) => r.json());

// Activate session (or direct user to session.playgroundUrl)
const signal = await fetch(`${baseUrl}/v1/world-sessions/${session.id}/signal`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ action: 'activate', transport: 'webrtc' }),
}).then((r) => r.json());

const beat = await fetch(`${baseUrl}/v1/world-sessions/${session.id}/heartbeat`, {
  method: 'POST',
  headers,
}).then((r) => r.json());

const ended = await fetch(`${baseUrl}/v1/world-sessions/${session.id}/end`, {
  method: 'POST',
  headers,
}).then((r) => r.json());

console.log(signal.protocol, beat.remainingSeconds, ended.status);
```

```python tab="Python"
import os
import httpx

base_url = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
headers = {"Authorization": f"Bearer {os.environ['OPENGEN_API_KEY']}"}

with httpx.Client(base_url=base_url, headers=headers, timeout=30.0) as client:
    session = client.post(
        "/v1/world-sessions",
        headers={"Idempotency-Key": "world-demo-001"},
        json={
            "modelId": "google/genie-4",
            "operation": "world-session",
            "input": {
                "prompt": "A sunlit coastal cliff trail overlooking turquoise waves.",
                "resolution": "720p",
                "maxDurationSeconds": 60,
            },
            "billing": "managed",
            "maxCostMicros": 6500000,
        },
    ).raise_for_status().json()

    signal = client.post(
        f"/v1/world-sessions/{session['id']}/signal",
        json={"action": "activate", "transport": "webrtc"},
    ).raise_for_status().json()

    beat = client.post(f"/v1/world-sessions/{session['id']}/heartbeat").raise_for_status().json()
    ended = client.post(f"/v1/world-sessions/{session['id']}/end").raise_for_status().json()
    print(signal["protocol"], beat["remainingSeconds"], ended["status"])
```

```json tab="MCP"
{
  "tool": "world_session_list",
  "arguments": {
    "limit": 10
  }
}
```

```bash tab="CLI"
opengen world list --limit 10
opengen world get "$SESSION_ID"
opengen world recover --idempotency-key "$OPENGEN_IDEMPOTENCY_KEY"
opengen world end "$SESSION_ID"
```

## MCP tools & CLI commands

- **MCP (`/mcp` & `read`-auth `/mcp/readonly`)**: `world_session_create` (`generate` scope on `/mcp`), `world_session_get` (`read` scope on `/mcp` and `/mcp/readonly`), `world_session_list` (`read` scope on `/mcp` and `/mcp/readonly`), and `world_session_end` (`generate` scope on `/mcp`). See [MCP Server & Tools](/docs/mcp).
- **CLI (`@opengen-dev/cli`)**: `opengen world start --input request.json --idempotency-key <key> [--open]`, `opengen world get <id>`, `opengen world recover --idempotency-key <key>`, `opengen world list`, and `opengen world end <id>`.
- **Step-by-step walkthrough**: See the [Interactive World Sessions Guide](/docs/guides/world-session) for live supported models and copy-paste examples.
