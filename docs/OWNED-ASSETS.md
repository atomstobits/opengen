# Owned input API

This is the registered source/fixture contract for the 4-route native HTTP asset API (`POST /v1/assets`, `POST /v1/assets/complete`, `GET /v1/assets`, `DELETE /v1/assets`) and MCP asset tools (`upload_asset`, `upload_attachment`, `assets_list`, `delete_asset`). For the interactive developer guide (with top-of-page `## Agent Prompt`, multi-language raw-HTTP tabs, and `.md` twin), see `/docs/assets` (`/docs/assets.md`), `/docs/guides/image-to-video`, `/docs/guides/image-edit`, `/docs/api`, and `/docs/llms.txt`. All `/v1/assets*` responses emit `Cache-Control: no-store` alongside standard RFC `RateLimit` / `RateLimit-Policy` headers on `/v1/*`. It does not establish that a hosted installation has activated the current core, configured storage or applied the required migrations. Inspect that installation’s `/openapi.json` before use. All operations require an authorized workspace identity and remain private. No SDK is required.

## Upload, inspect, list and reuse

### Single-step inline upload (`POST /v1/assets`)

For small images, clips, or audio files, `POST /v1/assets` accepts either `multipart/form-data` (a single `file` part up to **4 MiB** / 4,194,304 bytes) or JSON `{ "source": "base64", "mediaType": "image/png", "dataBase64": "..." }` (up to **3 MiB** decoded so the JSON payload stays within gateway body limits) with `generate` scope and an optional `Idempotency-Key`. It validates actual bytes and registers an immutable `ready` owned asset in one round-trip, returning `{ assetKey, state, mediaType, byteLength, sha256, expiresAt, deletionPending }`.

Over MCP, use `upload_asset` with `source: "base64"` (up to 64 KiB with `idempotencyKey`), or `upload_attachment` for host-supplied file attachments (`file.download_url`).

### Presigned single-PUT upload (up to 100 MiB)

1. `POST /v1/assets` with `{ "mediaType": "image/png", "size": 1234 }` (or `{ "source": "presign", "mediaType": "image/png", "size": 1234 }`) using a token with `generate` scope (MCP: `upload_asset` with `source: "presign_prepare"`). The response contains `key`, `uploadUrl`, required `headers` and `expiresAt`.
2. PUT the exact file to `uploadUrl`, including every returned header. Do not send the OpenGen token to storage. The size and MIME declaration are checked against the actual bounded bytes at completion.
3. `POST /v1/assets/complete` with `{ "key": "<returned key>" }` (MCP: `upload_asset` with `source: "presign_complete"`). Repeat completion after an interrupted response. Only a `ready` response can be used for a new generation.
4. Use `{ "assetKey": "<returned key>" }` at the model's exact canonical media role. Upload acceptance does not establish model/role/count support.
5. `GET /v1/assets?key=<URL-encoded key>` with `read` scope returns state and private hash/size facts for one asset. `GET /v1/assets` without `key` (MCP: `assets_list`) lists workspace assets with cursor pagination (`limit`, `cursor`, optional `state`, `mediaTypePrefix`). Neither mints a download URL or submits a generation.

Accepted storage MIME types are PNG, JPEG, WebP, MP4/WebM video, MPEG/WAV/Ogg/FLAC/MP4/WebM audio, and PDF documents (`application/pdf`), with a 100 MiB per-file cap. Bounded container validation checks signatures/structure/track kinds; it is not a full decoder or a quality/safety certification. Model-specific media constraints remain separate. Decoded duration/dimensions are not provided by this input module; exact media-dependent admission must use qualified inspection or reject unsupported exact pricing rather than inventing facts.

To reuse an available private output, send `POST /v1/assets` with `{ "source": "job_output", "sourceJobId": "<owned job UUID>", "outputIndex": 0 }` and a stable `Idempotency-Key` (MCP: `upload_asset` with `source: "job_output"`). This authorizes the persisted job/output slot and copies identical retained bytes to an independent ready input identity. Its response has `assetKey`, `state`, `mediaType`, `byteLength`, `sha256`, `expiresAt` and `deletionPending`. It performs no generation or reservation. A signed output URL or raw output object key is not a reusable input identity. Missing, foreign, expired/unretained or invalid output slots fail.

