# Actionable agent discovery

Reviewed 2026-12-02. Discovery and examples describe the source-backed catalog and canonical schemas. They do not establish live credentials, provider access or a working hosted generation service.

`GET /v1/models` returns compact model summaries without embedded `generationProfiles` by default (pass `?expand=schemas` when full schemas are needed across multiple models, or fetch a single model via `GET /v1/models/{provider}/{model}` / `GET /v1/models/schema`). It accepts `q` (optional text), `modality`, `familyId`, `providerId`, `region` (endpoint region), `operation`, `inputRole`, `capability` (for example `voice-cloning` or `native-audio`), `collection` (curated collection slug, discoverable via `GET /v1/collections`), and `expand=schemas`. Legacy `/v1/companies` API routes are removed. MCP `find_models` uses `query` instead of `q` with the same filter names. It returns one short row per model with `id`, `name`, `operations` and the lowest published `startingPrices`, for searches and collections alike. Call `get_model` with an `id` for the rest. Use `GET /v1/models?capability=voice-cloning` or MCP `find_models` with `{"capability":"voice-cloning"}` to check which models accept a voice reference. The following CLI example filters by operation and input role.

```sh
opengen catalog search --modality video --provider alibaba --region eu-central-1 \
  --operation image-to-video --input-role firstFrame
```

Filters combine. Operation and role must belong to the same effective model profile, and provider/endpoint-region constraints must match a route serving that operation. Searching without provider/region constraints retains comparison-only models without a serving route. Text matches registered operations and argument/role names as well as exact IDs, names, creators and aliases. It is deterministic catalog search, not an external semantic search service. Endpoint location does not imply inference location or residency.

When no name matches, both read plain words. `cheap video` becomes `operation=text-to-video` ordered by price, and `note` says how the words were read. `sort=price` gives the same order for any search. Prices are ordered only within one media type and unit, because a price per image and a price per second do not compare. When nothing matches even then, the list stays empty and `suggestion` says what to use instead: the replacement that the maker of a retired model names, with its source, or other models for the same work. An unknown `collection` returns `404 collection_not_found` with every valid slug, the closest first.

Input roles are `firstFrame`, `lastFrame`, `keyframes`, `sourceVideo`, `sourceMesh`, `references.image`, `references.video`, `references.audio`, `references.document`, `references.mesh`, `mask`, `elements` and `targetAudio`. A role match describes schema support; inspect the exact model schema and serving routes before submitting.

Inspect an exact model and operation in one call over REST with `GET /v1/models/{provider}/{model}` (returning generation profiles, series, regional routes with privacy disclosures, published pricing, and deployments) or inspect just the schema via `GET /v1/models/schema`. Unauthenticated `200 OK` `GET`/`HEAD` responses on `/openapi.json` and public catalog routes (`/v1/models*`, `/v1/collections*`, `/v1/routes`, `/v1/pricing`) carry public CDN caching (`Cache-Control: public, max-age=60, s-maxage=300`) and CORS (`Access-Control-Allow-Origin: *`), while authenticated requests and private routes (`GET /v1/analytics`, `/v1/balance`, `/v1/assets*`, `/v1/generations*`) remain `no-store`. `/v1/*` REST responses also include standard RFC `RateLimit` and `RateLimit-Policy` headers (forwarded by the web proxy):

```sh
curl --fail-with-body "$OPENGEN_API_URL/v1/models/bytedance/seedance-2.5?operation=image-to-video"
curl --fail-with-body "$OPENGEN_API_URL/v1/models/schema?modelId=bytedance%2Fseedance-2.5&operation=image-to-video"
```

Or over MCP with `get_model` (compact summary by default; pass `"detail": "full"` for complete Draft 2020-12 `inputSchema` objects, `deployments`, and full `publishedPricing`/`privacyDisclosure` matrices in one call):

```json
{
  "id": "bytedance/seedance-2.5",
  "operation": "image-to-video",
  "detail": "full"
}
```

The profile retains common/model-specific arguments, capabilities, effective `inputSchema`, sources and notices. Its `examples` adds:

