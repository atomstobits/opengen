---
slug: errors
path: /docs/errors
section: reference
order: 2
title: Errors, Rate Limits & Safe Recovery | OpenGen
h1: Errors & Recovery
description: Handle OpenGen HTTP error codes, job structuredError values, RateLimit and Retry-After headers, and safe idempotent recovery without duplicate spend.
summary: OpenGen returns structured JSON error envelopes with Cache-Control no-store on every non-2xx response, exposes RateLimit, RateLimit-Policy, and Retry-After headers for backpressure, and attaches typed structuredError objects to jobs. On network timeouts or submission-unknown states, recover read-only via GET /v1/generations/lookup or MCP job_get without blind paid retries.
agentPrompt: |
  Handle OpenGen API errors and timeouts safely using {{ORIGIN}}/docs/errors:
  1. Never invent a new Idempotency-Key after a timeout, 5xx, or dropped connection on POST {{ORIGIN}}/v1/generations — call read-only GET {{ORIGIN}}/v1/generations/lookup?idempotencyKey=... or MCP job_get({ idempotencyKey }) first.
  2. Never treat a 404 lookup on an in-flight request as proof of rejection, and NEVER submit a replacement job when status is submission-unknown or structuredError.recovery is "operator".
  3. Inspect RateLimit, RateLimit-Policy, and Retry-After headers on 429 responses before backing off; only retry read/status polls automatically, or replay POST with the exact persisted Idempotency-Key and byte-identical payload.
  4. On 400 invalid_generation, read error.issues[] and inspect GET {{ORIGIN}}/v1/models/{provider}/{model} (or MCP get_model with detail="full") to correct unsupported arguments before asking the user to re-confirm budget.
keywords:
  - errors
  - error codes
  - rate limit
  - retry-after
  - submission-unknown
  - recovery
  - too many requests
  - timeout
  - timed out
  - generation failed
  - paying twice
  - charged twice
  - retry safely
schemaType: TechArticle
reviewedAt: 2027-01-01
mcpTopic: recovery
---

## Standard error envelopes

Every HTTP error response is served with `Cache-Control: no-store` and returns a consistent JSON object. Schema validation failures on canonical generation requests (`400 invalid_generation`) also attach an `issues[]` array pinpointing each offending field:

```json
{
  "error": {
    "code": "invalid_generation",
    "message": "input.duration: Duration is outside this model capability.",
    "issues": [
      {
        "code": "unsupported_duration",
        "field": "input.duration",
        "message": "Duration is outside this model capability.",
        "limit": "4–12",
        "received": 30
      }
    ]
  }
}
```

A `401` says whether a key was missing or not accepted, and where to go next:

```json
{
  "error": {
    "code": "unauthorized",
    "message": "No API key or sign-in was sent. Send a key as Authorization: Bearer <key>.",
    "signUpUrl": "{{ORIGIN}}/auth/login?returnTo=%2Fapp%2Fkeys",
    "apiKeysUrl": "{{ORIGIN}}/app/keys",
    "docsUrl": "{{ORIGIN}}/docs/authentication"
  }
}
```

The links point at the gateway you called. A gateway without sign-in leaves out `signUpUrl` and `apiKeysUrl`. The reply never says whether a rejected key once existed. A `401` from `/mcp` or `/mcp/readonly` has the same `message` and links beside `"error": "unauthorized"`.

Over Streamable HTTP MCP (`/mcp` and `/mcp/readonly`), tool failures set `isError: true` and carry the same `{ "error": { "code", "message" } }` object in `structuredContent` and text content.

### Dry-run `invalid_generation` hints and optional `suggestedRequest`

On `400 invalid_generation` responses, OpenGen attaches structured repair metadata alongside `error.issues[]`: `error.hint`, `error.acceptedInputFields[]`, `error.allowedValues` (`resolution`, `aspectRatio`, `size`, `duration`, `quality`), `error.suggestedFix` (for example clamping out-of-range duration, picking the closest supported resolution or aspect ratio, or guiding `input.size` vs `resolution`/`aspectRatio`), and a model `error.example`.

