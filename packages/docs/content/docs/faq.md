---
slug: faq
path: /docs/faq
section: reference
order: 4
title: Frequently Asked Questions | OpenGen
h1: Frequently Asked Questions
description: Direct answers on OpenGen privacy, timeouts, submission-unknown recovery, micro-USD billing, BYOK, regional routing, Ed25519 webhooks, and /mcp/readonly.
summary: Concise technical answers to the most common questions about OpenGen's privacy guarantees, idempotent timeout recovery, micro-USD billing and null settlement states, managed credit versus BYOK, endpoint regions versus data residency, Ed25519 webhook verification, zero-auth read-only MCP discovery, and how OpenGen compares to fal.ai and Replicate.
agentPrompt: |
  Consult {{ORIGIN}}/docs/faq to answer operational, billing, privacy, and architecture questions about OpenGen accurately:
  1. Never tell users that outputs are public, that null prices or settledMicros: null mean free, that cancelling a running job guarantees a refund, or that endpointRegion guarantees data residency or Zero Data Retention.
  2. Always direct lost-submit or timeout recovery to read-only GET {{ORIGIN}}/v1/generations/lookup?idempotencyKey=... or MCP job_get({ idempotencyKey }) rather than minting a new Idempotency-Key.
  3. Direct zero-auth model discovery and cost estimation to {{ORIGIN}}/mcp/readonly or POST {{ORIGIN}}/v1/pricing/estimate, and require explicit spend confirmation before calling POST {{ORIGIN}}/v1/generations.
keywords:
  - faq
  - privacy
  - private images
  - private outputs
  - refund
  - submission-unknown
  - settledMicros
  - byok
  - zdr
  - webhooks
  - mcp
  - public gallery
  - sdk
  - client library
  - train
  - other people
  - 3d
  - world sessions
schemaType: FAQPage
reviewedAt: 2026-12-18
mcpTopic: quickstart
---

## Are my prompts, inputs, and generated outputs private, or is there a public gallery?

Every prompt, uploaded input asset, generation job, output file, receipt, and metadata tag is strictly private to the owning workspace and its authorized credentials. OpenGen has no public generation gallery, no share or publish toggle, and no private-content SEO. Raw provider output URLs remain internal recovery data, customer downloads use short-lived first-party signed `/media/v1....` links with `Cache-Control: private, no-store` and `X-Robots-Tag: noindex, nofollow, noarchive`, and you can permanently purge retained output bytes anytime via `DELETE /v1/generations/{id}/outputs` or MCP `purge_job_outputs`.

## What happens if a generation request times out or enters submission-unknown?

Persist your `Idempotency-Key` and exact JSON request payload before calling `POST /v1/generations`, and never automatically generate a new key after a timeout or disconnect. Call read-only `GET /v1/generations/lookup?idempotencyKey=...` (or MCP `job_get({ idempotencyKey })` / `opengen job recover --idempotency-key ...`) to check whether the job was admitted. If a job enters `status: "submission-unknown"`, upstream provider acceptance could not be confirmed, so reserved funds stay held pending reconciliation and you must not submit a duplicate replacement job.

## Why is settledMicros null on a generation, and does null mean free?

All OpenGen monetary amounts use positive integer micro-USD (`1 USD = 1,000,000 micro-USD`), and `null` never means `$0` or free. On a generation job, `settledMicros: null` means actual billing settlement has not completed yet — for example while the job is queued, running, awaiting private delivery verification, or held in `submission-unknown` pending reconciliation. Similarly, in the public catalog (`GET /v1/pricing`), an omitted or `null` price means no deterministic per-request formula has been qualified for that route.

## What is the difference between managed credits and BYOK (Bring Your Own Key)?

