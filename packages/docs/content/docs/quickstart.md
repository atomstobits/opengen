---
slug: quickstart
path: /docs/quickstart
section: getting-started
order: 1
title: Quickstart for Image, Video & Audio API | OpenGen
h1: Quickstart
description: Run your first private image, video, or audio generation on OpenGen in five minutes using raw HTTP, Streamable HTTP MCP, or the portable OpenGen CLI.
summary: OpenGen is a purely pay-as-you-go (no subscription, 0% direct markup) image, video, and audio API gateway for Seedance, Nano Banana, GPT Image, MiniMax, Kling, Wan, and more that helps you compare available published prices to find the cheapest provider for supported exact models through one canonical JSON contract. Check gateway liveness, compare exact model variants and published pricing (with unknown or usage-dependent rates kept explicit), run a stateless dry-run cost estimate, check your credit if the price is above $0, and submit once with a persisted Idempotency-Key to receive private signed media delivery.
agentPrompt: |
  Follow {{ORIGIN}}/docs/quickstart to run a safe, budget-checked OpenGen generation:
  1. Check gateway health at GET {{ORIGIN}}/health and discover models via GET {{ORIGIN}}/v1/models (or MCP find_models on {{ORIGIN}}/mcp/readonly with zero auth).
  2. Inspect an exact variant such as openai/gpt-image-2 via GET {{ORIGIN}}/v1/models/openai/gpt-image-2?operation=text-to-image (or MCP get_model with detail="full" for the full JSON Schema, or omit detail for a compact summary).
  3. Estimate cost without spending via POST {{ORIGIN}}/v1/pricing/estimate (or MCP estimate_cost). Only if the price is above $0, check balance via GET {{ORIGIN}}/v1/balance (or MCP balance). With no credit on opengen.dev, estimate kling/kling-image-4.0 while signed in first. It is $0 for some new accounts. Say it is free only when that estimate is $0.
  4. Ask the user to confirm the exact model, route, and maxCostMicros spend cap before submitting.
  5. Persist a unique Idempotency-Key before calling POST {{ORIGIN}}/v1/generations with Prefer: wait=20 (or MCP generate with waitMs=20000). Never blind-retry on timeout; recover with GET {{ORIGIN}}/v1/generations/lookup?idempotencyKey=... or job_get({ idempotencyKey }).
keywords:
  - quickstart
  - raw http
  - curl
  - typescript
  - python
  - mcp
  - cli
  - idempotency-key
  - what is opengen
  - get started
  - start
  - sign up
  - create an account
  - free images
  - free trial
  - free credit
  - install the cli
  - javascript
  - node
  - try it
schemaType: HowTo
reviewedAt: 2026-12-24
mcpTopic: quickstart
---

## Make your first image

One key, one command, one image.

1. **Get a key.** Sign in and open [`/app/keys`](/app/keys). Press **Create key and copy the command**.
2. **Run the command.** Paste it into a terminal and press Enter. It needs only `curl`. On Windows, use WSL or Git Bash.
3. **Open the image.** The command waits until the image is ready, saves it in the folder you are in, and prints where. Running it again gives you the same image, not a second one.

