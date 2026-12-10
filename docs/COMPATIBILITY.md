# OpenAI-style compatibility endpoints (removed)

The legacy OpenAI-style compatibility routes (`/v1/images/generations`, `/v1/images/edits`, `/v1/videos`, `/v1/videos/{id}`, `/v1/videos/{id}/content`) and their `images.*` / `videos.*` operation IDs were removed in favor of OpenGen's single canonical generation API.

Use the canonical HTTP and MCP contract instead:

- **Discover models, schemas, routes, and pricing**: `GET /v1/models`, `GET /v1/models/{provider}/{model}`, `GET /v1/models/schema`, `GET /v1/routes`, `GET /v1/pricing`, `POST /v1/pricing/estimate` (MCP: `find_models`, `get_model`, `estimate_cost`, `search_docs`).
- **Upload, list, reuse, or delete private inputs**: unified `POST /v1/assets` (`multipart/form-data` `<= 4 MiB`, JSON `source: "base64"` `<= 3 MiB`, `source: "url"` import, `source: "job_output"` reuse, or presigned single-PUT `<= 100 MiB` + `POST /v1/assets/complete`), `GET /v1/assets`, `DELETE /v1/assets` (MCP: `upload_asset`, `upload_attachment`, `assets_list`, `delete_asset`).
- **Generate, poll/stream, recover, cancel, purge, and measure**: `POST /v1/generations` (supports `Prefer: wait=N` and per-request `webhookUrl`), `GET /v1/generations`, `GET /v1/generations/{id}`, `GET /v1/generations/{id}/status`, `GET /v1/generations/{id}/events`, `GET /v1/generations/lookup`, `POST /v1/generations/{id}/cancel`, `DELETE /v1/generations/{id}/outputs`, `GET /v1/analytics` (MCP: `generate`, `job_get`, `job_preview`, `jobs_list`, `job_cancel`, `purge_job_outputs`, `analytics`).

See the [feature API reference](FEATURE-API-REFERENCE.md) and [owned inputs guide](OWNED-ASSETS.md) for exact request shapes, recovery rules, and copyable examples.