For dry-run estimates (`POST /v1/pricing/estimate`, `POST /v1/pricing/estimate/batch`, and MCP `estimate_cost`), when all issues can be repaired cleanly into a schema-valid payload within `4 KiB` UTF-8, OpenGen also returns an optional `error.suggestedRequest` preserving valid envelope constraints (`billing`, `routeId`, `routing`, `maxCostMicros`, `queueStartDeadlineAt`, `webhookUrl`, `webhookEvents`, `metadata`, `reverseVideo`, `previousJobId`, `feeAcceptance`) and the `{ "requests": [...] }` wrapper on batch estimates (oversized suggestions are omitted to keep replies bounded). Because `suggestedRequest` may change output dimensions, duration, aspect ratio, or strip unsupported keys — and because MCP `estimate_cost` accepts dry-run-only coercions (`input.text` → `input.prompt`, exact full-match `WxH` `input.size` presets → `resolution` + `aspectRatio` on non-`size` models, and omitted `input`/`prompt` on fixed-price text operations) that `POST /v1/generations` / MCP `generate` reject — always review any repaired parameters with the user and submit canonical fields when executing `generate`.

## HTTP status codes and API error codes

| Status | Verified `error.code` Values                                                                                                                                                                                                                                               | Cause & Recommended Action                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `400`  | `invalid_generation`, `invalid_input`, `idempotency_key_required`, `idempotency_required`, `invalid_prefer_header`, `invalid_status_wait`, `invalid_upload`, `invalid_asset_query`, `invalid_activity_query`, `invalid_input_url`, `invalid_input_media`, `invalid_base64` | Request failed schema, header, or container validation. Inspect `error.issues[]`, `error.suggestedFix`, `error.allowedValues`, or `GET /v1/models/{provider}/{model}` before retrying. Dry-run estimate errors may also return a bounded `error.suggestedRequest` (review any adjusted dimensions or parameters before approving generation, and always send canonical fields on `generate`)                                                                                                                                                        |
| `401`  | `unauthorized`                                                                                                                                                                                                                                                             | Missing, expired, malformed, or revoked Bearer token, session cookie, or audience-mismatched OAuth token. Follow the links in the reply, refresh the OAuth token or create a new API key                                                                                                                                                                                                                                                                                                                                                            |
| `402`  | `insufficient_balance`, `budget_exceeded`                                                                                                                                                                                                                                  | Workspace `availableMicros` is below the required reservation, or the route estimate exceeds `maxCostMicros`. Add workspace credit (via `/billing` on hosted gateways or operator credit grant / BYOK on self-hosted OSS) or adjust `maxCostMicros` with explicit user approval                                                                                                                                                                                                                                                                     |
| `403`  | `insufficient_scope`, `policy_denied`, `origin_denied`, `billing_hold`                                                                                                                                                                                                     | Token lacks `read`/`generate` scope, request violates a governance routing policy or spend cap, a cookie-bearing request failed CSRF `Origin` validation, or an active billing hold blocks a social video link                                                                                                                                                                                                                                                                                                                                      |
| `404`  | `not_found`, `collection_not_found`, `generation_schema_not_found`, `asset_not_found`, `workspace_not_found`                                                                                                                                                               | Owned job, asset, model, or collection does not exist in this workspace. Note: `404` on `/v1/generations/lookup` is **not** proof that a still-in-flight submission failed                                                                                                                                                                                                                                                                                                                                                                          |
| `405`  | `method_not_allowed`                                                                                                                                                                                                                                                       | Unsupported HTTP verb (for example `GET /mcp` returns `405` with `Allow: POST, OPTIONS`)                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `406`  | `Not Acceptable` (JSON-RPC `-32000`)                                                                                                                                                                                                                                       | MCP caller sent an `Accept` header explicitly rejecting `application/json` (such as `application/json;q=0, text/event-stream`)                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `408`  | `input_download_timeout`                                                                                                                                                                                                                                                   | Public HTTPS URL import exceeded the 30-second fetch deadline                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `409`  | `idempotency_conflict`, `billing_hold`, `asset_not_ready`, `asset_write_in_progress`, `job_not_terminal`, `output_purge_pending_settlement`, `output_delivery_in_progress`, `workspace_changed`                                                                            | State conflict: reusing an `Idempotency-Key` with a modified body (including `webhookUrl`/`webhookEvents`), active billing hold, unready asset, or attempting to purge outputs before terminal settlement                                                                                                                                                                                                                                                                                                                                           |
| `410`  | _(expired `/media` capability)_                                                                                                                                                                                                                                            | Signed first-party `/media/v1....` output link expired or job outputs were purged. Call `GET /v1/generations/{id}` (or MCP `job_get`) to mint a fresh link while retained                                                                                                                                                                                                                                                                                                                                                                           |
| `413`  | `upload_too_large`                                                                                                                                                                                                                                                         | Direct upload exceeded `4 MiB` (`multipart/form-data`), `3 MiB` (REST JSON `base64`), or `64 KiB` (MCP `upload_asset` `base64`). Switch to presigned single-PUT (`<= 100 MiB`)                                                                                                                                                                                                                                                                                                                                                                      |
| `415`  | `invalid_upload`                                                                                                                                                                                                                                                           | Missing `multipart/form-data` boundary or unsupported `Content-Type`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `422`  | `no_executable_route`, `input_media_not_accepted`, `invalid_generation_input`, `unsupported_operation`, `execution_scope_denied`                                                                                                                                           | Valid canonical request, but no candidate route matches your `routing` constraints, BYOK credentials, or server execution scope. Inspect `POST /v1/pricing/estimate` `candidates[].reason`. `input_media_not_accepted` means a file is outside the supplier's limits: the envelope includes structured `error.issues[]` (`path`, `mediaKind`, `rule`, `acceptedFormats?`, `routeId?`) and `error.alternativeRouteIds[]` when another executable route for that model accepts the file (and MCP `generate` adds `nextAction` and `recommendedTools`) |
| `429`  | `rate_limited`, `slow_down`, `media_concurrency_limit_exceeded`, `media_daily_quota_exceeded`, `social_video_quota_exceeded`                                                                                                                                               | Rate limit, dispatch backpressure, or included media utility quota exceeded. Honor `Retry-After`, `RateLimit` / `RateLimit-Policy`, and `error.quota` (when present) before retrying reads or idempotent lookups                                                                                                                                                                                                                                                                                                                                    |
| `503`  | `database_not_configured`, `storage_not_configured`, `authentication_not_configured`, `vault_not_configured`, `webhook_signing_not_configured`                                                                                                                             | Optional installation subsystem is unconfigured on a self-hosted gateway                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

