# Generation HTTP and MCP feature reference

This reference describes the canonical HTTP and MCP source contract, checked by `tests/http-feature-contracts.test.ts`. The executable examples use ordinary HTTP and synthetic prompts; they need no SDK. Fixture execution does not establish hosted availability, configured credentials, successful provider generation, residency or final cost. For local CLI setup and client binding use [local agent binding](LOCAL-AGENTS.md) (and `/docs/clients` on your deployment). Legacy OpenAI-style compatibility endpoints have been removed in favor of `POST /v1/generations` (see [compatibility notice](COMPATIBILITY.md)).

All generations, prompts, inputs, outputs, receipts, tags and comparisons belong to the authenticated workspace and its authorized identities/scopes. There is no public generation gallery, publish/share operation or visibility switch. Catalog/model/route metadata remains public.

## Discover the exact contract before spending

Use the configured API origin (`OPENGEN_API_URL`, for example `https://opengen.dev`). The origin identifies an installation; this document does not claim its managed-generation backend is deployed. Send an OpenGen workspace token in `Authorization: Bearer …`; a provider key is never an OpenGen token. Authentication selects the workspace. A caller cannot select a paying workspace or actor by adding body fields.

| HTTP operation                                   | MCP tool / resource                                                                | Authorization   | Result / limits                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------ | ---------------------------------------------------------------------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/models?q=…`                             | `find_models` (`query`, filters)                                                   | Public catalog  | MCP returns one short row per model with starting prices. REST returns compact model summaries by default without `generationProfiles` (pass `?expand=schemas` for full profiles); filterable by `q`, `modality`, `providerId`, `region`, `familyId`, `operation`, `inputRole`, `collection`; `sort=price` puts the lowest starting price first within each unit. When nothing matches, `suggestion` names what to use instead; no inference |
| `GET /v1/models/{provider}/{model}`              | `get_model` (`id` \| `modelId`, `operation?`, `detail?`)                           | Public catalog  | Single-call model schemas (`detail: "full"` for raw JSON Schema & full matrices; compact default), series, regional routes with privacy disclosures, published pricing, and deployments                                                                                                                                                                                                                                                      |
| `GET /v1/collections`, `/v1/collections/{slug}`  | `find_models` (`collection`)                                                       | Public catalog  | Curated model collections and constituent models                                                                                                                                                                                                                                                                                                                                                                                             |
| `GET /v1/models/schema?modelId=…&operation=…`    | `get_model` (`id`, `operation`, `detail: "full"`)                                  | Public catalog  | Effective model-operation argument schema, defaults, capabilities, sources and notices; unknown pair: 404                                                                                                                                                                                                                                                                                                                                    |
| `GET /v1/routes?modelId=…`                       | `get_model` (`id`)                                                                 | Public catalog  | Exact regional route records; documented support is separate from configured or live-verified support                                                                                                                                                                                                                                                                                                                                        |
| `GET /v1/pricing?modelId=…&operation=…`          | `opengen://pricing` resource / `get_model`                                         | Public catalog  | Published per-unit rates, provider tariffs and sources consistent with `/v1/routes`                                                                                                                                                                                                                                                                                                                                                          |
| `POST /v1/pricing/estimate`                      | `estimate_cost`                                                                    | Public / `read` | Stateless dry-run cost and route-eligibility estimator for jobs and world sessions; no quoteId, no holds, no upstream calls                                                                                                                                                                                                                                                                                                                  |
| `POST /v1/pricing/estimate/batch`                | `estimate_cost` (`requests: [...]`)                                                | Public / `read` | Stateless batch dry-run estimator for 1–20 canonical requests with aggregate totals                                                                                                                                                                                                                                                                                                                                                          |
| `POST /v1/assets`                                | `upload_asset` / `upload_attachment`                                               | `generate`      | Unified upload: `multipart/form-data` (`<= 4 MiB`), JSON `source="base64"` (`<= 3 MiB`), `source="url"` import, `source="job_output"` reuse, or presigned PUT (`<= 100 MiB`); see [owned inputs](OWNED-ASSETS.md)                                                                                                                                                                                                                            |
| `POST /v1/assets/complete`                       | `upload_asset` (`source: "presign_complete"`)                                      | `generate`      | Verify owned presigned upload; preparing a URL is not completing an upload                                                                                                                                                                                                                                                                                                                                                                   |
| `GET /v1/assets`                                 | `assets_list`                                                                      | `read`          | List workspace assets with cursor pagination, or inspect one asset when `?key=` is passed                                                                                                                                                                                                                                                                                                                                                    |
| `DELETE /v1/assets` (`?key=…` or JSON `{key}`)   | `delete_asset`                                                                     | `generate`      | Delete an owned input via `?key=` query param or JSON `{ "key": "…" }` (rejects missing or conflicting keys); `no-store`                                                                                                                                                                                                                                                                                                                     |
| `POST /v1/generations`                           | `generate` (canonical request + `idempotencyKey`, optional `waitMs`, `webhookUrl`) | `generate`      | Billable admission; HTTP 202 (or 200 with `Prefer: wait`) returns a durable gateway job; HTTP requires `Idempotency-Key`                                                                                                                                                                                                                                                                                                                     |
| `GET /v1/generations`                            | `jobs_list`                                                                        | `read`          | Cursor-paginated workspace job history (`limit`, `cursor`, `status`, `modelId`, `operation`, `project`)                                                                                                                                                                                                                                                                                                                                      |
| `GET /v1/generations/lookup?idempotencyKey=…`    | `job_get` (`idempotencyKey`)                                                       | `read`          | Read-only lost-submit recovery; 404 is not proof of rejection                                                                                                                                                                                                                                                                                                                                                                                |
| `GET /v1/generations/{id}/status`                | `job_get` (`id`, `afterRevision?`, `waitMs?`)                                      | `read`          | Compact private `{job,changed,timedOut}`; integer wait 0–40000 ms, default immediate                                                                                                                                                                                                                                                                                                                                                         |
| `GET /v1/generations/{id}/events`                | HTTP SSE stream                                                                    | `read`          | Server-Sent Events stream of compact status snapshots for one owned job                                                                                                                                                                                                                                                                                                                                                                      |
| `GET /v1/generations/{id}`                       | `job_get` (`id`) / `job_preview` (`id`)                                            | `read`          | Existing private job (headless via `job_get`, or inline MCP App card via `job_preview`); missing/foreign ID: 404; no generation                                                                                                                                                                                                                                                                                                              |
| `POST /v1/generations/{id}/cancel`               | `job_cancel` (`id`)                                                                | `generate`      | Cancellation request/result; no promise of upstream cancellation or refund                                                                                                                                                                                                                                                                                                                                                                   |
| `DELETE /v1/generations/{id}/outputs`            | `purge_job_outputs` (`id`)                                                         | `generate`      | Purge retained output bytes for a terminal job; metadata and ledger history remain                                                                                                                                                                                                                                                                                                                                                           |
| `POST /v1/world-sessions`                        | `world_session_create` (canonical `world-session` request + `idempotencyKey`)      | `generate`      | Create a bounded 2-phase interactive world session (`status: "creating"`, `$0` upstream spend until `/signal`, returns `playgroundUrl`); requires `Idempotency-Key`                                                                                                                                                                                                                                                                          |
| `GET /v1/world-sessions`                         | `world_session_list`                                                               | `read`          | Cursor-paginated private workspace world sessions (`status`, `modelId`, `providerId`, `project`, `limit`, `cursor`)                                                                                                                                                                                                                                                                                                                          |
| `GET /v1/world-sessions/lookup?idempotencyKey=…` | `world_session_get` (`idempotencyKey`)                                             | `read`          | Read-only lost-create recovery for a world session by `idempotencyKey`                                                                                                                                                                                                                                                                                                                                                                       |
| `GET /v1/world-sessions/{id}`                    | `world_session_get` (`id`)                                                         | `read`          | Customer-safe world session state, `deadlineAt`, hold/settlement totals, and `playgroundUrl`; never exposes provider keys or upstream cost internals                                                                                                                                                                                                                                                                                         |
| `POST /v1/world-sessions/{id}/signal`            | HTTP WebRTC/WS signaling                                                           | `generate`      | Credential-safe WebRTC/WS signaling broker (`action: "ice" \| "offer" \| "activate" \| "refresh-token"`); activates upstream session (`creating -> active`)                                                                                                                                                                                                                                                                                  |
| `POST /v1/world-sessions/{id}/heartbeat`         | HTTP session keepalive                                                             | `generate`      | Refresh `lastHeartbeatAt` and sync `serverNow`, `deadlineAt`, and `remainingSeconds` while active                                                                                                                                                                                                                                                                                                                                            |
| `POST /v1/world-sessions/{id}/end`               | `world_session_end` (`id`)                                                         | `generate`      | Explicitly end a `creating` or `active` world session to halt upstream billing and release unused hold                                                                                                                                                                                                                                                                                                                                       |
| `GET /.well-known/webhook-jwks.json`             | Public JWKS                                                                        | Public          | Ed25519 public keys for verifying per-request `webhookUrl` deliveries ([webhooks](WEBHOOKS.md))                                                                                                                                                                                                                                                                                                                                              |
| `GET /v1/balance`                                | `balance`                                                                          | `read`          | Workspace balance and reserved funds                                                                                                                                                                                                                                                                                                                                                                                                         |
| `GET /v1/analytics`                              | `analytics`                                                                        | `read`          | Workspace spend (`settledMicros`, `heldMicros`, `byKey`, `byTag`) and per-model/route reliability & latency cohorts (up to 31-day window)                                                                                                                                                                                                                                                                                                    |
| `GET /health`                                    | —                                                                                  | Public          | Gateway liveness and database readiness                                                                                                                                                                                                                                                                                                                                                                                                      |

