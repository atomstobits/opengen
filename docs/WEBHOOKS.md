# Webhooks and alerts

OpenGen delivers generation lifecycle webhooks via **per-request ad-hoc targets** signed with **Ed25519** keys published at `GET /.well-known/webhook-jwks.json`. Legacy workspace webhook subscription CRUD (`/v1/webhooks*`, `/v1/webhook-deliveries`) has been retired: existing database rows are preserved for audit, and neither new fan-out nor legacy subscription dispatches occur.

## Registering a per-request webhook

Pass `webhookUrl` (and optional `webhookEvents`) directly on `POST /v1/generations` (or the MCP `generate` tool):

```json
{
  "modelId": "openai/gpt-image-2.5-flare",
  "operation": "text-to-image",
  "input": { "prompt": "A brass compass on linen", "resolution": "1K", "quality": "low" },
  "webhookUrl": "https://hooks.example.com/opengen",
  "webhookEvents": ["generation.completed", "generation.failed", "generation.delivery_ready"]
}
```

- Supported `webhookEvents` values: `generation.started`, `generation.completed`, `generation.failed`, `generation.cancelled`, `generation.delivery_ready`.
- When `webhookEvents` is omitted alongside `webhookUrl`, OpenGen defaults to `["generation.completed", "generation.failed", "generation.cancelled"]`.
- `webhookUrl` and `webhookEvents` are part of the canonical request hash for `Idempotency-Key` validation: replaying the same key with a different `webhookUrl` or `webhookEvents` returns `409 idempotency_conflict`.
- Destinations must resolve exclusively to public HTTPS addresses on port 443. Every submission and every delivery attempt resolves DNS again, validates all answers, and pins its connection to a validated public IP. No redirects are followed. Local/private, link-local, mapped, transition, and reserved addresses are rejected, as are credential-bearing URL userinfo and fragments.

## Verifying Ed25519 signatures (JWKS)

Public verification keys are served unauthenticated from `GET /.well-known/webhook-jwks.json` (`Cache-Control: public, max-age=3600`, `Access-Control-Allow-Origin: *`) as an RFC 7517 JWK Set containing `OKP` / `Ed25519` (`alg: "EdDSA"`, `use: "sig"`) public keys (`kid` and `x`; private key material is never exposed).

Every outbound webhook request carries five headers:

- `X-OpenGen-Webhook-Request-Id`: unique delivery UUID (deduplication key, matches envelope `id`)
- `X-OpenGen-Webhook-Workspace-Id`: owning workspace ID (matches envelope `workspaceId`)
- `X-OpenGen-Webhook-Timestamp`: Unix timestamp in whole seconds
- `X-OpenGen-Webhook-Key-Id`: active signing key `kid` from `/.well-known/webhook-jwks.json`
- `X-OpenGen-Webhook-Signature`: 128-character lowercase hex Ed25519 signature

Compute the canonical signing message from the **exact raw UTF-8 request body** (before parsing JSON):

```text
{X-OpenGen-Webhook-Request-Id}\n{X-OpenGen-Webhook-Workspace-Id}\n{X-OpenGen-Webhook-Timestamp}\n{sha256Hex(rawBody)}
```

Verification steps:

1. Reject requests missing any required header, with a non-numeric timestamp, or outside your replay tolerance (for example, ±300 seconds).
2. Look up the public `Ed25519` JWK matching `X-OpenGen-Webhook-Key-Id` in `GET /.well-known/webhook-jwks.json` (refresh your cache on an unknown `kid` to pick up key rotations).
3. Verify the raw 64-byte signature decoded from `X-OpenGen-Webhook-Signature` over the UTF-8 canonical signing message using Ed25519 (`crypto.verify(null, payload, publicKey, sigBytes)`).
4. Confirm `X-OpenGen-Webhook-Request-Id === body.id` and `X-OpenGen-Webhook-Workspace-Id === body.workspaceId`, and persist deduplication by `id` transactionally with your business side effect.

## Payload envelope and delivery semantics

The raw JSON envelope contains:

```json
{
  "id": "delivery-uuid",
  "jobId": "job-uuid",
  "workspaceId": "workspace-id",
  "event": "generation.delivery_ready",
  "createdAt": "2026-12-01T12:00:00.000Z",
  "data": { "jobId": "job-uuid", "status": "succeeded", "deliveryStatus": "available" }
}
```

Prompts, credentials, signed output URLs, and private operator/supplier cost accounting (`upstreamCostMicros`, `supplierReconciliationPending`) are never included in webhook payloads. Fetch the authenticated job (`GET /v1/generations/{id}`) separately to obtain fresh short-lived private media URLs.

Deliveries are at-least-once. Retries keep the same `id` and JSON body, generate a fresh `X-OpenGen-Webhook-Timestamp` and `X-OpenGen-Webhook-Signature`, and stop after 8 attempts with backoff delays of 30 seconds, 2 minutes, 10 minutes, 30 minutes, 2 hours, 6 hours, and 24 hours. Redirects and all non-2xx responses fail the attempt; receiver response bodies are discarded and bounded to 8 KiB.

Operators rotate signing keys via `OPENGEN_WEBHOOK_SIGNING_KEYS_JSON` (multi-key array where the first `active: true` private key signs new attempts while older verification-only public keys remain published in `/.well-known/webhook-jwks.json` during the grace window).

## Alerts

Workspace alert endpoints require `webhooks:write`:

- `GET /v1/alerts/settings` / `PUT /v1/alerts/settings`: read or replace alert settings (`enabled`, nullable `lowBalanceMicros`, nullable `spendingLimitMicros`, nullable `keyExpiryHours` 1–720, and `webhookFailures`). Amounts are integer micro-USD. Spending observes settled charges in a rolling 24-hour window; it is an alert, not a spending authorization limit.
- `GET /v1/alerts`: latest 100 condition states and transition metadata.

The worker scans at most once a minute, emitting transactional `alert.triggered` and `alert.resolved` events in `mr_events`. Per-workspace in-app notifications reuse these persisted alert transition events via `GET /v1/notifications` and `POST /v1/notifications/{id}/read`. Live destination delivery, signing key rotation, and worker deployment require deployment verification.