## Job `structuredError` taxonomy

When an admitted generation encounters an execution, policy, or delivery issue, `GET /v1/generations/{id}` and `GET /v1/generations/{id}/status` populate `structuredError` (`{ code, category, reason?, billingStatus?, message, retryable, recovery, field?, providerCode?, alternativeRoute? }`). OpenGen never echoes raw upstream provider error prose; every failure is normalized into a closed-set OpenGen response:

- **`reason`** — canonical provider-agnostic reason (for example `content_policy`, `output_moderated`, `mesh_invalid`, `rate_limited`, `service_overloaded`, `execution_timeout`, `execution_failed`, `route_unavailable`, `byok_credentials_invalid`, `byok_quota_exceeded`, `interrupted`, `cancelled`, `delivery_failed`, or `outcome_pending`). On managed billing, upstream credential and quota failures normalize to `route_unavailable` rather than exposing provider key errors; on BYOK, they normalize to `byok_credentials_invalid` or `byok_quota_exceeded`.
- **`billingStatus`** — charge impact derived from persisted job settlement and credit-hold state (`not_charged`, `hold_pending`, or `charged`), omitted when unknown. For BYOK jobs, the value is `byok_provider_billed`: it follows BYOK billing mode or a BYOK credential/quota error (not a provider settlement record) and indicates provider-account billing responsibility while OpenGen charges `$0`.

When a managed route returns a verified zero-bill pre-acceptance quota, authentication, rate-limit, or overload rejection, OpenGen temporarily cools down and deprioritizes the affected managed supply or route across subsequent estimates and unpinned submissions (auto-clearing once a submission is accepted). If a verified zero-bill failure cannot fail over automatically (for example because `routeId` was pinned, `fallback: false` was set, no healthy backup fits the active budget hold, or execution hit a zero-bill `internal_error`/`timeout`), `alternativeRoute` (`{ routeId, estimatedCostMicros, recommendedMaxCostMicros }`) identifies the cheapest healthy alternative route (omitted when no healthy alternative remains) so you can re-estimate and ask for approval before submitting with a new `Idempotency-Key`.

> [!IMPORTANT]
> `structuredError.retryable: true` means it is safe to **retry reading or resuming the same existing job** (`recovery: "same_job"`). It is **never** an authorization to submit a second paid generation!