`/openapi.json` is the public protocol reference (39 endpoints across 8 tags: `models`, `pricing`, `generations`, `world-sessions`, `assets`, `media`, `webhooks`, and `account`; legacy `/v1/companies` routes are removed; interactive reference at `/docs/api`). Unauthenticated `200 OK` `GET`/`HEAD` responses on `/openapi.json` and public catalog routes (`/v1/models*`, `/v1/collections*`, `/v1/routes`, `/v1/pricing`) carry public CDN caching (`Cache-Control: public, max-age=60, s-maxage=300`) and CORS (`Access-Control-Allow-Origin: *` + `204` `OPTIONS` preflight; `/health` and `/mcp*` also support CORS without CDN caching), while authenticated requests, cookies, non-200 responses, and private routes (`GET /v1/analytics`, `/v1/balance`, `/v1/assets*`, `/v1/generations*`, `/v1/world-sessions*`, `/v1/media/*`, `/v1/session*`) remain `no-store`. `/v1/*` REST responses emit standard RFC `RateLimit` and `RateLimit-Policy` headers (forwarded through the web proxy, alongside `Retry-After` on `429`). Public developer docs live single-source in `packages/docs/content/` and render at `/docs/**` (`/docs`, `/docs/quickstart`, `/docs/mcp`, `/docs/world-sessions`, `/docs/media-processing`, `/docs/webhooks`, `/docs/api`, `/docs/clients`, `/docs/clients/<slug>`, and `/docs/guides/<operation>` for all 23 catalog operations with live `@media-router/catalog` Supported Models links), each starting with an actionable `## Agent Prompt`; `/`, `/docs/**`, `/[provider]`, `/[provider]/[series]` (including `/{provider}/{series}.md`), `/about`, and `/contact` serve both `.md` twins and `Accept: text/markdown` (`200`, `Vary: Accept`; unknown web paths return `404` Markdown), alongside `/llms.txt`, `/docs/llms.txt`, and `/llms-full.txt`. `/mcp` exposes 26 typed tools (`find_models`, `get_model`, `estimate_cost`, `search_docs`, `balance`, `analytics`, `job_get`, `job_preview`, `jobs_list`, `assets_list`, `media_task_get`, `world_session_get`, `world_session_list`, `generate`, `job_cancel`, `purge_job_outputs`, `upload_asset`, `upload_attachment`, `delete_asset`, `inspect_video`, `prepare_video_clip`, `render_composition`, `diff_video`, `check_blender_script`, `world_session_create`, `world_session_end`) and `/mcp/readonly` exposes the 4 public zero-auth discovery tools (`find_models`, `get_model`, `estimate_cost`, `search_docs` backed directly by `@media-router/docs`, plus public resources) when unauthenticated and all 13 read-only tools when authenticated with `read` scope (unauthenticated calls to the 9 workspace-private read tools return HTTP `401` with RFC 9728 `WWW-Authenticate` metadata at `/.well-known/oauth-protected-resource/mcp/readonly`, and valid under-scoped tokens receive HTTP `403` `insufficient_scope`). MCP never exposes a generic `call` escape hatch or accepts an arbitrary method/origin/header/URL as an operation target. Complete setup/OAuth/client steps remain in `/docs/clients` and the onboarding documentation. A generate-only token may submit but needs a separately authorized `read` scope to resume private jobs, inspect world sessions, or inspect owned assets.