The page shows the price before you run anything. On hosted [opengen.dev](https://opengen.dev), it is $0 while your account has a free image left, and **Make it here** shows the same image on the page without a terminal. See [who gets free images](#free-images-for-new-accounts). A self-hosted gateway has no free images, so its page shows a price.

The button is there until you have a key. After that, use **Add key**, which gives you the same kind of command.

### Set your key once

The copied command sets your key for that terminal window. In a new window, set it again. Every example on this page then uses it:

```bash
export OPENGEN_API_URL="{{ORIGIN}}"
export OPENGEN_API_KEY="og_sk_..."
```

With the key set, this is the whole command for the free image on opengen.dev:

```bash
(
  echo 'Making your image. This can take a minute.'
  stop=$(($(date +%s) + 240)); misses=0
  while :; do
    reply=$(curl -sS --max-time 60 -w '%{http_code}' -X POST '{{ORIGIN}}/v1/generations' \
      -H "Authorization: Bearer $OPENGEN_API_KEY" \
      -H 'Content-Type: application/json' \
      -H 'Idempotency-Key: quickstart-first-image' \
      -H 'Prefer: wait=25' \
      -d '{"modelId":"kling/kling-image-4.0","operation":"text-to-image","billing":"managed","input":{"prompt":"A paper boat drifts across a sunlit pond."},"maxCostMicros":0,"routeId":"kling-ap-southeast-1/kling-kling-image-4.0"}')
    body=${reply%???}; code=${reply#"${reply%???}"}
    case $code in
      202) echo 'Still working on it.' ;;
      000 | 429 | 5??) misses=$((misses + 1)) ;;
      *) break ;;
    esac
    if [ $misses -ge 3 ] || [ "$(date +%s)" -ge $stop ]; then break; fi
    sleep 2
  done
  output=${body#*'"outputs":['}
  url=${output#*'"url":"'}; url=${url%%'"'*}
  type=${output#*'"mediaType":"image/'}; type=${type%%'"'*}
  case $url in
    http*)
      file=opengen-first-image.$type
      if curl -fsSL --max-time 120 -o "$file" "$url"; then echo "Saved $PWD/$file"; exit 0; fi
      echo "The image is ready but was not saved. Open this link: $url" ;;
    *)
      case $code in 202) ;; *) printf '%s\n' "$body" ;; esac
      case $code in 202 | 000 | 429 | 5??)
        echo 'No image yet. Run the same command again later, or look in {{ORIGIN}}/app/activity'
        echo 'It gives you the same image, not a second one.' ;;
      esac ;;
  esac
  exit 1
)
```

`maxCostMicros` is `0`, so this request can never spend credit. If your account has no free image left, it makes nothing and prints why. On a self-hosted gateway, use the command from [`/app/keys`](/app/keys) instead.

## When to use OpenGen

Reach for OpenGen when an agent or developer needs to:

- **Compare published prices to find the cheapest provider for supported exact models before spending:** compare Seedance, Nano Banana, GPT Image, MiniMax, Kling, Wan, Seedream, FLUX, and other exact variants side by side across official and partner regional providers — with source-linked published rates (leaving unknown or usage-dependent tariffs explicit), endpoint regions, inference scopes, and privacy disclosures — without merging derivatives by name.
- **Pay strictly as you go — no subscription or seat fees:** run zero-auth discovery and `$0`-spend dry-run estimates via [`/mcp/readonly`]({{ORIGIN}}/mcp/readonly) (`find_models`, `get_model`, `estimate_cost`, `search_docs`) or unauthenticated REST ([`GET /v1/models`]({{ORIGIN}}/v1/models), `GET /v1/models/{provider}/{model}`, POST {{ORIGIN}}/v1/pricing/estimate), then fund prepaid USD credit (upfront Stripe card processing fees disclosed before checkout) or use BYOK at 0% markup on direct routes.
- **Execute durable multi-provider generations with one canonical schema:** submit `{ modelId, operation, input, billing, maxCostMicros }` via authenticated Streamable HTTP MCP ([`/mcp`]({{ORIGIN}}/mcp) with OAuth 2.1 DCR + PKCE), REST (POST {{ORIGIN}}/v1/generations), or `@opengen-dev/cli` with a persisted `Idempotency-Key`, Ed25519-signed webhooks, and read-only recovery.
- **Manage workspace-private assets and outputs:** upload, import, reuse, list, and delete workspace-private media ([`POST /v1/assets`]({{ORIGIN}}/v1/assets), [`GET /v1/assets`]({{ORIGIN}}/v1/assets), `DELETE /v1/assets?key=`, and MCP `upload_asset` / `delete_asset` / `purge_job_outputs`); all user generations stay private to the owning workspace.
- **Audit workspace spend, reliability, and latency:** inspect settled/held micro-USD spend and observed latency cohorts via MCP `analytics` or [`GET /v1/analytics`]({{ORIGIN}}/v1/analytics).

## Prerequisites

OpenGen exposes a single canonical HTTP API, Streamable HTTP MCP servers (`/mcp` and zero-auth `/mcp/readonly`), and a zero-dependency portable CLI ([`@opengen-dev/cli`](https://www.npmjs.com/package/@opengen-dev/cli) on npm, Node.js `22.12+`). Standalone third-party SDK packages are deferred — use standard `curl`, `fetch`, Python `httpx`, MCP, or the CLI directly.

Choose the fastest path to get connected:

1. **Connect Full MCP (OAuth — fastest for AI agents & IDEs):** Add {{ORIGIN}}/mcp in [Claude](/docs/clients/claude), [ChatGPT](/docs/clients/chatgpt), [Claude Code](/docs/clients/claude-code), [Codex](/docs/clients/codex), [Cursor](/docs/clients/cursor), or run `opengen login` with the [CLI](/docs/clients/cli). On hosted OpenGen and sign-in-enabled gateways, OAuth 2.1 DCR + PKCE opens browser sign-in and creates your free workspace automatically with no manual API key (use the **MCP** or **CLI** tabs in the steps below if you skip step 2; on self-hosted gateways without sign-in, configure OIDC or mint a scoped workspace key via `POST /v1/keys` for consent).
2. **Create a workspace API key (required for the raw HTTP `cURL`, `TypeScript`, and `Python` balance/generation steps below, scripts, or non-OAuth agents):** Sign in self-serve at [`/auth/login?returnTo=%2Fapp%2Fkeys`](/auth/login?returnTo=%2Fapp%2Fkeys) (or `/auth/login` on OIDC-configured gateways), create a scoped `og_sk_...` key with `read` and `generate` scopes in [`/app/keys`](/app/keys), and export `OPENGEN_API_URL` (defaults to {{ORIGIN}}) and `OPENGEN_API_KEY` before running authenticated HTTP calls (never send a third-party provider key as an OpenGen Bearer token).
3. **Try zero-auth discovery first (no login, `$0` spend):** Browse `GET /v1/models`, `GET /v1/models/{provider}/{model}`, `GET /v1/pricing`, `POST /v1/pricing/estimate`, [`/playground`](/playground), or [`/mcp/readonly`]({{ORIGIN}}/mcp/readonly) (`find_models`, `get_model`, `estimate_cost`, `search_docs`), then switch to [`/mcp`]({{ORIGIN}}/mcp) or add an API key when ready to generate.

> [!NOTE]
> **Workspace funding & BYOK:** New personal workspaces start with `$0` managed credit. On hosted [opengen.dev](https://opengen.dev) (and billing-enabled EE deployments), add prepaid USD credit in [`/billing`](/billing) (minimum `$10` USD top-up) or connect your own encrypted provider key per deployment in [`/app/providers`](/app/providers) and pass `"billing": "byok"` (0% OpenGen markup). On self-hosted OSS gateways without OIDC, configure OIDC or use the operator bootstrap described in [Self-Hosting](/docs/guides/self-hosting): `MR_INITIAL_BALANCE_MICROS` seeds only the bootstrap workspace when it is first created, and operators fund any workspace via `POST /v1/workspaces/{id}/credits` authenticated with the `MR_API_TOKEN` Bearer token.

## Free images for new accounts

On hosted [opengen.dev](https://opengen.dev), a new account opened with Google or GitHub gets 2 free Kling Image 4.0 generations. An account opened with an emailed code gets none. The offer covers `kling/kling-image-4.0` on Kling's official route only. Self-hosted gateways do not include it.

Check before you generate. Sign in, or send your API key, and estimate this request:

```json
{
  "modelId": "kling/kling-image-4.0",
  "operation": "text-to-image",
  "routeId": "kling-ap-southeast-1/kling-kling-image-4.0",
  "input": { "prompt": "A red paper boat on a calm lake" },
  "billing": "managed",
  "maxCostMicros": 0
}
```

If `recommendedMaxCostMicros` is `0`, the image is free for this workspace. Submit the same request once, with `maxCostMicros` still `0` so it cannot spend credit. If it is `null` or more than `0`, the image is not free. An estimate without sign-in never shows the free price.

## 1. Check gateway liveness and discover models

Catalog discovery endpoints are unauthenticated, CORS-enabled (`Access-Control-Allow-Origin: *`), and CDN-cacheable (`Cache-Control: public, max-age=60, s-maxage=300`). By default, `GET /v1/models` returns compact summaries without embedded input schemas. Use `GET /v1/models/{provider}/{model}` to fetch one exact variant's full schemas, regional routes, privacy disclosures, deployments, and published pricing in a single call.

```bash tab="cURL"
export OPENGEN_API_URL="{{ORIGIN}}"

# Check gateway liveness
curl --fail-with-body "$OPENGEN_API_URL/health"

# Search compact image model summaries
curl --fail-with-body "$OPENGEN_API_URL/v1/models?modality=image&q=gpt-image-2"

# Inspect one exact variant, its schemas, routes, privacy disclosures, and pricing
curl --fail-with-body \
  "$OPENGEN_API_URL/v1/models/openai/gpt-image-2?operation=text-to-image"
```

```ts tab="TypeScript"
const baseUrl = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';

const health = await fetch(`${baseUrl}/health`).then((r) => r.json());
const detail = await fetch(`${baseUrl}/v1/models/openai/gpt-image-2?operation=text-to-image`).then(
  (r) => r.json(),
);

console.log(health.status, detail.model.id, detail.routes.length);
```

```python tab="Python"
import os
import httpx

base_url = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")

with httpx.Client(base_url=base_url, timeout=30.0) as client:
    health = client.get("/health").raise_for_status().json()
    detail = client.get(
        "/v1/models/openai/gpt-image-2",
        params={"operation": "text-to-image"},
    ).raise_for_status().json()

print(health["status"], detail["model"]["id"], len(detail["routes"]))
```

```json tab="MCP"
{
  "tool": "get_model",
  "arguments": {
    "id": "openai/gpt-image-2",
    "operation": "text-to-image",
    "detail": "full"
  }
}
```

```bash tab="CLI"
npm install --prefix "$HOME/.opengen/cli" @opengen-dev/cli --ignore-scripts --no-audit --no-fund
export PATH="$HOME/.opengen/cli/node_modules/.bin:$PATH"
export OPENGEN_API_URL="{{ORIGIN}}"

opengen catalog search "gpt-image-2" --modality image
opengen catalog get openai/gpt-image-2
```

For full details on collections, filters, and exact variant identity, see [Models & Catalog](/docs/models-and-catalog).

## 2. Estimate cost and check workspace balance

No account or key is needed for an estimate. Omit the Authorization header entirely when signed out. Before spending credit, run a stateless dry-run estimate against `POST /v1/pricing/estimate`. It validates the exact request payload against the canonical schema, computes per-route `estimatedCostMicros` and `recommendedMaxCostMicros` (in integer micro-USD, where `1 USD = 1,000,000 micro-USD`), and reports `workspaceEligibility` when authenticated — without reserving funds or contacting upstream providers.

```bash tab="cURL"
curl --fail-with-body -X POST "${OPENGEN_API_URL:-{{ORIGIN}}}/v1/pricing/estimate" \
  -H "Content-Type: application/json" \
  -d '{
    "modelId": "openai/gpt-image-2",
    "operation": "text-to-image",
    "input": {
      "prompt": "A brass compass resting on woven linen, soft north-window studio light",
      "resolution": "1K",
      "aspectRatio": "1:1",
      "quality": "low"
    },
    "billing": "managed",
    "maxCostMicros": 50000
  }'
```

```ts tab="TypeScript"
const baseUrl = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const headers = {
  'Content-Type': 'application/json',
};

const requestBody = {
  modelId: 'openai/gpt-image-2',
  operation: 'text-to-image',
  input: {
    prompt: 'A brass compass resting on woven linen, soft north-window studio light',
    resolution: '1K',
    aspectRatio: '1:1',
    quality: 'low',
  },
  billing: 'managed',
  maxCostMicros: 50000,
};

const estimate = await fetch(`${baseUrl}/v1/pricing/estimate`, {
  method: 'POST',
  headers,
  body: JSON.stringify(requestBody),
}).then((r) => r.json());

console.log(estimate.selectedRouteId, estimate.recommendedMaxCostMicros);
```

```python tab="Python"
import os
import httpx

base_url = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")

payload = {
    "modelId": "openai/gpt-image-2",
    "operation": "text-to-image",
    "input": {
        "prompt": "A brass compass resting on woven linen, soft north-window studio light",
        "resolution": "1K",
        "aspectRatio": "1:1",
        "quality": "low",
    },
    "billing": "managed",
    "maxCostMicros": 50000,
}

with httpx.Client(base_url=base_url, timeout=30.0) as client:
    estimate = client.post("/v1/pricing/estimate", json=payload).raise_for_status().json()

print(estimate["selectedRouteId"], estimate["recommendedMaxCostMicros"])
```

```json tab="MCP"
{
  "tool": "estimate_cost",
  "arguments": {
    "modelId": "openai/gpt-image-2",
    "operation": "text-to-image",
    "input": {
      "prompt": "A brass compass resting on woven linen, soft north-window studio light",
      "resolution": "1K",
      "aspectRatio": "1:1",
      "quality": "low"
    },
    "billing": "managed",
    "maxCostMicros": 50000
  }
}
```

```bash tab="CLI"
umask 077
rm -f request.json
cat <<'EOF' > request.json
{
  "modelId": "openai/gpt-image-2",
  "operation": "text-to-image",
  "input": {
    "prompt": "A brass compass resting on woven linen, soft north-window studio light",
    "resolution": "1K",
    "aspectRatio": "1:1",
    "quality": "low"
  },
  "billing": "managed",
  "maxCostMicros": 50000
}
EOF
chmod 600 request.json

opengen pricing estimate --input request.json
```

> [!TIP]
> Inspect published list rates across all serving providers for [GPT Image 2](/openai/gpt-image-2) via `GET /v1/pricing?modelId=openai/gpt-image-2` or [Pricing & Analytics](/docs/pricing-and-analytics). Unknown prices always remain `null` or omitted, never `$0`.

> [!IMPORTANT]
> Check that the selected route is executable and review its estimate and recommended limit. A missing recommendation is not a zero price. Before generating, sign in, check your available credit and ask for approval of the exact input, provider and maximum charge.

### Check your balance after signing in

Use a key with read access, MCP `balance` or `opengen balance` after `opengen login`. This private step is separate from the free estimate.

```bash
curl --fail-with-body "$OPENGEN_API_URL/v1/balance" -H "Authorization: Bearer $OPENGEN_API_KEY"
```

## 3. Submit once with an Idempotency-Key

This sample costs money. It needs credit in [`/billing`](/billing), or a provider key of your own with `"billing": "byok"`. For a first run at $0, use [the command above](#make-your-first-image).

Every `POST /v1/generations` call requires a caller-generated `Idempotency-Key` header (1–200 characters). Persist both the key and the exact request payload into a private per-submission file before sending, and refuse to overwrite an existing unresolved submission record so retries never create a second paid job.

OpenGen is queue-first (`202 Accepted` by default). For fast image models, add RFC 7240 `Prefer: wait=20` (clamped `0–25` seconds; or MCP `waitMs=20000` / CLI `--wait 20`). If the generation finishes with available private delivery within the wait window, OpenGen returns `200 OK` with signed output URLs in one round-trip; otherwise it returns `202 Accepted` with a `Location: /v1/generations/{id}` header so you can poll or stream updates.

```bash tab="cURL"
set -eu
umask 077

RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
OPENGEN_IDEMPOTENCY_KEY="quickstart-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
SUBMISSION_JSON="$(cat <<'JSON' | jq --arg key "$OPENGEN_IDEMPOTENCY_KEY" '{ idempotencyKey: $key, payload: . }'
{
  "modelId": "openai/gpt-image-2",
  "operation": "text-to-image",
  "input": {
    "prompt": "A brass compass resting on woven linen, soft north-window studio light",
    "resolution": "1K",
    "aspectRatio": "1:1",
    "quality": "low"
  },
  "billing": "managed",
  "maxCostMicros": 50000
}
JSON
)"

# Atomically claim quickstart-submission.json with both key and exact payload (refuses overwrite on rerun)
(set -C; printf '%s\n' "$SUBMISSION_JSON" > quickstart-submission.json)

jq '.payload' quickstart-submission.json | curl --fail-with-body -i -X POST "$OPENGEN_API_URL/v1/generations" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $OPENGEN_IDEMPOTENCY_KEY" \
  -H "Prefer: wait=20" \
  --data-binary @-
```

```ts tab="TypeScript"
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const baseUrl = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const payload = {
  modelId: 'openai/gpt-image-2',
  operation: 'text-to-image',
  input: {
    prompt: 'A brass compass resting on woven linen, soft north-window studio light',
    resolution: '1K',
    aspectRatio: '1:1',
    quality: 'low',
  },
  billing: 'managed',
  maxCostMicros: 50000,
} as const;

// Persist idempotencyKey + exact payload exclusively (flag: 'wx' fails if an unresolved record exists).
const idempotencyKey = `quickstart-${randomUUID()}`;
await writeFile(
  'quickstart-submission.json',
  JSON.stringify({ idempotencyKey, payload }, null, 2),
  { mode: 0o600, flag: 'wx' },
);

const response = await fetch(`${baseUrl}/v1/generations`, {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${process.env.OPENGEN_API_KEY}`,
    'Content-Type': 'application/json',
    'Idempotency-Key': idempotencyKey,
    Prefer: 'wait=20',
  },
  body: JSON.stringify(payload),
});
if (!response.ok) {
  throw new Error(`Submission failed (${response.status}): ${await response.text()}`);
}

const job = await response.json();
console.log(response.status, job.id, job.status, job.deliveryStatus);
```

```python tab="Python"
import json
import os
import uuid
import httpx

base_url = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
payload = {
    "modelId": "openai/gpt-image-2",
    "operation": "text-to-image",
    "input": {
        "prompt": "A brass compass resting on woven linen, soft north-window studio light",
        "resolution": "1K",
        "aspectRatio": "1:1",
        "quality": "low",
    },
    "billing": "managed",
    "maxCostMicros": 50000,
}

# Persist idempotency_key + exact payload exclusively (O_EXCL fails if an unresolved record exists).
idempotency_key = f"quickstart-{uuid.uuid4()}"
fd = os.open("quickstart-submission.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
with os.fdopen(fd, "w", encoding="utf-8") as handle:
    json.dump({"idempotencyKey": idempotency_key, "payload": payload}, handle, indent=2)

with httpx.Client(base_url=base_url, timeout=35.0) as client:
    response = client.post(
        "/v1/generations",
        headers={
            "Authorization": f"Bearer {os.environ['OPENGEN_API_KEY']}",
            "Idempotency-Key": idempotency_key,
            "Prefer": "wait=20",
        },
        json=payload,
    )
    response.raise_for_status()
    job = response.json()

print(response.status_code, job["id"], job["status"], job["deliveryStatus"])
```

```json tab="MCP"
{
  "tool": "generate",
  "arguments": {
    "modelId": "openai/gpt-image-2",
    "operation": "text-to-image",
    "input": {
      "prompt": "A brass compass resting on woven linen, soft north-window studio light",
      "resolution": "1K",
      "aspectRatio": "1:1",
      "quality": "low"
    },
    "billing": "managed",
    "maxCostMicros": 50000,
    "idempotencyKey": "quickstart-2026-12-02-compass-01",
    "waitMs": 20000
  }
}
```

```bash tab="CLI"
set -eu
umask 077

RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
OPENGEN_IDEMPOTENCY_KEY="quickstart-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
SUBMISSION_JSON="$(jq -n --arg key "$OPENGEN_IDEMPOTENCY_KEY" --slurpfile payload request.json \
  '{ idempotencyKey: $key, payload: $payload[0] }')"
(set -C; printf '%s\n' "$SUBMISSION_JSON" > quickstart-submission.json)

opengen generate --input request.json --idempotency-key "$OPENGEN_IDEMPOTENCY_KEY" --wait 20
```

> [!WARNING]
> If the network disconnects before you receive a job ID, do **not** overwrite `quickstart-submission.json` or generate a new `Idempotency-Key`. Read the saved key from `quickstart-submission.json` and call read-only `GET /v1/generations/lookup?idempotencyKey=...` (or MCP `job_get({ idempotencyKey })` / `opengen job recover --idempotency-key ...`):
>
> ```bash
> IDEMPOTENCY_KEY=$(jq -r '.idempotencyKey' quickstart-submission.json)
> curl --fail-with-body -G "$OPENGEN_API_URL/v1/generations/lookup" \
>   --data-urlencode "idempotencyKey=$IDEMPOTENCY_KEY" \
>   -H "Authorization: Bearer $OPENGEN_API_KEY"
> # Or via CLI:
> opengen job recover --idempotency-key "$IDEMPOTENCY_KEY"
> ```

## 4. Follow progress and download private output

When a request returns `202 Accepted` (or `deliveryStatus: "pending"`), follow status via Server-Sent Events (`GET /v1/generations/{id}/events`), compact long-polling (`GET /v1/generations/{id}/status`), or webhooks (`webhookUrl`), then fetch the full job via `GET /v1/generations/{id}` once `deliveryStatus` is `"available"` or `"partial"`.

All user outputs remain private to the owning workspace. Each item in `outputs[]` carries a short-lived, query-free first-party signed URL (`/media/v1.<payload>.<hmac>.<ext>` on {{ORIGIN}}) served with `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer`, and `X-Robots-Tag: noindex, nofollow, noarchive`. If a link expires, re-read `GET /v1/generations/{id}` (or MCP `job_get`) to mint a fresh link while outputs are retained.

```bash tab="cURL"
# Read full job and fresh signed download URLs
curl --fail-with-body "$OPENGEN_API_URL/v1/generations/$JOB_ID" \
  -H "Authorization: Bearer $OPENGEN_API_KEY"

# Download the private output file cleanly (follows 302 for videos and >3.5 MiB images)
curl --fail -L -o output.png "$SIGNED_OUTPUT_URL"
```

```ts tab="TypeScript"
const baseUrl = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const headers = { Authorization: `Bearer ${process.env.OPENGEN_API_KEY}` };
const jobId: string = job.id;

let afterRevision: string | undefined;
while (true) {
  const qs = new URLSearchParams({ waitMs: '20000' });
  if (afterRevision) qs.set('afterRevision', afterRevision);
  const statusRes = await fetch(`${baseUrl}/v1/generations/${jobId}/status?${qs}`, {
    headers,
  });
  if (!statusRes.ok) {
    throw new Error(`Status poll failed (${statusRes.status}): ${await statusRes.text()}`);
  }
  const { job: status } = await statusRes.json();
  afterRevision = status.revision;
  const stillActive =
    ['queued', 'submitting', 'running'].includes(status.status) ||
    (status.status === 'succeeded' && status.deliveryStatus === 'pending');
  if (!stillActive) break;
}

const detailRes = await fetch(`${baseUrl}/v1/generations/${jobId}`, { headers });
if (!detailRes.ok) {
  throw new Error(`Job detail failed (${detailRes.status}): ${await detailRes.text()}`);
}
const finalJob = await detailRes.json();
console.log(finalJob.status, finalJob.deliveryStatus);
if (Array.isArray(finalJob.outputs) && finalJob.outputs.length > 0) {
  console.log(finalJob.outputs[0].url);
} else if (finalJob.structuredError) {
  console.error(finalJob.structuredError);
}
```

```python tab="Python"
import os
import httpx

base_url = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
headers = {"Authorization": f"Bearer {os.environ['OPENGEN_API_KEY']}"}
job_id = job["id"]

with httpx.Client(base_url=base_url, headers=headers, timeout=30.0) as client:
    after_revision = None
    while True:
        params: dict[str, object] = {"waitMs": 20000}
        if after_revision:
            params["afterRevision"] = after_revision
        status = client.get(
            f"/v1/generations/{job_id}/status",
            params=params,
        ).raise_for_status().json()["job"]
        after_revision = status["revision"]
        still_active = status["status"] in {"queued", "submitting", "running"} or (
            status["status"] == "succeeded" and status["deliveryStatus"] == "pending"
        )
        if not still_active:
            break

    final_job = client.get(f"/v1/generations/{job_id}").raise_for_status().json()

print(final_job["status"], final_job.get("deliveryStatus"))
outputs = final_job.get("outputs") or []
if outputs:
    print(outputs[0]["url"])
elif final_job.get("structuredError"):
    print(final_job["structuredError"])
```

```json tab="MCP"
{
  "tool": "job_get",
  "arguments": {
    "id": "00000000-0000-4000-8000-000000000001",
    "waitMs": 25000
  }
}
```

```bash tab="CLI"
opengen job wait "$JOB_ID"
opengen job get "$JOB_ID"
```

## Next steps

- Configure workspace API keys, OAuth 2.1 grants, and least-privilege scopes in [Authentication & Scopes](/docs/authentication).
- Connect ChatGPT, Claude, Codex, Claude Code, Cursor, or Grok Bot via [MCP Server & Tools](/docs/mcp) and [Agent Clients](/docs/clients).
- Upload private images, videos, or audio for editing and video conditioning in [Private Assets](/docs/assets) and [Image-to-Video Guide](/docs/guides/image-to-video).
- Explore all 31 public OpenAPI 3.1 endpoints interactively in the [API Reference](/docs/api).