OpenGen is purely pay-as-you-go with **no subscription or seat fees** and **0% markup on direct routes**. In `"billing": "managed"` mode, workspaces use a prepaid USD balance — funded via `/billing` on hosted [opengen.dev](https://opengen.dev) (`$10` USD minimum top-up) or via operator credit grants (`POST /v1/workspaces/{id}/credits`) on self-hosted OSS gateways — and OpenGen reserves a bounded `reservedMicros` ceiling at admission, settles actual cost, and releases any unused hold. On opengen.dev, a new account opened with Google or GitHub also gets 2 free Kling Image 4.0 generations, only on Kling's official route. An account opened with an emailed code gets none, so check that the estimate is `$0` before you generate. In `"billing": "byok"` mode, you store your own encrypted supplier API keys per regional deployment in `/app/providers`; the provider bills your supplier account directly and OpenGen reserves `$0` managed credit. Both modes share the same canonical schemas, workspace isolation, private media delivery, and governance routing policies without mixing managed and BYOK funds.

## Does choosing an endpoint region guarantee data residency or Zero Data Retention (ZDR)?

No. OpenGen separates `endpointRegion` (where the provider's API HTTP endpoint terminates), `inferenceScope` (`regional`, `mainland-china`, `international`, `global`, or `undisclosed`), `processingRegions`, and `storageRegions`. Every route attaches a `privacyDisclosure` object where unestablished processing residency, storage residency, payload history, deployment logs, retention caps, and Zero Data Retention (`zeroDataRetention`) remain `null` with `evidence: null`. Optional provider headers such as fal's `X-Fal-Store-IO: 0` are documented as opt-out controls and never establish ZDR or regional residency.

## How do I verify OpenGen webhook signatures?

Pass a public HTTPS `webhookUrl` (port 443) and optional `webhookEvents` on `POST /v1/generations` or MCP `generate`, then fetch OpenGen's public Ed25519 verification keys from `GET /.well-known/webhook-jwks.json`. On each inbound webhook `POST`, read the exact raw UTF-8 body before JSON parsing, check the five `X-OpenGen-Webhook-*` headers (`Request-Id`, `Workspace-Id`, `Timestamp`, `Key-Id`, `Signature`), enforce a replay window such as `±300` seconds, and verify the 128-character lowercase hex Ed25519 signature over `${requestId}\n${workspaceId}\n${timestamp}\n${sha256Hex(rawBody)}`. See [Webhooks & Ed25519 Verification](/docs/webhooks) for copy-paste Node.js and Python verifiers.

## Can AI agents and IDEs inspect OpenGen models over MCP without signing in?

Yes. OpenGen serves a read-only Streamable HTTP MCP endpoint at `/mcp/readonly` where `initialize`, `tools/list`, `resources/*`, `prompts/*`, public `opengen://` resources, and four discovery tools (`find_models`, `get_model`, `estimate_cost`, and `search_docs`) work with zero authentication, wildcard CORS (`Access-Control-Allow-Origin: *`), and standard `curl`/`fetch` `Accept` headers without `406` errors. Unauthenticated `tools/list` on `/mcp/readonly` exposes only those four public discovery tools; supplying `read` auth unlocks the nine workspace-private read tools (`balance`, `analytics`, `job_get`, `job_preview`, `jobs_list`, `assets_list`, `media_task_get`, `world_session_get`, `world_session_list` — 13 read-only tools total), while unauthenticated calls to workspace-private read tools return HTTP `401` with RFC 9728 `WWW-Authenticate` metadata pointing to `/.well-known/oauth-protected-resource/mcp/readonly` (and under-scoped tokens receive HTTP `403` `insufficient_scope`). Write, billable, media utility, and world-session tools (25 core tools total; a gateway can add its own tools) require `/mcp` with `generate` scope.

## How do I migrate an existing integration?

- **From fal.ai** · Match the endpoint to the [exact model](/docs/models-and-catalog) and operation. Check file roles and keep the new job ID separate from the original queue ID.
- **From Replicate** · Confirm the model version and map polling and webhooks to the [generation lifecycle](/docs/generations). Refresh temporary delivery links by job ID.
- **From OpenRouter** · Build the request with `modelId`, `operation` and `input`. Check [routing constraints](/docs/regional-routing) and confirm the spending limit before switching traffic.

Compare a public [estimate](/docs/quickstart) through MCP and the API before moving a paid workflow. Do not send an existing provider key as your OpenGen credential.

## How does OpenGen differ from fal.ai and Replicate?

fal.ai and Replicate are individual model-hosting inference providers, whereas OpenGen is an Apache-2.0 open-source, purely pay-as-you-go (no subscription) regional multi-provider gateway and canonical schema router for Seedance, Nano Banana, GPT Image, MiniMax, Kling, Wan, Muse Video, Seedream, FLUX, ElevenLabs, and more — spanning official and partner providers including fal, Replicate, Atlas Cloud, OpenAI, Google, Alibaba Cloud, BytePlus, Kling AI, Meta, MiniMax, Black Forest Labs, xAI, Runway, Pika, and ElevenLabs. OpenGen helps you compare available published prices to find the cheapest provider for supported exact model variants with 0% markup on direct routes (keeping unknown or usage-dependent rates explicit), keeps variant IDs intact without merging derivatives, exposes side-by-side dated pricing and honest privacy disclosures across official and third-party routes, enforces workspace-private signed delivery with no public gallery, and lets you switch between managed credits and BYOK without rewriting your application schema.

## Does cancelling a running generation guarantee a refund?

No. Calling `POST /v1/generations/{id}/cancel` (or MCP `job_cancel`) on a locally `queued` job cancels it immediately (`200 OK`, `cancellationState: "confirmed"`) and releases the full reservation. Calling cancel on an already `running` upstream task returns `202 Accepted` (`cancellationState: "requested"`) and forwards a cancellation request when supported by the provider, keeping reserved credits held until terminal billing confirms whether the provider cancelled without charge.

## What are the file size limits for uploading private input assets?

Through the unified `POST /v1/assets` endpoint, single-step `multipart/form-data` uploads (`file` part) support up to `4 MiB`, REST JSON `base64` uploads support up to `3 MiB` decoded, and presigned single-PUT uploads (`POST /v1/assets` followed by direct storage `PUT` and `POST /v1/assets/complete`) as well as bounded public HTTPS URL imports (`source: "url"`) support up to `100 MiB`. Over MCP, `upload_asset` caps inline `base64` strictly at `64 KiB` to protect LLM context windows and provides `source: "url"`, `source: "job_output"`, `upload_attachment`, and `presign_prepare` / `presign_complete` for larger files.

## Does OpenGen publish official TypeScript or Python SDKs?

Standalone third-party SDK distribution and language-specific framework adapters are deferred. Instead, OpenGen maintains an authoritative OpenAPI `3.1.0` contract (`GET /openapi.json`), raw HTTP examples using standard `curl`, `fetch`, and Python `httpx`, Streamable HTTP MCP servers (`/mcp` and `/mcp/readonly`), and a published zero-dependency portable CLI ([`@opengen-dev/cli`](https://www.npmjs.com/package/@opengen-dev/cli) on npm).

## How do 3D models and real-time interactive World Sessions differ on OpenGen?

3D asset models (`modality: "3d"`, operations `text-to-3d`, `image-to-3d`, `3d-retexture`, and `3d-rig`) run on OpenGen's durable async `/v1/generations` job pipeline and archive verified glTF 2.0 binary (`.glb`, `model/gltf-binary`) outputs billed per `'model'`. Real-time interactive streaming World Models (`modality: "world"`, `operation: "world-session"`, such as Google Genie 4 and fal Worlds WMA models) run on the stateful `/v1/world-sessions` control plane billed per `'session-second'`. World sessions use a 2-phase deferred start (`POST /v1/world-sessions` holds the `maxDurationSeconds` budget ceiling with `$0` upstream spend until `/signal` or `playgroundUrl` activates), never expose provider API keys to browsers, enforce automatic server-side heartbeat and deadline reapers, and refund every unused micro-USD when stopped early.

## Are all 347 routes in the catalog live-verified on opengen.dev?

No. OpenGen explicitly distinguishes `live-verified` routes (`75` routes across all `15` serving providers carrying scoped `liveVerification` operation, resolution, duration, and date metadata) from `documented` routes (`272` catalog routes documented from primary provider sources across `11` providers, including untested multi-provider 3D sibling routes and `google/genie-4`). Always inspect `route.status`, `route.liveVerification`, and `POST /v1/pricing/estimate` (`selectedRouteId`, `candidates[].executable`, and `workspaceEligibility`) before submitting paid traffic on a route.