`POST /v1/assets` also accepts `{ "source": "url", "url": "https://public.example/synthetic.png", "type": "image" }` (or `video`/`audio`/`document`) with `generate` scope and a stable `Idempotency-Key` (MCP: `upload_asset` with `source: "url"`). It downloads a bounded public HTTPS file, checks actual bytes, and registers an immutable ready asset. Private/mixed DNS, redirects, credentials, unsupported types and oversized/mismatched bodies fail. Replays reuse the same bytes, even if the URL later changes. Changing the URL/type under that key conflicts. An interrupted import without any durable frozen bytes fails rather than fetching a possibly changed source again under the same identity. These operations do not reserve money or dispatch providers.

## Upload size cap and unified surface

Single-PUT presigned upload (`POST /v1/assets` with `{ mediaType, size }` → storage PUT → `POST /v1/assets/complete`) handles every supported file up to the shared **100 MiB** per-file cap. All asset creation modes (`multipart/form-data`, `base64`, `url`, `job_output`, `presign`) share `POST /v1/assets`, and both asset listing and single-key inspection share `GET /v1/assets`. Legacy `/v1/assets/multipart*`, `/v1/assets/upload`, `/v1/assets/import`, `/v1/assets/reuse`, and `/v1/assets/list` routes were removed.

Do not start new generation work while an upload is incomplete. Private-bucket CORS must allow the returned headers. Use `If-None-Match` on S3 and `x-goog-if-generation-match` on Google Cloud Storage as returned by the API. Browser CORS and create-only PUT still need deployed storage qualification.

## Deletion and accepted work

`DELETE /v1/assets` accepts the asset key either as a query parameter (`DELETE /v1/assets?key=<URL-encoded key>`) or in a JSON body (`{ "key": "..." }`), rejecting requests where both are missing or supply conflicting values (`400`), and returns `{ "state": "deleted", "inUse": true|false }` (`generate` scope, `Cache-Control: no-store`). This immediately blocks new admissions and new unpinned reads. It tombstones first; physical cleanup waits for accepted-job pins, active write leases and outstanding upload capabilities. Already issued read capabilities remain usable until their bounded expiry. The accepted worker can read a tombstoned input through its existing private job pin; cancellation requests and unknown provider acceptance do not release that pin.

Cleanup retains minimal private lineage, hashes, preparation/idempotency rows and financial/attempt records. Replaying an accepted generation after deletion must return the original job and availability state. It must never create another paid render. Reused inputs are independent copies: deleting one does not delete its source output or other copies. Ready input expiry is configured through `MR_INPUT_RETENTION_MS` (integer milliseconds, at least one minute). When unset, ready inputs have no automatic expiry; no hosted retention duration is promised here. The shared worker performs bounded eligible input cleanup when no accepted generation/delivery/dispatch work is due. Tombstones, pins, write leases and outstanding upload capabilities still fence physical deletion. See [ASSET-PRIVACY.md](ASSET-PRIVACY.md).

## Retry decisions

| Outcome                                                     | Correct next action                                                                                |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Upload request interrupted                                  | Resume the same upload key or prepare a fresh upload if expired; do not generate.                  |
| Completion response interrupted                             | Complete/get the same key; successful frozen bytes are retained.                                   |
| `input_preparation_in_progress` / `asset_write_in_progress` | Resume the same identity after the active bounded operation.                                       |
| `idempotency_conflict`                                      | Recover the original request or use a new identity for an intentionally changed request.           |
| `input_preparation_failed`                                  | Inspect/fix the input and begin a new preparation; no job/reservation was created by this service. |
| Generation submit response interrupted                      | Look up/resume the original job with the original idempotency key.                                 |
| Provider output delivery failed                             | Retry delivery of the same existing job; never regenerate automatically.                           |