## Canonical request fields

The envelope is strict. Generation arguments live in `input`; broker controls live beside it. Unknown fields and unsupported combinations fail before inference. A generic schema ceiling is not a model or route promise: query the exact model-operation schema and inspect regional routes before submitting.

| Envelope field           | Required / default                              | Meaning / limit                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------ | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `modelId`                | Required                                        | Exact variant ID; 1–160 characters. `minimax/h3-max` is shared by the confirmed MiniMax/fal Max offerings; Max Turbo and H3 Flex remain different variants.                                                                                                                                                                                                                                                                                                                   |
| `operation`              | Required                                        | `text-to-image`, `image-edit`, `image-upscale`, `background-remove`, `text-to-video`, `image-to-video`, `reference-to-video`, `video-edit`, `video-extend`, `text-to-audio`, `text-to-speech`, `voice-cloning`, `voice-design`, `image-to-audio`, `video-dubbing`, `video-translation`, `audio-separation`, `text-to-dialogue`, `text-to-3d`, `image-to-3d`, `3d-retexture`, `3d-rig`, or `world-session` (via `/v1/world-sessions`), only if registered for this exact model |
| `input`                  | Required object                                 | Common plus model-specific arguments accepted by that pair; no arbitrary provider-options bag                                                                                                                                                                                                                                                                                                                                                                                 |
| `billing`                | Optional; managed behavior when omitted         | `managed` debits OpenGen credit; `byok` uses a workspace provider connection and external provider billing                                                                                                                                                                                                                                                                                                                                                                    |
| `routeId`                | Optional; 1–200 characters                      | Pin one exact regional route. It must serve the exact variant and every requested argument.                                                                                                                                                                                                                                                                                                                                                                                   |
| `routing`                | Optional                                        | Narrow providers, deployments, endpoint regions, processing regions, fidelity, cost/speed/reliability preference and explicit fallback. Key/workspace policy still applies; endpoint location does not establish inference residency.                                                                                                                                                                                                                                         |
| `maxCostMicros`          | Optional integer ≥0, ≤`Number.MAX_SAFE_INTEGER` | Micro-USD customer spending control; 1 USD = 1,000,000 micro-USD. It is not a final price, provider invoice or external BYOK billing guarantee.                                                                                                                                                                                                                                                                                                                               |
| `metadata`               | Optional strict object                          | Private `project` (1–80 characters) and up to 16 `tags`. Tag keys match `[A-Za-z][A-Za-z0-9_.-]{0,63}`, values are 1–160 characters. Immutable under the same idempotency key; never actor authority.                                                                                                                                                                                                                                                                         |
| `queueStartDeadlineAt`   | Optional ISO datetime                           | Local queue-start deadline before provider submission; never cancels already accepted upstream work or limits a client wait.                                                                                                                                                                                                                                                                                                                                                  |
| `previousJobId`          | Optional UUID                                   | Owned continuation; executor verifies model, original deployment and ownership. It is not a raw provider task ID.                                                                                                                                                                                                                                                                                                                                                             |
| `Idempotency-Key` header | Required for HTTP submit; 1–200 characters      | Persist with the exact request before submission. Same workspace/key/request recovers the original job; a changed request conflicts. In MCP it is the `generate` tool's `idempotencyKey` argument, outside `input`.                                                                                                                                                                                                                                                           |