| `structuredError.code`          | Category        | `retryable` | `recovery`     | Meaning                                                                                                                                                                            |
| ------------------------------- | --------------- | ----------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `invalid_input`                 | `invalid_input` | `false`     | `edit_request` | Request contained an invalid or unsupported parameter                                                                                                                              |
| `provider_invalid_input`        | `invalid_input` | `false`     | `edit_request` | Input parameter or media asset (including 3D `input.sourceMesh`) was not accepted by this model                                                                                    |
| `policy_rejected`               | `policy`        | `false`     | `edit_request` | Rejected by applicable governance or safety policy                                                                                                                                 |
| `provider_policy_rejected`      | `policy`        | `false`     | `edit_request` | Blocked under model content safety policy or output moderation                                                                                                                     |
| `submission_rejected`           | `unknown`       | `false`     | `edit_request` | Generation request could not be accepted before execution                                                                                                                          |
| `submission_unknown`            | `unknown`       | `false`     | `operator`     | Acceptance could not be confirmed; hold stays active pending confirmation                                                                                                          |
| `byok_submission_unknown`       | `unknown`       | `false`     | `none`         | BYOK submission timed out or acceptance could not be confirmed; no automatic retry was sent and OpenGen charged `$0` (check your provider account before submitting a new request) |
| `provider_outcome_unknown`      | `unknown`       | `false`     | `operator`     | Execution outcome is still being confirmed before finalizing the credit hold                                                                                                       |
| `provider_failed`               | `technical`     | `false`     | `operator`     | Model execution failed or route was unavailable (inspect `reason`, `billingStatus`, and optional `alternativeRoute`)                                                               |
| `job_interrupted`               | `technical`     | `false`     | `none`         | Generation was interrupted before completion and resolved with no output                                                                                                           |
| `job_cancelled`                 | `technical`     | `false`     | `none`         | Generation was cancelled before completion                                                                                                                                         |
| `status_unavailable`            | `technical`     | `true`      | `same_job`     | Generation status check temporarily unavailable; keep polling the same job                                                                                                         |
| `capacity_full`                 | `technical`     | `true`      | `same_job`     | Dispatch pool at capacity; existing queued job waits for a slot                                                                                                                    |
| `input_preparation_unavailable` | `technical`     | `true`      | `same_job`     | Accepted input package not yet ready for dispatch; keep existing job                                                                                                               |
| `delivery_unavailable`          | `technical`     | `true`      | `same_job`     | Output capture temporarily unavailable; resume reading the same job                                                                                                                |
| `delivery_failed`               | `technical`     | `false`     | `operator`     | Generation finished, but output verification or private delivery failed; contact support with this job ID                                                                          |
| `delivery_expired`              | `technical`     | `false`     | `operator`     | Generated output expired before capture; contact support with this job ID                                                                                                          |
| `credentials_unavailable`       | `technical`     | `false`     | `operator`     | Original provider connection is temporarily unavailable for this job                                                                                                               |
| `start_deadline_exceeded`       | `technical`     | `false`     | `none`         | Local `queueStartDeadlineAt` passed before dispatch                                                                                                                                |
| `draft_expired`                 | `invalid_input` | `false`     | `none`         | Source draft expired before dispatch and can no longer be finalized                                                                                                                |

## Rate limiting & backpressure headers

REST responses under `/v1/*` emit standard IETF draft **`RateLimit`** and **`RateLimit-Policy`** headers so automated clients and agents can self-throttle before hitting `429`:

- `RateLimit-Policy`: declares the active quota policy and window duration in seconds (for example `"public-read";q=300;w=60` on public catalog reads, `"public-estimate";q=120;w=60` on `POST /v1/pricing/estimate`, `"v1-read";q=120;w=60` on authenticated workspace reads, and `"v1-write";q=60;w=60` on authenticated mutations).
- `RateLimit`: reports the active policy's remaining quota and reset countdown in seconds (for example `"public-read";r=299;t=60` or `"v1-write";r=59;t=60`).
- `Retry-After`: included on `429` responses with an integer delay in seconds (for example `Retry-After: 3600` on OAuth `slow_down`, or bounded seconds on API rate limits).

When you receive `429`, wait at least `Retry-After` seconds (adding small jitter) before retrying read/poll calls. Never loop tightly against `GET /v1/generations/{id}` — prefer `GET /v1/generations/{id}/events` (SSE), `GET /v1/generations/{id}/status?waitMs=25000`, or [webhooks](/docs/webhooks).

Over REST, on current gateways, a `402 insufficient_balance` also carries what the next step needs as fields beside `code` and `message`:

- `error.requiredMicros`: the credit the request needs in all, in millionths of a US dollar.
- `error.availableMicros`: the credit the workspace has now.
- `error.billingUrl`: the billing page with a top-up that covers what is missing. Only on a gateway with billing.
- `error.providersUrl`: where to connect a provider key of your own instead.

