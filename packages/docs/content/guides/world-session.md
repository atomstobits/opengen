---
slug: world-session
path: /docs/guides/world-session
section: guides
order: 17
title: Interactive World Sessions Guide — Genie 4 & fal | OpenGen
h1: Run real-time interactive world sessions
description: Run bounded real-time interactive world sessions on Google Genie 4 and fal Worlds with 2-phase deferred start, maxDurationSeconds holds, and MCP handoff.
summary: OpenGen world-session runs live interactive WebRTC world models (Google DeepMind Genie 4 and fal Worlds WMA models including ABot-World-0, Eden Live 5B/14B, MiniMax H3 Max Director, and LingBot World 2) through the stateful /v1/world-sessions control plane. Inspect per-model duration caps and session-second pricing via GET /v1/models/{provider}/{model}?operation=world-session, estimate your maxDurationSeconds hold via POST /v1/pricing/estimate, create a deferred-start session via POST /v1/world-sessions (or MCP world_session_create), hand off playgroundUrl to launch live WebRTC interaction, and stop explicitly via POST /v1/world-sessions/{id}/end so unused credit is released immediately.
agentPrompt: |
  Walk me through an interactive world-session on OpenGen ({{ORIGIN}}):
  1. Discover interactive world models via GET {{ORIGIN}}/v1/models?modality=world&operation=world-session (or MCP find_models with modality="world", operation="world-session", or collection="world-models"). Note any non-commercial research-only license (such as robbyant/lingbot-world-2 under CC BY-NC-SA 4.0).
  2. Inspect the target exact variant via GET {{ORIGIN}}/v1/models/{provider}/{model}?operation=world-session (or MCP get_model with detail="full", e.g. id="google/genie-4", operation="world-session", detail="full") to check capabilities.session (maxDurationSeconds, defaultMaxDurationSeconds, minBillableSeconds, transports, controls, audio) and published session-second pricing.
  3. Run POST {{ORIGIN}}/v1/pricing/estimate (or MCP estimate_cost) with the exact input.maxDurationSeconds and wait for my explicit confirmation of the selected route, maxDurationSeconds ceiling, and maxCostMicros budget hold.
  4. Never send operation="world-session" to POST /v1/generations (it returns 400 operation_requires_world_session). Persist a unique Idempotency-Key and call POST {{ORIGIN}}/v1/world-sessions (or MCP world_session_create on {{ORIGIN}}/mcp) to reserve the hold in status="creating" with $0 upstream spend until connected.
  5. Return the session ID, reservedMicros hold, creatingExpiresAt, and clickable playgroundUrl so I can click Start in the live WebRTC canvas. Use GET {{ORIGIN}}/v1/world-sessions/lookup?idempotencyKey=... or MCP world_session_get({ idempotencyKey }) to recover timeouts, and POST {{ORIGIN}}/v1/world-sessions/{id}/end or MCP world_session_end({ id }) to halt billing immediately.
keywords:
  - world-session
  - world models
  - Genie 4
  - fal Worlds
  - WebRTC
  - ABot-World-0
  - Eden Live
  - OpenGen
schemaType: HowTo
supportedOperation: world-session
reviewedAt: 2026-12-16
mcpTopic: generation
---

OpenGen `world-session` runs **real-time interactive streaming World Models** through the dedicated stateful **`/v1/world-sessions`** control plane (and MCP `world_session_*` tools), giving you hard `maxDurationSeconds` budget holds, 2-phase deferred start with `$0` idle-link billing, credential-safe WebRTC signaling, and an automatic server-side teardown reaper.

> [!IMPORTANT]
> `POST /v1/generations` (and MCP `generate`) intentionally rejects `operation: "world-session"` with `400 operation_requires_world_session`. Discovery and cost estimation still use the unified `/v1/models`, `/v1/pricing`, and `/v1/pricing/estimate` endpoints, while execution uses **`POST /v1/world-sessions`** (or MCP `world_session_create`). See [World Sessions Reference](/docs/world-sessions) for the full protocol state machine.

## 1. Compare interactive world models, caps, and licenses