Actor identities and internal connection IDs are server-owned. Authentication supplies attribution; callers may supply only the validated private metadata above. Metadata is outside `input` and is not forwarded upstream as an arbitrary option.

## Operation arguments, defaults and limits

The schema response contains `commonArguments`, `modelSpecificArguments`, `promptRequired`, `defaults`, `capabilities`, `notices`, `sources` and `inputSchema`. `inputSchema` describes the argument object, not the outer request. Defaults are applied by the canonical parser and shared across providers of the same exact variant. Runtime validation additionally checks combinations and exact regional constraints.

| Operation                    | Required media / prompt                                      | Canonical defaults when supported                                                                       | Notes                                                                                                                                                                                                                               |
| ---------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `text-to-image`              | Nonempty `prompt`; no source media                           | Model resolution; `aspectRatio: "1:1"`; GPT Image quality `medium`                                      | `count`, quality, size, format, compression, seed and negative prompt are accepted only when present in that exact schema.                                                                                                          |
| `image-edit`                 | Nonempty `prompt` and nonempty ordered `references`          | Model resolution; GPT Image quality `medium`; **no inherited ratio default**                            | Preserve reference roles/order. Masks/transparency/model controls have model-specific semantics; no universal mask conversion.                                                                                                      |
| `image-upscale`              | Source image via `references`; optional `prompt`             | Exact model scale/fidelity defaults from `GET /v1/models/schema`                                        | Inspect exact scale factor, output format, and size ceilings per model before submitting.                                                                                                                                           |
| `background-remove`          | Source image via `references`                                | Exact model output format defaults from `GET /v1/models/schema`                                         | Removes background to produce a subject cutout; inspect transparency/format options on the exact model schema.                                                                                                                      |
| `text-to-video`              | Nonempty `prompt`; no source media                           | Model resolution; `duration: 5` seconds; `aspectRatio: "16:9"`                                          | Duration/audio support and permitted resolution/ratio remain model/route constraints.                                                                                                                                               |
| `image-to-video`             | Required qualified frame/keyframe combination                | Model resolution; 5 seconds; `source` ratio where qualified                                             | A prompt is not universally required. Gemini Omni uses its qualified `16:9` default. A last frame may require a first frame.                                                                                                        |
| `reference-to-video`         | Nonempty supported references or elements                    | Model resolution; 5 seconds; `16:9`                                                                     | Frame/reference mixing and combined reference limits differ by exact variant.                                                                                                                                                       |
| `video-edit`, `video-extend` | `sourceVideo` or owned outer `previousJobId`                 | Model resolution and 5 seconds, unless the edit keeps those of the source; source ratio where qualified | Continuation is deployment-bound. Prompt/source/ratio rules remain operation-specific.                                                                                                                                              |
| `text-to-speech`             | Nonempty `prompt`; optional `references` on supported models | `outputFormat: "mp3"`; inspect `GET /v1/models/schema` for model options                                | Synthesizes speech audio from text; `outputFormat` plus model-specific `voice`, `speed`, `systemPrompt`, and zero-shot `references.audio` voice cloning (or single `references.image` on Seed Audio 1.5) depend on the exact model. |