On a gateway that runs a free offer, such as hosted [opengen.dev](https://opengen.dev), a `402 insufficient_balance` also names the free generations that this workspace may still have. It adds `error.freeOffer`: `modelId`, `operation`, `routeId` and `remainingFreeUnits`, which is `null` when the server could not count them. With your API key, send the first three to `POST /v1/pricing/estimate` along with your `input`, `billing: "managed"` and `maxCostMicros: 0`, and check that the estimate is $0 before you submit.

On current gateways, a managed request with `maxCostMicros: 0` that is not free gets a `402 budget_exceeded` whose message says what the request costs in US dollars and how to pay for it. On a gateway that runs a free offer, it also says what this workspace has left for free. No job is made and nothing is charged.

A managed request can return `402 budget_exceeded` when the required temporary hold exceeds the effective spending limit, even when the listed estimate fits. Check `recommendedMaxCostMicros` on a fresh estimate. After a confirmed budget rejection, no job exists for that attempt. A corrected request needs its own key and an approved limit. Never treat a missing lookup as proof of rejection.

## Safe recovery playbook (timeouts & `submission-unknown`)

Follow these strict rules whenever a network error or timeout interrupts a generation:

1. **Persist before submitting**: Store your generated `Idempotency-Key` and exact canonical JSON body before calling `POST /v1/generations`.
2. **Recover read-only first**: If the client disconnects before receiving the `202`/`200` response, call `GET /v1/generations/lookup?idempotencyKey=<key>` (or MCP `job_get({ idempotencyKey })` / `opengen job recover --idempotency-key <key>`).
3. **Never mint a replacement key blindly**: If `lookup` finds the job, persist its `id` and resume polling. If the job is in `status: "submission-unknown"`, reserved funds remain held until reconciliation confirms whether the provider accepted the task — **do not** submit a second job. If `lookup` finds no job, send the identical request again with the same key: one key never makes two jobs.
4. **Never mutate a replayed payload**: Re-sending the same `Idempotency-Key` with a different prompt, model, routing, `maxCostMicros`, `webhookUrl`, or `webhookEvents` fails with `409 idempotency_conflict`.

```bash tab="cURL"
# Read-only lost-submit recovery using the exact persisted Idempotency-Key
curl --fail-with-body \
  "$OPENGEN_API_URL/v1/generations/lookup?idempotencyKey=$(printf '%s' "$OPENGEN_IDEMPOTENCY_KEY" | jq -sRr @uri)" \
  -H "Authorization: Bearer $OPENGEN_API_KEY"
```

```ts tab="TypeScript"
const baseUrl = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const headers = { Authorization: `Bearer ${process.env.OPENGEN_API_KEY}` };

async function lookupWithBackoff(idempotencyKey: string, attempts = 3) {
  for (let i = 0; i < attempts; i += 1) {
    const res = await fetch(
      `${baseUrl}/v1/generations/lookup?idempotencyKey=${encodeURIComponent(idempotencyKey)}`,
      { headers },
    );
    if (res.status === 429) {
      const retryAfter = Number(res.headers.get('Retry-After') ?? '2');
      await new Promise((r) => setTimeout(r, Math.max(1, retryAfter) * 1000));
      continue;
    }
    if (res.ok) return await res.json();
    if (res.status === 404) return null; // Not proof rejection occurred if POST is still in flight
    throw new Error(`Lookup failed with HTTP ${res.status}`);
  }
  throw new Error('Rate limited while recovering job; retry lookup later without resubmitting.');
}
```

```python tab="Python"
import os
import time
import httpx

base_url = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
headers = {"Authorization": f"Bearer {os.environ['OPENGEN_API_KEY']}"}


def lookup_with_backoff(idempotency_key: str, attempts: int = 3):
    with httpx.Client(base_url=base_url, headers=headers, timeout=20.0) as client:
        for _ in range(attempts):
            res = client.get("/v1/generations/lookup", params={"idempotencyKey": idempotency_key})
            if res.status_code == 429:
                delay = max(1, int(res.headers.get("Retry-After", "2")))
                time.sleep(delay)
                continue
            if res.status_code == 200:
                return res.json()
            if res.status_code == 404:
                return None  # Do not assume rejection if the original POST may still be in flight
            res.raise_for_status()
    raise RuntimeError("Rate limited during recovery; do not mint a new idempotency key.")
```

```json tab="MCP"
{
  "tool": "job_get",
  "arguments": {
    "idempotencyKey": "quickstart-2026-12-02-compass-01"
  }
}
```

```bash tab="CLI"
opengen job recover --idempotency-key "$OPENGEN_IDEMPOTENCY_KEY"
```