All 7 world models expose exact `capabilities.session` bounds (`maxDurationSeconds`, `minBillableSeconds`, `transports`, `controls`, `audio`, `fps`) via `GET /v1/models/{provider}/{model}?operation=world-session`:

| Model                                                                                       | Provider / Transport                  | Published Rate (`session-second`)              | Duration Caps & Minimums                 | Audio & Controls                                            | License / Notes                                                                        |
| ------------------------------------------------------------------------------------------- | ------------------------------------- | ---------------------------------------------- | ---------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| [Genie 4](/google/genie-4) (`google/genie-4`)                                               | Google Interactions (`webrtc` / `ws`) | `≈$0.1008 / s` (`$17.50/1M` video tok @ 24fps) | `1`s min · `120`s hard cap               | `720p` + stereo audio · keyboard, prompt steering           | Closed commercial (Paid Tier; US / Western Europe / Japan eligibility)                 |
| [ABot-World-0](/alibaba/abot-world-0) (`alibaba/abot-world-0`)                              | fal Worlds WMA (`webrtc`)             | `$0.00125 / s` (`$0.075 / min`)                | `1`s min · `300`s cap                    | `704p`@16fps video-only · keyboard, camera, steering, reset | **Apache-2.0 open-weights**                                                            |
| [Eden Live 5B Game](/vast/eden-live) (`vast/eden-live-5b-game`)                             | fal Worlds WMA (`webrtc`)             | `$0.0035 / s`                                  | `10`s min (`$0.035`) · `300`s cap        | `704p`@24fps · keyboard, pointer, camera, steering          | `edenlive-mixed` open-weights (commercial hosted on fal)                               |
| [Eden Live 14B Game](/vast/eden-live) (`vast/eden-live-14b-game`)                           | fal Worlds WMA (`webrtc`)             | `$0.01 / s`                                    | `10`s min (`$0.10`) · `300`s cap         | `480p`@16fps · keyboard, pointer, camera, steering          | `edenlive-mixed` open-weights (commercial hosted on fal)                               |
| [MiniMax H3 Max Director](/minimax/h3-max-director) (`minimax/h3-max-director`)             | fal Worlds WMA (`webrtc`)             | `$0.08/s` (`480p`/`768p`), `$0.16/s` (`1080p`) | `60`s min (`$4.80`/`$9.60`) · `900`s cap | `24fps` + Opus audio · live prompt steering                 | Closed; managed hold reserves worst-case `1080p` (`$0.16/s`), settles actual           |
| [H3 Max Reference Director](/minimax/h3-max-director) (`minimax/h3-max-reference-director`) | fal Worlds WMA (`webrtc`)             | `$0.05/s`–`$0.06/s` (`480p`–`1440p`)           | `60`s min · `900`s cap                   | `24fps` + audio · up to `9` image + `3` audio refs          | Closed provisional-experiment; managed hold reserves `1.2x` (`$0.06/s`) + ref headroom |
| [LingBot World 2](/robbyant/lingbot-world-2) (`robbyant/lingbot-world-2`)                   | fal Worlds WMA (`webrtc`)             | `$0.00125 / s` (`$0.075 / min`)                | `1`s min · `300`s cap                    | `960p`@48fps video-only · keyboard, camera, steering, reset | **CC BY-NC-SA 4.0 — non-commercial research only**                                     |

```bash tab="cURL"
# Discover all interactive world models
curl --fail-with-body \
  "{{ORIGIN}}/v1/models?modality=world&operation=world-session"

# Inspect Google Genie 4 capabilities.session bounds and token-derived rate
curl --fail-with-body \
  "{{ORIGIN}}/v1/models/google/genie-4?operation=world-session"
```

```ts tab="TypeScript"
const origin = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const detail = await fetch(`${origin}/v1/models/google/genie-4?operation=world-session`).then((r) =>
  r.json(),
);
console.log(detail.model.generationProfiles[0].capabilities.session);
```

```python tab="Python"
import os
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
with httpx.Client(timeout=30.0) as client:
    detail = client.get(
        f"{origin}/v1/models/google/genie-4",
        params={"operation": "world-session"},
    ).raise_for_status().json()
    print(detail["model"]["generationProfiles"][0]["capabilities"]["session"])
```