| Argument / category                                                                         | Units / generic broker bounds                                                           | Exact-contract behavior                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prompt`, `negativePrompt` / common                                                         | Strings; generic ceilings 100,000 / 20,000 characters                                   | Prompt may have a smaller model maximum. Whitespace is not a required prompt. Negative prompt is not universal.                                                                                                                                                     |
| `firstFrame`, `lastFrame`, `sourceVideo`, `mask` / common media                             | One `{assetKey}` **or** one `{url}` each                                                | Asset key is private and workspace-owned. External URL must be HTTPS without embedded credentials and is subject to safe bounded retrieval. Preserve semantic role.                                                                                                 |
| `references` / common media                                                                 | Ordered `{type,asset}` list; generic maximum 50                                         | Supported types and per-type/combined counts come from `capabilities.references`; a missing documented ceiling is unknown, not unlimited. The counts are the most that any supplier takes. A supplier that takes fewer refuses the request and names its own limit. |
| `duration` / common video                                                                   | Seconds; positive number or qualified `"auto"`; generic maximum 300                     | Model minimum/maximum, integer/grid rules and route restrictions narrow this. `auto` is not a priced fixed duration.                                                                                                                                                |
| `resolution`, `aspectRatio` / common                                                        | Model tier names such as `1K` or `720p`; qualified ratio string                         | `source` needs source media/continuation. No cropping, duration change or reference dropping is implied.                                                                                                                                                            |
| `size` / common image                                                                       | `{width,height}` in pixels; generic edge maximum 16,384                                 | Exact size suppresses ratio/resolution defaults; cannot combine with explicit resolution or ratio. Model area/edge/grid limits still apply.                                                                                                                         |
| `count` / common                                                                            | Integer 1–15 generic ceiling                                                            | Model/route may allow fewer outputs; check the exact model-operation schema.                                                                                                                                                                                        |
| `quality`, `outputFormat`, `outputCompression`, `background` / common or model-specific     | Model quality vocabulary; png/jpeg/webp/mp4; compression 0–100; auto/opaque/transparent | Only accepted for qualified model/operation combinations. Transparency/output-codec constraints are checked.                                                                                                                                                        |
| `seed`, `audio` / common                                                                    | Integer −1 through max safe integer; boolean                                            | Unsupported seeds/audio modes are rejected. Same seed across models does not establish equal randomness.                                                                                                                                                            |
| `thinkingLevel`, `grounding`, `shots`, `elements`, `keyframes`, other model-specific fields | Inspect exact schema                                                                    | Keep the schema's names, counts/defaults/units; no inferred sibling-model support. Kling 4.0 places `keyframes` in order between `firstFrame` and `lastFrame`. `promptExpansion` offers `balanced` and `quality` only for models where a supplier has these levels. |

For primary source and region evidence, inspect each `/v1/models/schema` profile's `sources` and each `/v1/routes` deployment, capability, pricing and verification record. Do not treat an old audit snapshot as current account entitlement or runtime qualification.

## Private owned input → inspect → submit → resume

Use a real uploaded file and replace the synthetic input key. Upload transport does not spend inference credit. The example does not create an asset from a raw output object key. Unified `POST /v1/assets` (`multipart/form-data` up to 4 MiB, JSON `source: "base64"` up to 3 MiB, `source: "url"` import, `source: "job_output"` reuse, or presigned single-PUT up to 100 MiB) and `GET /v1/assets` (listing and single-key inspection) are documented in [owned inputs](OWNED-ASSETS.md); inspect `/openapi.json` on your installation before use. URL import and output reuse require an HTTP `Idempotency-Key` or MCP `idempotencyKey`, although they do not spend inference credit.

```sh
# OPENGEN_API_URL is the configured installation; the public product origin is https://opengen.dev.
# OPENGEN_TOKEN is an OpenGen workspace token with read + generate.
curl --fail-with-body "$OPENGEN_API_URL/v1/assets" \
  -H "Authorization: Bearer $OPENGEN_TOKEN" -H 'Content-Type: application/json' \
  --data '{"mediaType":"image/png","size":1024}'
```

Use the **actual** byte length, media type and response's `key`, `uploadUrl`, required `headers` and expiry. PUT the exact file to `uploadUrl`, using only its required storage headers. Do not send the OpenGen bearer token, cookies or provider keys to storage. Then complete the owned upload:

```sh
curl --fail-with-body "$OPENGEN_API_URL/v1/assets/complete" \
  -H "Authorization: Bearer $OPENGEN_TOKEN" -H 'Content-Type: application/json' \
  --data '{"key":"inputs/WORKSPACE/UPLOAD_UUID.png"}'
```

Write a request file so prompt punctuation is not interpreted by a shell. This is the canonical image-to-video example, validated against the actual parser and handlers:

```json
{
  "modelId": "kling/kling-4.0",
  "operation": "image-to-video",
  "input": {
    "prompt": "A slow push-in toward the paper lighthouse.",
    "firstFrame": { "assetKey": "inputs/fixture/00000000-0000-4000-8000-000000000001.png" },
    "duration": 5,
    "resolution": "720p",
    "aspectRatio": "source"
  },
  "billing": "managed",
  "maxCostMicros": 1000000
}
```

Save the replaced body as `request.json`. Inspect its schema and regional route evidence first:

```sh
curl --fail-with-body "$OPENGEN_API_URL/v1/models/schema?modelId=kling%2Fkling-4.0&operation=image-to-video"
curl --fail-with-body "$OPENGEN_API_URL/v1/pricing?modelId=kling%2Fkling-4.0&operation=image-to-video"
curl --fail-with-body "$OPENGEN_API_URL/v1/routes?modelId=kling%2Fkling-4.0"
```

Inspect the published route rates, capabilities and verification notices before submitting. The example uses exact Kling 4.0 because the baseline Seedance 2.5 routes have no qualified managed tariff. BYOK may allow unknown externally billed charges without a cap; it must not be described as a bounded managed call.

After authorization to spend, persist a new stable `OPENGEN_IDEMPOTENCY_KEY` with this body, then submit **once**:

```sh
curl --fail-with-body "$OPENGEN_API_URL/v1/generations" \
  -H "Authorization: Bearer $OPENGEN_TOKEN" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $OPENGEN_IDEMPOTENCY_KEY" --data-binary @request.json