- `request`: a canonical request derived from schema defaults, required fields and a valid media-role branch. Managed payer selection is explicit.
- `generate`: the canonical generation envelope with a placeholder idempotency key.
- `cli`: the `opengen generate` command after saving the edited request privately as `request.json` and setting a persisted idempotency key.
- `placeholders`: owned asset paths that must be replaced after upload prepare/PUT/complete (or single-step `POST /v1/assets` / MCP `upload_asset`).
- `notices`: template, route, budget and payer requirements.

All current model-operation templates pass the published argument schema and canonical parser in local tests. Provider-specific limits may narrow them; no template is an authorized submission or a qualified price. Run `POST /v1/pricing/estimate` (or MCP `estimate_cost`) with the exact canonical request to compute stateless per-route estimates and workspace eligibility before spending. Media-dependent prices may remain unknown. There are no fabricated remote media URLs in these templates.

MCP `get_model` accepts an exact model ID (or model alias via `id` or `modelId`), series ID, or route ID (or route alias), and returns compact `generationProfiles` by default (`detail: "compact"`, about 10 KB for most models and up to about 60 KB for a whole series) or complete canonical `generationProfiles` (with raw `inputSchema`, `deployments`, and full pricing/privacy matrices) when `detail: "full"` is supplied (filtered by optional `operation`). Exact-model responses retain profiles under `model.generationProfiles` and include only deployments referenced by that model's routes, along with route privacy disclosures and published pricing. Series projections retain each constituent model's own `models[].generationProfiles`, and include a top-level `model` (with `model.generationProfiles`) only when the requested ID also matches an exact model and either `operation` is specified or the series contains a single model (pure series IDs such as `bytedance/seedance-1.0` return `models[].generationProfiles` without a top-level `model` even when `operation` is supplied). Route inspection includes only that route's operations. `/mcp` exposes 26 core typed tools with explicit read-only vs mutating annotations (`find_models`, `get_model`, `estimate_cost`, `search_docs`, `balance`, `analytics`, `job_get`, `job_preview`, `jobs_list`, `assets_list`, `media_task_get`, `world_session_get`, `world_session_list`, `generate`, `job_cancel`, `purge_job_outputs`, `upload_asset`, `upload_attachment`, `delete_asset`, `inspect_video`, `prepare_video_clip`, `render_composition`, `diff_video`, `check_blender_script`, `world_session_create`, `world_session_end`), and `/mcp/readonly` exposes the 4 public zero-auth discovery tools (`find_models`, `get_model`, `estimate_cost`, `search_docs` backed directly by single-source `@media-router/docs`, plus public resources) when unauthenticated and all 13 read-only tools when authenticated with `read` scope (unauthenticated calls to workspace-private read tools return HTTP `401` with RFC 9728 `WWW-Authenticate` metadata at `/.well-known/oauth-protected-resource/mcp/readonly`, and valid under-scoped tokens receive HTTP `403` `insufficient_scope`). Both `/mcp` and `/mcp/readonly` support CORS (`Access-Control-Allow-Origin: *`) and default `curl`/`fetch` `Accept` headers without `406 Not Acceptable`. Every public page (`/`, `/docs/**` including `/docs/clients`, `/docs/clients/<slug>`, `/docs/guides/<operation>`, `/docs/world-sessions`, `/docs/media-processing`, `/docs/webhooks`, `/docs/mcp`, `/docs/api`, `/[provider]`, programmatic per-model `/[provider]/[series]`, `/about`, and `/contact`) serves both an explicit `.md` twin (such as `/openai/gpt-image-2.5.md` or `/docs/guides/image-to-video.md`) and `Accept: text/markdown` (`200`, `Vary: Accept`) with a top-of-page `## Agent Prompt`, alongside `/llms.txt`, `/docs/llms.txt`, and `/llms-full.txt`; unknown web paths with `Accept: text/markdown` return a `404` Markdown index linking `/docs`, `/llms.txt`, `/openapi.json`, `/sitemap.xml`, and `/models`.

These local REST/MCP/SDK/fallback tests use fixtures. A protocol SDK test client is not a named hosted assistant or a real coding-agent qualification result.