```json tab="MCP"
{
  "tool": "get_model",
  "arguments": {
    "id": "google/genie-4",
    "operation": "world-session",
    "detail": "full"
  }
}
```

```bash tab="CLI"
opengen catalog search --modality world --operation world-session
opengen catalog get google/genie-4
opengen pricing --model google/genie-4 --operation world-session
```

## 2. Estimate the `maxDurationSeconds` budget hold

Every world session requires an explicit or defaulted `input.maxDurationSeconds` ceiling (for example `60` seconds; capped at `120`s on `google/genie-4` and `300`–`900`s on fal Worlds). Run `POST /v1/pricing/estimate` first to inspect:

- `lowestEstimatedCostMicros`: expected spend if the session runs for the full `maxDurationSeconds`.
- `recommendedMaxCostMicros`: the conservative managed reservation hold (including teardown-latency grace seconds, steering-token headroom on Genie 4, or worst-case resolution ceiling on `minimax/h3-max-director`).

If you stop the session early (for example after 12 seconds of a 60-second ceiling), OpenGen settles only actual active usage (subject to `minBillableSeconds`) and releases every unused micro-USD back to your workspace balance.

```bash tab="cURL"
set -eu
umask 077
rm -f world-request.json
cat <<'JSON' > world-request.json
{
  "modelId": "alibaba/abot-world-0",
  "operation": "world-session",
  "input": {
    "prompt": "A misty bamboo courtyard at dusk with glowing stone lanterns along a cobblestone path.",
    "resolution": "704p",
    "maxDurationSeconds": 60
  },
  "routeId": "fal-undisclosed/alibaba-abot-world-0",
  "billing": "managed",
  "maxCostMicros": 100000
}
JSON
chmod 600 world-request.json

curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/pricing/estimate" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  --data @world-request.json
```

```json tab="MCP"
{
  "tool": "estimate_cost",
  "arguments": {
    "modelId": "alibaba/abot-world-0",
    "operation": "world-session",
    "input": {
      "prompt": "A misty bamboo courtyard at dusk with glowing stone lanterns along a cobblestone path.",
      "resolution": "704p",
      "maxDurationSeconds": 60
    },
    "routeId": "fal-undisclosed/alibaba-abot-world-0",
    "billing": "managed",
    "maxCostMicros": 100000
  }
}
```

```bash tab="CLI"
opengen pricing estimate --input world-request.json
```

## 3. Create a bounded session (2-phase deferred start & MCP handoff)

`POST /v1/world-sessions` (or MCP `world_session_create` / `opengen world start`) atomically reserves the `maxDurationSeconds` wallet hold, freezes encrypted provider credentials server-side, acquires a concurrency slot, and returns `201 Created` in **`status: "creating"`** with a clickable **`playgroundUrl`** and `creatingExpiresAt` — **with `$0` upstream GPU/token spend started yet**.

This 2-phase deferred start makes AI-agent handoff safe: an MCP agent creates the bounded session, hands `playgroundUrl` to the human, and billing begins only when the human clicks **Start** in `/playground` (or when a custom WebRTC client calls `POST /v1/world-sessions/{id}/signal`). If the link is never opened before `creatingExpiresAt`, OpenGen's reaper expires the session, settles `0` micro-USD, and releases 100% of the hold automatically.

```bash tab="cURL"
set -eu
umask 077
if [ -e world-submission.key ]; then
  echo "Existing world-submission.key found; recover via GET /v1/world-sessions/lookup first." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="world-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > world-submission.key)

curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/world-sessions" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $IDEMPOTENCY_KEY" \
  --data @world-request.json > world-session.json

# Print session ID and clickable Playground launch URL
jq '{ id, status, reservedMicros, creatingExpiresAt, playgroundUrl }' world-session.json
```