```

HTTP 202 admits the existing job; it does not mean inference or delivery completed. A minimal synthetic queued response is:

```json
{
  "id": "00000000-0000-4000-8000-000000000002",
  "workspaceId": "fixture",
  "status": "queued",
  "input": {
    "modelId": "kling/kling-4.0",
    "operation": "image-to-video",
    "input": {
      "prompt": "A slow push-in toward the paper lighthouse.",
      "firstFrame": { "assetKey": "inputs/fixture/00000000-0000-4000-8000-000000000001.png" },
      "duration": 5,
      "resolution": "720p",
      "aspectRatio": "source"
    },
    "billing": "managed",
    "maxCostMicros": 1000000
  },
  "routeId": "fixture/route",
  "deploymentId": "fixture/region",
  "upstreamId": null,
  "outputs": [],
  "error": null,
  "createdAt": "2026-11-04T00:00:00.000Z",
  "updatedAt": "2026-11-04T00:00:00.000Z",
  "reservedMicros": 100,
  "settledMicros": null,
  "attemptCount": 1
}
```

This is a synthetic accepted response, not a live generation receipt. Persist `id` as soon as it arrives. Wait by polling `GET /v1/generations/{id}` with `read` authorization and bounded backoff, or use compact status below. Closing the connection or reaching a client wait timeout only ends waiting. `upstreamId: null` carries no provider task identity; internal upstream IDs and recovery receipts are not customer retrieval inputs.

```sh
curl --fail-with-body "$OPENGEN_API_URL/v1/generations/$OPENGEN_JOB_ID" \
  -H "Authorization: Bearer $OPENGEN_TOKEN"
```

If the POST response is lost before you save an ID, use the original key in a read-only lookup. URL-encode it with `--data-urlencode`; keep query logs private. A `404 submission_not_found` means no job is visible yet, not that acceptance or a charge is impossible. Send the identical request again with the original key: one key never makes two jobs. Never mint a replacement key.

```sh
curl --fail-with-body --get "$OPENGEN_API_URL/v1/generations/lookup" \
  -H "Authorization: Bearer $OPENGEN_TOKEN" \
  --data-urlencode "idempotencyKey=$OPENGEN_IDEMPOTENCY_KEY"
