# OpenGen ([opengen.dev](https://opengen.dev))

An independent, Apache-2.0 image, video, and audio API gateway, native MCP server, and source-linked pricing catalog for Seedance, Nano Banana, GPT Image, MiniMax, Gemini, Kling, Wan, Muse Video, Seedream, FLUX, ElevenLabs, and more — **purely pay-as-you-go with no subscription** and 0% markup on direct routes. Compare official providers (BytePlus, Google Gemini, OpenAI, Black Forest Labs / BFL, Alibaba Cloud, MiniMax, Kling AI, xAI, ElevenLabs, Meta) and multi-model aggregators (fal, Replicate, Runway, Pika, Atlas Cloud) on source-linked published pricing and observed latency and reliability (keeping unknown or usage-dependent rates explicit), then run configured routes through HTTP, MCP, [`@opengen-dev/cli`](https://www.npmjs.com/package/@opengen-dev/cli), or the private browser workspace.

- **Live catalog & docs:** [opengen.dev](https://opengen.dev) · [Model Catalog](https://opengen.dev/models) · [Provider Directory](https://opengen.dev/providers) · [MCP Docs](https://opengen.dev/docs/mcp) · [llms.txt](https://opengen.dev/llms.txt) · [Atom Feed](https://opengen.dev/feed.xml)
- **Zero-auth MCP discovery:** connect `https://opengen.dev/mcp/readonly` (no login required for `find_models`, `get_model`, `estimate_cost`, `search_docs`) or `https://opengen.dev/mcp` (OAuth 2.1 / Bearer token) to generate.
- **Popular live pricing comparisons:** [Seedance 2.6](https://opengen.dev/bytedance/seedance-2.6) · [Seedance 2.5](https://opengen.dev/bytedance/seedance-2.5) · [Kling 4.5](https://opengen.dev/kling/kling-4.5) · [Nano Banana 3](https://opengen.dev/google/nano-banana-3) · [GPT Image 2.6](https://opengen.dev/openai/gpt-image-2.6) · [MiniMax H3](https://opengen.dev/minimax/h3) · [Wan 3.0](https://opengen.dev/alibaba/wan-3.0) · [Kling 4.0](https://opengen.dev/kling/kling-4.0)

**Open-source `0.1.4` (Apache-2.0 Open Core).** User prompts, media, receipts and labels remain workspace-private; there is no public generation gallery or share toggle. The self-hostable OSS Core implements the full catalog, single-source developer docs (`packages/docs`), canonical HTTP/MCP gateway (including Remote MCP OAuth 2.1 and zero-auth `/mcp/readonly`), all 14 provider adapters, immutable owned inputs, original-job delivery recovery, Ed25519-signed per-request webhooks, trusted admission/budgets/capacity, and private Playground/Activity/settings with fixture coverage. Source publication, live provider route verification and managed service activation are separate gates; dated provider/runtime observations do not establish full model/region/client coverage. See [release gates](docs/RELEASE.md), [self-hosting deployment](docs/DEPLOYMENT.md), and [self-hosting operations](docs/OPERATIONS.md).

Start with the [HTTP/MCP feature reference](docs/FEATURE-API-REFERENCE.md), [owned input lifecycle](docs/OWNED-ASSETS.md) and [image-to-video guide](docs/IMAGE-TO-VIDEO.md). No new SDK is needed. SDK distribution/new language bindings/framework adapters are deferred; the existing source-workspace client receives compatibility maintenance only.

## Run the catalog and public API

Requires Node.js 22.12+ and npm. No provider key, database, payment service or external authentication is needed to browse the catalog and inspect model schemas.

```sh
npm ci
npm run dev:api
```

In a second terminal:

```sh
npm run dev
```

Open [the catalog](http://127.0.0.1:4320) or [the docs hub](http://127.0.0.1:4320/docs) (every public page — `/`, `/docs/**`, `/[provider]`, `/[provider]/[series]`, `/about`, and `/contact` — serves an explicit `.md` twin such as `/docs/quickstart.md` or `/openai/gpt-image-2.md` and honors `Accept: text/markdown` with `Vary: Accept`; every `/docs/**` page and every `/[provider]/[series]` model page includes an actionable `## Agent Prompt`, and every `/[provider]/[series]` model page also includes single-source connect instructions linking back to `/docs/**`). The API is at `http://127.0.0.1:4310`; Streamable HTTP MCP is at `/mcp` and zero-auth `/mcp/readonly`. Install the published portable CLI from npm ([@opengen-dev/cli](https://www.npmjs.com/package/@opengen-dev/cli)) or run `npm run cli -- <command>` from a checkout.

Browse [providers](http://127.0.0.1:4320/providers), [ByteDance](http://127.0.0.1:4320/bytedance), [Seedance 2.5](http://127.0.0.1:4320/bytedance/seedance-2.5), or [MiniMax H3](http://127.0.0.1:4320/minimax/h3). Each series page lists exact variants and their regional serving routes. H3 derivatives retain fal or Pika authorship.

- **Quick estimate** on the web page opens with the lowest available text-only sample and shows the settings behind that cost. A link to a specific variant keeps it selected. Where speech is billed by duration, the page shows the rate per output second. Some operations require your own media before an estimate is available.
- **Pricing at a Glance** on the [Markdown page](http://127.0.0.1:4320/minimax/h3.md) (`/{provider}/{series}.md`) compares published starting list rates by provider. These unit rates can differ from the cost of a complete sample.

Use **Show guides** for operation guides, JSON Schema and Markdown. Before generating, check the exact inputs and route with `POST /v1/pricing/estimate` or MCP `estimate_cost` and approve a spending limit.

```sh
npm run cli -- catalog search 'wan 3.0'
npm run cli -- catalog get alibaba/wan-3.0
npm run cli -- routes --model alibaba/wan-3.0
npm run cli -- pricing --model alibaba/wan-3.0
```

Generation requests put common and typed model-specific arguments in one `input` object. Model identity, operation, routing, billing and budgets stay on the outer request. Owned media use `{"assetKey": "OWNED_INPUT_KEY"}` in an explicit role such as `input.firstFrame`; external media use `{"url": "https://media.example.com/source.png"}`. Inspect the exact model/operation schema through `GET /v1/models/schema` or MCP `get_model` before submitting.

The API supports public model/collection/route discovery, published rate inspection, stateless cost estimation (`POST /v1/pricing/estimate`), and observed provider-attempt metrics with separate end-to-end job timing. Metrics remain unknown without installation observations. Unknown prices remain null. Regions and scope labels are provider documentation, not proof of residency or live account access.

`GET /v1/models` (filterable by `q`, `modality`, `providerId`, `region`, `familyId`, `operation`, `inputRole`, and `collection`) returns compact model summaries without embedded `generationProfiles` by default—pass `?expand=schemas` to include full `generationProfiles`, or call `GET /v1/models/{provider}/{model}` / `GET /v1/models/schema` for single-model schemas, regional routes, privacy disclosures, and published pricing. Together with `GET /v1/collections`, `GET /v1/collections/{slug}`, `GET /v1/routes`, `GET /v1/pricing`, `POST /v1/pricing/estimate`, `POST /v1/pricing/estimate/batch`, `POST /v1/media/{inspect,prepare-clip,render,diff}`, `GET /v1/media/tasks/lookup`, `GET /v1/media/tasks/{id}`, `DELETE /v1/assets` (`?key=<assetKey>` or JSON `{ key }`), and `GET /v1/analytics`, these form the public 31-endpoint REST contract across 7 tags (legacy `/v1/companies` API routes are removed). Unauthenticated `200 OK` `GET`/`HEAD` responses on public catalog routes and `/openapi.json` carry public CDN caching (`Cache-Control: public, max-age=60, s-maxage=300`) and CORS (`Access-Control-Allow-Origin: *`), while authenticated requests and private routes (`GET /v1/analytics`, `/v1/balance`, `/v1/assets*`, `/v1/generations*`, `/v1/media*`, `/health`, `/mcp*`) remain `no-store`. `/v1/*` REST responses emit standard RFC `RateLimit` and `RateLimit-Policy` headers (forwarded through the web proxy, alongside `Retry-After` on `429`). MCP `find_models`, `get_model`, `estimate_cost`, `search_docs` (backed directly by single-source `@media-router/docs`), and `analytics` (plus CLI `catalog search` / `catalog get`) share the same catalog, docs, and analytics contract.

## Enable durable jobs

1. Run `npm run setup:local` to create a private `.env` with random local database/gateway/vault/session secrets. It refuses to overwrite existing configuration and prints no values.
2. Configure PostgreSQL and review the local settings; see [the self-hosting runbook](docs/OPERATIONS.md).
3. Set `MR_INITIAL_BALANCE_MICROS` deliberately (1,000,000 micro-USD = $1); it only applies when a workspace is first created. It is operator-granted credit, not a payment integration.
4. Configure credentials for the exact provider region you intend to use. Alibaba requires a matching region, workspace endpoint URL and API key. BytePlus uses its Singapore key.
5. Start `npm run dev:api` and `npm run worker`. Schema initialization is idempotent.

The installation token is an operator bootstrap credential. The account layer adds workspace-scoped API keys, saved policies, encrypted provider connections, revocable browser sessions, optional single-OIDC sign-in, and operator reconciliation. Production identity/authorization verification remains a release gate; keep any managed backend private until its deployment gates pass.

Generation is an explicit authenticated action. Send `Authorization: Bearer <workspace-key>` and `Idempotency-Key: <stable-key>` to `POST /v1/generations`. Use `generate` scope for admission and `read` scope for later retrieval. Store the returned job ID and poll `GET /v1/generations/{id}`. Reusing a key with a changed request returns a conflict. A submission of unknown acceptance keeps its reservation and requires reconciliation rather than a blind paid retry. See [authentication and funding](docs/AUTH.md) for operator bootstrap, scoped keys, browser/OAuth configuration and replay-safe operator credit.

The browser supports HttpOnly sessions; a self-hosted operator can bootstrap a session privately, while a configured OIDC provider supplies normal sign-in. The frontend proxy forwards the caller identity and never injects an operator token for anonymous visitors. Operator-funded provider secrets stay server-side. BYOK values are submitted privately to the API, encrypted at rest and never returned by connection-list APIs.

## MCP

[![OpenGen MCP server](https://glama.ai/mcp/servers/atomstobits/opengen/badges/score.svg)](https://glama.ai/mcp/servers/atomstobits/opengen)

Browse OpenGen's MCP tools, inspect its Glama quality score, or test the hosted Streamable HTTP server online via [Glama MCP](https://glama.ai/mcp/servers/atomstobits/opengen) and [MCP Inspector](https://glama.ai/mcp/inspector).

Try read-only model/pricing discovery with **zero login** via `https://opengen.dev/mcp/readonly` (or `http://127.0.0.1:4310/mcp/readonly` locally), or connect `https://opengen.dev/mcp` (or `http://127.0.0.1:4310/mcp`) with OAuth 2.1 DCR + PKCE or an OpenGen Bearer token to generate. Both endpoints support CORS (`Access-Control-Allow-Origin: *`) and default `curl`/`fetch` `Accept` headers (`*/*`, `application/json`, or omitted) without `406 Not Acceptable`.

- **Zero-auth discovery (`/mcp/readonly`, unauthenticated — 4 public tools):** `tools/list` exposes only the 4 public discovery tools (`find_models`, `get_model`, `estimate_cost`, `search_docs`) plus public `opengen://` resources and prompts. Directly calling a workspace-private read tool without auth returns HTTP `401` with RFC 9728 `WWW-Authenticate` metadata pointing to `/.well-known/oauth-protected-resource/mcp/readonly` (`scope="read"`), and under-scoped tokens receive HTTP `403` `insufficient_scope`.
- **Authenticated read-only (`/mcp/readonly` with `read` auth — 11 read-only tools):** adds `balance`, `analytics`, `job_get`, `job_preview`, `jobs_list`, `assets_list`, and `media_task_get`.
- **Full OAuth/Bearer (`/mcp` — all 21 tools):** adds `generate`, `job_cancel`, `purge_job_outputs`, `upload_asset`, `upload_attachment`, `delete_asset`, `inspect_video`, `prepare_video_clip`, `render_composition`, and `diff_video`. Published route pricing is also exposed via the `opengen://pricing` MCP resource (and per-model schema/routes/pricing via `opengen://models/{provider}/{model}`, plus feature skill documents via `opengen://skills/{slug}`). `generate` and server-side media tools require a stable `idempotencyKey`. No generic `call` escape hatch or arbitrary upstream URL proxy is exposed. Developer docs live single-source in `packages/docs/content/` (`docs/` + `guides/`), compiling to `/docs/**` (hub, concept/reference pages such as `/docs/quickstart`, `/docs/mcp`, `/docs/media-processing`, `/docs/webhooks`, `/docs/api`, agent client guides at `/docs/clients` and `/docs/clients/<slug>`, and guides for all 10 catalog operations at `/docs/guides/<operation>` — including `/docs/guides/image-to-video` — with live `@media-router/catalog` Supported Models links and top-of-page `## Agent Prompt`), site-wide `.md` twins (including `/skills.md` and `/skills/reverse-video.md`), `Accept: text/markdown` (`Vary: Accept`), `/llms.txt`, `/docs/llms.txt`, `/llms-full.txt`, `/skill.md`, `/skills/reverse-video/SKILL.md`, `/about`, and `/contact`. Inspect `/openapi.json` on the gateway for the public 31-endpoint REST schema across 7 tags, or install the published portable CLI from [npmjs.com/@opengen-dev/cli](https://www.npmjs.com/package/@opengen-dev/cli). See [webhooks and alerts](docs/WEBHOOKS.md) for per-request Ed25519-signed events (`/.well-known/webhook-jwks.json`) and [output/provenance](docs/PROVENANCE.md) for private archival and optional C2PA verification boundaries.

## SDK and examples

The [TypeScript SDK](packages/sdk/README.md) is a private source-workspace package, not an npm publication. It reuses the native generation and job contracts and never automatically retries a paid submission. [Executable examples](examples/README.md) cover REST discovery, MCP discovery and private-receipt generation/recovery. Legacy OpenAI-style compatibility routes have been removed in favor of the canonical `POST /v1/generations` API (see [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md)).

## Regional catalog

Company, regional deployment and exact model route have separate identities. Wan 3.0 Standard and Prime have six documented Alibaba regions each. Price, capability, credential requirements and observations belong to each route; an endpoint in Frankfurt with Global scope does not imply EU-only inference.

### Supported models

<!-- BEGIN:SUPPORTED_MODELS -->

- **Video (15 series):** [Seedance 2.6](https://opengen.dev/bytedance/seedance-2.6) · [Seedance 2.5](https://opengen.dev/bytedance/seedance-2.5) · [Seedance 2.0](https://opengen.dev/bytedance/seedance-2.0) · [Seedance 1.0](https://opengen.dev/bytedance/seedance-1.0) · [Kling 4.5](https://opengen.dev/kling/kling-4.5) · [Kling 4.0](https://opengen.dev/kling/kling-4.0) · [Wan 3.0](https://opengen.dev/alibaba/wan-3.0) · [HappyHorse 1.1](https://opengen.dev/alibaba/happy-horse-1.1) · [HappyWan](https://opengen.dev/alibaba/happy-wan) · [MiniMax H3](https://opengen.dev/minimax/h3) · [Gemini Omni 1.2 Flash](https://opengen.dev/google/gemini-omni-1.2-flash) · [Gemini Omni 1.1 Flash](https://opengen.dev/google/gemini-omni-1.1-flash) · [FLUX 3 Video](https://opengen.dev/bfl/flux-3-video) · [Grok Imagine Video](https://opengen.dev/xai/grok-imagine-video) · [Muse Video 2](https://opengen.dev/meta/muse-video-2)
- **Image (22 series):** [Kling Image 4](https://opengen.dev/kling/kling-image-4) · [MiniMax H3 Image](https://opengen.dev/minimax/h3-image) · [FLUX 3 Image](https://opengen.dev/bfl/flux-3-image) · [GPT Image 2.6](https://opengen.dev/openai/gpt-image-2.6) · [GPT Image 2.5](https://opengen.dev/openai/gpt-image-2.5) · [GPT Image 2](https://opengen.dev/openai/gpt-image-2) · [Nano Banana 3](https://opengen.dev/google/nano-banana-3) · [Nano Banana 2.1](https://opengen.dev/google/nano-banana-2.1) · [Nano Banana Pro](https://opengen.dev/google/nano-banana-pro) · [Nano Banana 2](https://opengen.dev/google/nano-banana-2) · [Nano Banana 2 Lite](https://opengen.dev/google/nano-banana-2-lite) · [Grok Imagine Image 2.0](https://opengen.dev/xai/grok-imagine-image-2.0) · [Seedream 5.5](https://opengen.dev/bytedance/seedream-5.5) · [Seedream 5.0 Pro](https://opengen.dev/bytedance/seedream-5.0-pro) · [Seedream 5.0 Flash](https://opengen.dev/bytedance/seedream-5.0-flash) · [Seedream 5.0 Lite](https://opengen.dev/bytedance/seedream-5.0-lite) · [Seedream 4.5](https://opengen.dev/bytedance/seedream-4.5) · [Seedream 4.0](https://opengen.dev/bytedance/seedream-4.0) · [Qwen Image 2.1](https://opengen.dev/qwen/image-2.1) · [Qwen Image 3.0 Pro](https://opengen.dev/qwen/image-3.0-pro) · [Clarity Upscaler](https://opengen.dev/clarity/clarity-upscaler) · [BRIA RMBG 2.0](https://opengen.dev/bria/remove-background)
- **Audio & Speech (13 series):** [GPT-4o mini TTS](https://opengen.dev/openai/gpt-4o-mini-tts) · [MiniMax Speech-02 HD](https://opengen.dev/minimax/speech-02-hd) · [Alibaba CosyVoice v3](https://opengen.dev/alibaba/cosyvoice-v3) · [Qwen3-TTS](https://opengen.dev/qwen/qwen3-tts) · [Grok TTS](https://opengen.dev/xai/grok-tts) · [MiniMax Speech 2.8](https://opengen.dev/minimax/speech-2.8) · [Seed TTS 3.0](https://opengen.dev/bytedance/seed-tts-3.0) · [Seed Audio 1.5](https://opengen.dev/bytedance/seed-audio-1.5) · [Eleven v4](https://opengen.dev/elevenlabs/eleven-v4) · [Eleven v3](https://opengen.dev/elevenlabs/eleven-v3) · [Eleven Multilingual v2](https://opengen.dev/elevenlabs/multilingual-v2) · [Eleven Turbo v2.5](https://opengen.dev/elevenlabs/turbo-v2.5) · [Eleven Flash v2.5](https://opengen.dev/elevenlabs/flash-v2.5)

<!-- END:SUPPORTED_MODELS -->

Exact source and license evidence lives in the catalog. Most non-Alibaba regional audits remain pending.

## Verification

```sh
npm run typecheck
npm run catalog:check
node scripts/build-docs.mjs --check
node scripts/build-readme-catalog.mjs --check
node scripts/build-onboarding.mjs --check
npm test
npm run build
node packages/engine/scripts/test-pglite.mjs
```

SQL integration tests run against `TEST_DATABASE_URL` when set. The PGlite script runs real PostgreSQL SQL in a local WASM/socket process using injected no-network provider fixtures, then shuts it down. It does not prove native multi-connection PostgreSQL concurrency. CI runs the same invariants against a native PostgreSQL service.

Browser tests live in `apps/web/e2e`; start the API and web services, then run `npx playwright test --config apps/web/playwright.config.ts`. They do not trigger paid generation.

## Self-hosting and contributions

OpenGen's Apache-2.0 OSS Core runs completely standalone (`OPENGEN_EDITION=oss`) with PostgreSQL, S3-compatible private object storage, and operator-granted credit (`MR_INITIAL_BALANCE_MICROS` / `POST /v1/workspaces/{id}/credits`) or BYOK — no external payment processor or unpublished application module is required.

`deploy/compose.yaml` provides PostgreSQL, API, worker and web with loopback-only ports and separate secret boundaries. Run `npm run setup:local`, then `docker compose --env-file .env -f deploy/compose.yaml up --build --detach --wait`. Follow [deployment](docs/DEPLOYMENT.md) and [operations](docs/OPERATIONS.md) for topology, private backups, restore, upgrades and credential handling. Container and native-PostgreSQL CI must pass on the exact release commit before claiming those procedures are verified.

Keep facts and executable support separate. An added manifest is not a live integration. New adapters need request/response fixtures, regional credential tests and idempotency/unknown-outcome coverage. Publish neither invented metrics nor customer prompts. Read [AGENTS.md](AGENTS.md) and [CONTRIBUTING.md](CONTRIBUTING.md) before contributing. Follow [SECURITY.md](SECURITY.md) for private reports and [the release checklist](docs/RELEASE.md) before publication.

The visual language is inspired by [treg](https://treg.to/). This repository uses original code, catalog records and branding; it does not include treg source or assets.

## License

Standard unmodified Apache-2.0 (`LICENSE`) for the public OpenGen OSS Core. Model weights and provider services retain their own licenses and terms.