```ts tab="TypeScript"
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const origin = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const headers = {
  Authorization: `Bearer ${process.env.OPENGEN_API_KEY}`,
  'Content-Type': 'application/json',
};

const worldPayload = {
  modelId: 'alibaba/abot-world-0',
  operation: 'world-session',
  input: {
    prompt:
      'A misty bamboo courtyard at dusk with glowing stone lanterns along a cobblestone path.',
    resolution: '704p',
    maxDurationSeconds: 60,
  },
  routeId: 'fal-undisclosed/alibaba-abot-world-0',
  billing: 'managed',
  maxCostMicros: 100000,
} as const;

const estRes = await fetch(`${origin}/v1/pricing/estimate`, {
  method: 'POST',
  headers,
  body: JSON.stringify(worldPayload),
});
if (!estRes.ok) throw new Error(`Estimate failed (${estRes.status}): ${await estRes.text()}`);
const estimate = await estRes.json();

const eligibility = estimate.workspaceEligibility;
const canStart = Boolean(
  estimate.selectedRouteId &&
  eligibility?.policyAllowed === true &&
  eligibility.hasActiveBillingHold === false &&
  eligibility.executableCandidateCount > 0 &&
  (eligibility.billingMode === 'byok' || eligibility.sufficientBalance === true) &&
  Array.isArray(eligibility.blockers) &&
  eligibility.blockers.length === 0,
);
if (canStart && process.env.CONFIRM_SUBMIT === '1') {
  const idempotencyKey = `world-${randomUUID()}`;
  await writeFile(
    'world-submission.json',
    JSON.stringify({ idempotencyKey, payload: worldPayload }, null, 2),
    { mode: 0o600, flag: 'wx' },
  );
  const res = await fetch(`${origin}/v1/world-sessions`, {
    method: 'POST',
    headers: { ...headers, 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(worldPayload),
  });
  if (!res.ok) throw new Error(`Create session failed (${res.status}): ${await res.text()}`);
  const session = await res.json();
  console.log({ id: session.id, status: session.status, playgroundUrl: session.playgroundUrl });
}
```

```python tab="Python"
import json
import os
import uuid
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
auth = {"Authorization": f"Bearer {os.environ['OPENGEN_API_KEY']}"}
world_payload = {
    "modelId": "alibaba/abot-world-0",
    "operation": "world-session",
    "input": {
        "prompt": "A misty bamboo courtyard at dusk with glowing stone lanterns along a cobblestone path.",
        "resolution": "704p",
        "maxDurationSeconds": 60,
    },
    "routeId": "fal-undisclosed/alibaba-abot-world-0",
    "billing": "managed",
    "maxCostMicros": 100000,
}

with httpx.Client(timeout=45.0) as client:
    estimate = client.post(
        f"{origin}/v1/pricing/estimate",
        headers=auth,
        json=world_payload,
    ).raise_for_status().json()

    eligibility = estimate.get("workspaceEligibility") or {}
    can_start = (
        bool(estimate.get("selectedRouteId"))
        and eligibility.get("policyAllowed") is True
        and eligibility.get("hasActiveBillingHold") is False
        and eligibility.get("executableCandidateCount", 0) > 0
        and (eligibility.get("billingMode") == "byok" or eligibility.get("sufficientBalance") is True)
        and eligibility.get("blockers") == []
    )
    if can_start and os.environ.get("CONFIRM_SUBMIT") == "1":
        idempotency_key = f"world-{uuid.uuid4()}"
        fd = os.open("world-submission.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump({"idempotencyKey": idempotency_key, "payload": world_payload}, handle, indent=2)
        session = client.post(
            f"{origin}/v1/world-sessions",
            headers={**auth, "Idempotency-Key": idempotency_key},
            json=world_payload,
        ).raise_for_status().json()
        print(session["id"], session["status"], session.get("playgroundUrl"))
```

```json tab="MCP"
{
  "tool": "world_session_create",
  "arguments": {
    "idempotencyKey": "world-example-001",
    "modelId": "alibaba/abot-world-0",
    "operation": "world-session",
    "input": {
      "prompt": "A misty bamboo courtyard at dusk with glowing stone lanterns along a cobblestone path.",
      "resolution": "704p",
      "maxDurationSeconds": 60
    },
    "routeId": "fal-undisclosed/alibaba-abot-world-0",
    "billing": "managed",
    "maxCostMicros": 100000
  }
}
```