```

For a compact read, call `GET /v1/generations/{id}/status`. It returns `{job,changed,timedOut}` without prompts, media URLs or private receipts. Omit `afterRevision` for an immediate snapshot. To wait, pass the last `job.revision` (64 lowercase hexadecimal characters) and `waitMs` (integer 0–40000 milliseconds). Revisions are equality tokens, not ordered sequence numbers. A timed-out wait is read-only; the job and held funds remain unchanged. Use full `GET /v1/generations/{id}` (or MCP `job_get`) when you need fresh owned output capabilities.

Read only owned outputs authorized by this job. Signed capabilities expire; GET the same job to request a fresh capability when retained bytes remain available. Retention expiry/deletion is different from signed-URL expiry. Issued capabilities are bearer links: do not put them in public pages, logs, analytics, prompts or social previews. Private OpenGen access does not establish provider zero retention or guarantee instant revocation of an issued URL.

## Copyable fetch and executable fixture-backed examples

`examples/http-feature-contracts.mjs` generates text-image, image-video and edit requests from the same examples used by the tests. Its default command prints a request plan and makes **no HTTP calls**:

```sh
node examples/http-feature-contracts.mjs image-to-video
```

Set `OPENGEN_API_URL`, `OPENGEN_TOKEN`, and a ready owned `OPENGEN_ASSET_KEY` for source-media examples. `--inspect` only discovers and inspects the schema and routes. `--submit` additionally requires a persisted `OPENGEN_IDEMPOTENCY_KEY`; `OPENGEN_CAP_MICROS` defaults to 1000000 micro-USD in the synthetic example. This is a real spending command on a configured installation. It makes one submit attempt, immediately prints a safe accepted receipt (`jobId`, original `idempotencyKey` and `resumePath`), then performs one same-job read. Save stdout privately if using the command for recovery. Transport/read failures never initiate another paid job; post-admission errors retain the job ID/key and print a same-job resume command. A lost POST response retains the original key and instructs recovery of the original request, without inventing a job ID.

```sh
node examples/http-feature-contracts.mjs image-to-video --inspect
# Lost POST response: retain OPENGEN_IDEMPOTENCY_KEY and read only
node examples/http-feature-contracts.mjs --lookup
# Explicitly billable, after inspecting the schema/routes and approving this request:
node examples/http-feature-contracts.mjs image-to-video --submit
# Read-only recovery of an already admitted job:
node examples/http-feature-contracts.mjs --resume "$OPENGEN_JOB_ID"
```

The core fetch pattern is ordinary HTTP:

```js
import {
  featureRequest,
  httpClient,
  runFeatureExample,
} from './examples/http-feature-contracts.mjs';
const send = httpClient({ apiUrl: process.env.OPENGEN_API_URL, token: process.env.OPENGEN_TOKEN });
const request = featureRequest('image-to-video', { assetKey: process.env.OPENGEN_ASSET_KEY });
const inspected = await runFeatureExample({ request, send }); // no inference
// After approving spending and durably saving the request + key:
const result = await runFeatureExample({
  request,
  send,
  submit: true,
  idempotencyKey: process.env.OPENGEN_IDEMPOTENCY_KEY,
  // Persist privately; this callback is awaited before the first same-job read.
  onAccepted: async (receipt) => persistPrivateReceipt(receipt),
});
```

`persistPrivateReceipt` is your application's durable receipt write, not another OpenGen operation. It receives only the accepted identity, original key and same-job path. The example awaits this callback before reading. If persistence or the first read fails, the thrown error retains `jobId`, `idempotencyKey` and `resumePath`; preserve that identity and recover the existing job. Do not catch the error by generating a new key. Persist the original request/key before the initial POST so even a lost acceptance response remains recoverable.

## MCP request bodies and parity

POST JSON-RPC to `/mcp` (or `/mcp/readonly` for zero-auth public discovery and `read`-scoped queries) using the configured OpenGen token or authorized workspace OAuth grant. Include `Content-Type: application/json`; standard MCP clients send `Accept: application/json, text/event-stream`, and default `curl`/`fetch` headers (`Accept: */*`, `Accept: application/json`, or omitted `Accept`) are also accepted without `406 Not Acceptable` (returning JSON by default unless SSE progress is explicitly requested).

Both `/mcp` and `/mcp/readonly` are dual-era stateless endpoints:

- **Modern MCP `2026-07-28`:** Send `MCP-Protocol-Version: 2026-07-28`, `Mcp-Method: <jsonrpc-method>`, and (for named operations such as `tools/call`) `Mcp-Name: <name>` together with the per-request `params._meta` envelope (`io.modelcontextprotocol/protocolVersion`, `io.modelcontextprotocol/clientInfo`, `io.modelcontextprotocol/clientCapabilities`). Clients discover server capabilities with `server/discover` or call methods directly without a session handshake.
- **Legacy MCP `2025-11-25`–`2024-10-07`:** Clients without the `2026-07-28` envelope continue to work unchanged using the standard `initialize` handshake and optional `MCP-Protocol-Version` header.

Modern `2026-07-28` `server/discover` body (with `MCP-Protocol-Version: 2026-07-28` and `Mcp-Method: server/discover`):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "server/discover",
  "params": {
    "_meta": {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientInfo": { "name": "private-http-example", "version": "1" },
      "io.modelcontextprotocol/clientCapabilities": {}
    }
  }
}
```

Legacy `2025`-era `initialize` body (still supported for backwards compatibility):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "initialize",
  "params": {
    "protocolVersion": "2025-11-25",
    "capabilities": {},
    "clientInfo": { "name": "private-http-example", "version": "1" }
  }
}
```

Inspect the exact model schema, regional routes, privacy disclosures, and published pricing through `get_model` (on `2026-07-28`, include `MCP-Protocol-Version: 2026-07-28`, `Mcp-Method: tools/call`, `Mcp-Name: get_model`, and the `params._meta` envelope; on legacy `2025`-era clients, send the bare `params` below):

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/call",
  "params": {
    "name": "get_model",
    "arguments": {
      "id": "kling/kling-4.0",
      "operation": "image-to-video",
      "detail": "full"
    }
  }
}
```

Billable submission uses `generate` with the canonical request fields above and a separate stable `idempotencyKey`:

```json
{
  "jsonrpc": "2.0",
  "id": 3,
  "method": "tools/call",
  "params": {
    "name": "generate",
    "arguments": {
      "modelId": "kling/kling-4.0",
      "operation": "image-to-video",
      "input": {
        "prompt": "A slow push-in toward the paper lighthouse.",
        "firstFrame": { "assetKey": "inputs/fixture/00000000-0000-4000-8000-000000000001.png" },
        "duration": 5,
        "resolution": "720p",
        "aspectRatio": "source"
      },
      "billing": "managed",
      "maxCostMicros": 1000000,
      "idempotencyKey": "PERSISTED_REQUEST_KEY"
    }
  }
}
```

Recover through `job_get`, never another `generate` call with a new key:

```json
{
  "jsonrpc": "2.0",
  "id": 4,
  "method": "tools/call",
  "params": {
    "name": "job_get",
    "arguments": {
      "id": "00000000-0000-4000-8000-000000000002"
    }
  }
}
```

Compact status and long-polling use the same `job_get` tool with `waitMs` and/or `afterRevision`. This request reads immediately; pass the returned `job.revision` as `afterRevision` with `waitMs: 40000` for a bounded wait. For lost-submit recovery call `job_get` with `{ "idempotencyKey": "PERSISTED_REQUEST_KEY" }` (no new submit key).

```json
{
  "jsonrpc": "2.0",
  "id": 5,
  "method": "tools/call",
  "params": {
    "name": "job_get",
    "arguments": {
      "id": "00000000-0000-4000-8000-000000000002",
      "afterRevision": "0000000000000000000000000000000000000000000000000000000000000000",
      "waitMs": 0
    }
  }
}
```

Every typed MCP tool returns the shared HTTP handler result in `result.structuredContent`. Read data from there. `result.content[0].text` is written for the assistant, so do not parse it: `find_models`, `search_docs` and compact `get_model` return a readable summary there, not JSON. HTTP errors set `result.isError: true`. JSON-RPC/tool-schema validation errors have MCP's own envelope. Native `job_get` preserves explicit HTTP not-found semantics through the shared handler.

## Generation, delivery, money and retry decisions

Generation `status` is `queued`, `submitting`, `running`, `submission-unknown`, `succeeded`, `failed` or `cancelled`. A generation can succeed upstream while private delivery fails. `reservedMicros` is held exposure, `settledMicros: null` is unknown/unsettled, and zero is only a known zero. Never infer refundability from cancellation or delivery failure. Missing progress is unknown, not zero percent.

Delivery states are `pending`, `available`, `partial`, `failed`, `expired` and legacy `unverified`. Only an available authorized owned capability is usable media. Raw provider URLs, inline provider payloads, storage keys, credentials and recovery receipts are internal. Do not treat upstream success, an empty output list or legacy unverified delivery as completed media.

| Observation                                        | Safe next action                                                                                                                                  | Paid resubmission?                                                                               |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Invalid field/model/route or validation issue      | Correct the field/limit against the model schema and route list before admitting a new request                                                    | Only after an explicit corrected request is authorized                                           |
| HTTP 202 / queued / submitting / running           | Persist ID and resume `GET /v1/generations/{id}` or MCP `job_get` with bounded backoff                                                            | No                                                                                               |
| Submit connection timeout or lost response         | Keep original body/key; use read-only `GET /v1/generations/lookup` or MCP `job_get(idempotencyKey)`; a missing result does not prove rejection    | Never replace with a fresh key automatically                                                     |
| `submission-unknown`                               | Read `/v1/generations/{id}/status` or MCP `job_get`; `submission_unknown` requires operator reconciliation; acceptance and cost stay unknown/held | No blind retry                                                                                   |
| Upstream success + pending/partial/failed delivery | Read the same job while bounded worker delivery retries run; terminal failed/expired delivery needs operator help                                 | No; delivery retry archives missing outputs of the same attempt and must not submit/settle again |
| Read timeout / 429 / temporary 5xx                 | Retry that read with bounded backoff (`Retry-After` where supplied)                                                                               | No                                                                                               |
| Expired capability URL                             | Authenticated GET same job for a fresh owned capability if retained                                                                               | No                                                                                               |
| Retention expiry/deletion                          | Report unavailable retained media honestly; replay cannot regenerate deleted bytes                                                                | No automatic generation                                                                          |
| Cancellation requested                             | Continue reading the accepted job and ledger; late success/billing may still arrive                                                               | No inferred refund or replacement                                                                |
| Confirmed failure                                  | Inspect safe error/receipt and funding state; any replacement is a separate authorized request                                                    | Never implicit                                                                                   |

There is no customer delivery-retry endpoint/tool in this candidate. The worker retries eligible missing outputs from the original attempt; it never regenerates or settles again. `structuredError` is nullable and contains `code`, `category` (`invalid_input|policy|technical|unknown`), safe `message`, `retryable`, `recovery`, and optional `field`/`providerCode`. Legacy error text does not supply structured evidence. A retryable error authorizes same-job observation/recovery only.

| `structuredError.recovery` | Field-level action                                                                                                                                                                                    |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `same_job`                 | Keep ID/key and read the same job. For `capacity_full` wait for capacity; `input_preparation_unavailable` needs original-input restoration; `delivery_unavailable` waits for bounded worker recovery. |
| `edit_request`             | Inspect `field` and schema/route constraints, then correct the request. A new billable request requires explicit approval and a new key; it does not edit the old job.                                |
| `operator`                 | Keep the job/held exposure. `submission_unknown`, `credentials_unavailable`, `delivery_failed` and `delivery_expired` need operator reconciliation; never substitute provider accounts or regenerate. |
| `none`                     | No automatic recovery. `start_deadline_exceeded` is a local pre-submit expiry; inspect the existing job/ledger before intentionally authorizing any new work.                                         |

HTTP errors use an `error` envelope. For canonical validation the response includes field-addressed issues, for example:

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
        "limit": "3–30",
        "received": 50
      }
    ]
  }
}
```

The precise limit/message comes from the selected model. Schema-invalid fields can use `invalid_value`; protocol/Zod mismatch uses `invalid_input`. Authentication is 401, insufficient scope/policy is 403, foreign/missing media/job is 404, changed idempotency request is 409, insufficient managed balance/budget is 402, no executable route is 422, backpressure may be 429, and missing service configuration is 503. Error code/category/field is the decision input; raw provider bodies/logs are never a customer recovery interface. Tests cover the concrete handlers; final combined admission, ledger, native PostgreSQL, storage and hosted-client proof remain separate qualification gates.