```bash tab="CLI"
set -eu
umask 077
if [ -e world-submission.key ]; then
  echo "Existing world-submission.key found; run 'opengen world recover --idempotency-key \"\$(cat world-submission.key)\"' first." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="world-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > world-submission.key)
opengen world start --input world-request.json --idempotency-key "$IDEMPOTENCY_KEY" --open > world-session.json
```

## 4. Connect, heartbeat, and stop cleanly

- **In `/playground`**: Opening `playgroundUrl` displays the cost hold summary and waits for an explicit **Start** click (never auto-starts a paid session on page load). While active, the player sends periodic heartbeats (`POST /v1/world-sessions/{id}/heartbeat`), keeps keyboard controls (`W/A/S/D`, arrows) scoped to the canvas, and fires `POST /v1/world-sessions/{id}/end` when you click **Stop** or close the tab (`pagehide` `keepalive`).
- **In custom WebRTC clients**:
  - **fal Worlds WMA (`fal-wma-webrtc-proxy`)**: call `POST /v1/world-sessions/{id}/signal` with `{ "action": "ice" }` to fetch ICE servers, construct a local non-trickle SDP offer, POST `{ "action": "offer", "sdp": "..." }` to `/signal` to receive `answerSdp` and `configurePayload`, send `POST /v1/world-sessions/{id}/heartbeat` every 5–10 seconds, and send `configurePayload` followed by WASD/prompt commands on the `"fal"` data channel.
  - **Google Genie 4 (`google-interactions-ws` / `google-interactions-webrtc`)**: call `POST /v1/world-sessions/{id}/signal` with `{ "action": "activate", "transport": "websocket" }`. Managed sessions return `relayMode: "server-metered"` with a single-use `relayUrl`, `relayToken`, and enforced `steeringBudget` (`Sec-WebSocket-Protocol: opengen-relay-v1, opengen-ticket.<relayToken>`) so cumulative steering tokens cannot exceed the credit hold. BYOK sessions return `relayMode: "byok-direct"` with a single-session scoped `ephemeralToken`, `interactionId`, and `worldSetupPayload` (provider `GEMINI_API_KEY` never leaves OpenGen). Send periodic `/heartbeat` calls while active. Genie 4 needs a fast connection: it sends about 120 Mbit/s, close to 900 MB a minute.
- **Guaranteed teardown**: Closing a browser tab does **not** halt Google Genie 4 billing on its own. Always call `POST /v1/world-sessions/{id}/end` (or MCP `world_session_end` / `opengen world end <id>`). If a client crashes, OpenGen's 1-second server reaper automatically terminates the upstream session after `heartbeatTimeoutSeconds` (default `30`s) or at hard `deadlineAt = activatedAt + maxDurationSeconds`, then settles actual usage and refunds every unused micro-USD.

```bash tab="cURL"
SESSION_ID="$(jq -r '.id' world-session.json)"

# Inspect current session status and settlement
curl --fail-with-body \
  "{{ORIGIN}}/v1/world-sessions/$SESSION_ID" \
  -H "Authorization: Bearer $OPENGEN_API_KEY"

# Explicitly end an active or unclaimed session to stop billing immediately
curl --fail-with-body -X POST \
  "{{ORIGIN}}/v1/world-sessions/$SESSION_ID/end" \
  -H "Authorization: Bearer $OPENGEN_API_KEY"
```

```json tab="MCP"
{
  "tool": "world_session_end",
  "arguments": {
    "id": "REPLACE_WITH_SESSION_ID"
  }
}
```

```bash tab="CLI"
SESSION_ID="$(jq -r '.id' world-session.json)"
opengen world get "$SESSION_ID"
opengen world end "$SESSION_ID"
```

## Next steps

- Read the full 7-endpoint protocol, signaling schemas, and reaper billing invariants in [World Sessions Reference](/docs/world-sessions).
- Generate durable `.glb` 3D assets instead of live streams in [Text to 3D](/docs/guides/text-to-3d) or [Image to 3D](/docs/guides/image-to-3d).
