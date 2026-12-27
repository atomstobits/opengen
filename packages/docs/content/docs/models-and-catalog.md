---
slug: models-and-catalog
path: /docs/models-and-catalog
section: concepts
order: 1
title: Models, Variants, Schemas & Collections | OpenGen
h1: Models & Catalog
description: Discover 103 exact image, video, audio, 3D, and world model variants, 13 collections, effective JSON input schemas, and 351 regional routes across 16 providers.
summary: OpenGen catalogs 103 exact image, video, audio, 3D, and interactive world model variants across 71 series, 16 serving providers, and 351 regional routes. Every variant retains its exact execution identity without merging derivatives by name. Discover models via compact GET /v1/models summaries, curated collections, or single-call GET /v1/models/{provider}/{model} detail responses.
agentPrompt: |
  Discover and inspect exact OpenGen model contracts using {{ORIGIN}}/docs/models-and-catalog:
  1. Search compact model summaries via GET {{ORIGIN}}/v1/models (filters: q, modality, providerId, region, familyId, operation, inputRole, collection; omit expand=schemas unless bulk schemas are needed) or MCP find_models on {{ORIGIN}}/mcp/readonly.
  2. Inspect one exact variant, its effective generationProfiles (JSON input schema, defaults, bounds), regional routes with privacy disclosures, and published pricing in one call via GET {{ORIGIN}}/v1/models/{provider}/{model}?operation=<op> (or MCP get_model with detail="full"; omit detail for a compact summary).
  3. Never substitute a derivative or sibling variant by marketing name, and never assume a documented route is live-verified — inspect route.status and call POST {{ORIGIN}}/v1/pricing/estimate before asking the user to confirm spend and submitting with an Idempotency-Key.
keywords:
  - models
  - catalog
  - collections
  - schemas
  - routes
  - variants
  - input roles
  - operations
schemaType: TechArticle
reviewedAt: 2026-12-18
mcpTopic: models
---

## Exact variant identity and catalog structure

OpenGen separates four concepts so execution choices stay explicit and auditable:

- **Exact model variant (`modelId`)**: A fixed `<creator>/<variant>` execution identity (for example `openai/gpt-image-2.5-flare`, `bytedance/seedance-2.6`, `bytedance/seedance-2.5`, `meta/muse-video-2`, `kling/kling-4.5-preview`, `alibaba/wan-3.0`, `alibaba/happy-wan`, `google/nano-banana-3`, `kling/kling-image-4.0`, `tripo/tripo-h3.5`, `tencent/hunyuan-3d-3.6`, `bytedance/seed3d-3.0`, `google/genie-4`, or `minimax/h3-max`). OpenGen catalogs **103** exact variants (**14** published with `open-weights`, each retaining its own license — including research-only licenses like `robbyant/lingbot-world-2` under `CC BY-NC-SA 4.0`). Derivatives and speed tiers (`Fast`, `Flash`, `Lite`, `Mini`, `Turbo`, `Prime`, `Klein`) are never merged by marketing name. Where equivalence is explicitly confirmed — such as `minimax/h3-max` served by MiniMax and fal — legacy aliases (`fal/h3-max`) resolve cleanly without merging distinct derivatives (`fal/h3-max-turbo`, `pika/h3-flex`).
- **Model series**: A public grouping of closely related variants for browsing (71 series across 23 model providers — for example [GPT Image 2.5](/openai/gpt-image-2.5), [Seedance 2.6](/bytedance/seedance-2.6), [Seedance 2.5](/bytedance/seedance-2.5), [Muse Video 2](/meta/muse-video-2), [Kling 4.5](/kling/kling-4.5), [HappyWan](/alibaba/happy-wan), [Wan 3.0](/alibaba/wan-3.0), [Kling 4.0](/kling/kling-4.0), [Kling Image 4](/kling/kling-image-4), [Nano Banana 3](/google/nano-banana-3), [FLUX 3 Image](/bfl/flux-3-image), [MiniMax H3](/minimax/h3), [Eleven v4](/elevenlabs/eleven-v4), [Eleven Flash v2.5](/elevenlabs/flash-v2.5), [MiniMax Speech 2.8](/minimax/speech-2.8), [Seed TTS 3.0](/bytedance/seed-tts-3.0), [Seed Audio 1.5](/bytedance/seed-audio-1.5), [Grok TTS](/xai/grok-tts), 3D mesh families like [Tripo H3.5](/tripo/tripo-h3.5), [Meshy 7.5](/meshy/meshy-7.5), [Seed3D 3.0](/bytedance/seed3d-3.0), [Hunyuan 3D 3.6](/tencent/hunyuan-3d-3.6), [Rodin V2.5](/hyper3d/rodin-2.5), [TRELLIS 2](/microsoft/trellis-2), and [Sperid Labs Idol](/speridlabs/idol), plus interactive world series like [Genie 4](/google/genie-4), [ABot-World-0](/alibaba/abot-world-0), [Eden Live](/vast/eden-live), [MiniMax H3 Max Director](/minimax/h3-max-director), and [LingBot World 2](/robbyant/lingbot-world-2)).
- **Regional deployment (`deploymentId`)**: A serving provider's specific API endpoint region and scope (29 deployments across 16 serving providers: Alibaba Cloud, Atlas Cloud, Black Forest Labs, BytePlus, ElevenLabs, fal, Google, Kling AI, Meta, MiniMax, OpenAI, OpenGen for Blender renders, Pika, Replicate, Runway, and xAI).
- **Regional route (`routeId`)**: One exact `modelId` served on one `deploymentId` with explicit supported operations, resolutions, durations, single-source pricing, privacy disclosure, and verification status (351 total routes: **76** `live-verified` with scoped `liveVerification` metadata and **275** `documented`).

> [!IMPORTANT]
> A `documented` catalog listing is **not** a claim of live execution availability or live-verified behavior on this gateway ({{ORIGIN}}). Check `route.status`, `route.liveVerification`, and `POST /v1/pricing/estimate` (`selectedRouteId`, `candidates[].executable`, and `workspaceEligibility`) before submitting.

> [!NOTE]
> **Routes that a provider removes** carry `route.retirement` with the provider's date (`removedOn`), the moment OpenGen stops taking new jobs (`closesAt`), a recommendation and the source. From `closesAt` on, `route.status` is `retired`: automatic routing uses the model's other routes, a request that names the route is refused without a charge, and jobs that are already running finish and settle as usual.

> [!NOTE]
> **Preview models** (tracked separately in `previewModelSeries` before official API launch) publish curated pre-launch showcases, observed traits, `.md` twins, and `API Coming Soon` / `Pricing TBA` notices while staying excluded from `GET /v1/models`, MCP `find_models` / `get_model`, and Playground generation until official API routes and tariffs launch — once live, they graduate into `modelSeries` and `catalog.models` (as [Kling 4.5 Preview](/kling/kling-4.5) did on `2026-12-15`).

## Models that are shutting down

A maker can shut down a model. OpenGen then shows the date beside the model and takes no new jobs on it from the day before. After that, the model leaves the lists. Its page and your past jobs stay. Each date comes from the maker, and the page of the model links to the notice.

## Public catalog endpoints (6 routes)

All six endpoints under the `models` OpenAPI tag are unauthenticated, CORS-enabled (`Access-Control-Allow-Origin: *`), and served with `Cache-Control: public, max-age=60, s-maxage=300` (`Vary: Authorization, Cookie`) on unauthenticated `200 OK` responses:

| Endpoint                            | Operation ID       | Purpose & Key Query Parameters                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/models`                    | `models.list`      | Compact list/search of exact variants (~25 KB default without `generationProfiles`). Filters: `q`, `modality` (`image\|video\|audio\|3d\|world`), `familyId`, `providerId`, `region`, `operation`, `inputRole`, `capability`, `collection`, `sort=price`, `limit` (1–999, no pages), and optional `expand=schemas` to embed full `generationProfiles` |
| `GET /v1/models/{provider}/{model}` | `models.get`       | **Recommended single-call inspection**: returns `model` (with `generationProfiles`), `series`, `routes` (with `privacyDisclosure`), `pricing`, and `deployments`. Optional `?operation=<op>` narrows schemas, routes, and pricing                                                                                                                     |
| `GET /v1/models/schema`             | `models.schema`    | Returns one exact `GenerationProfile` (`?modelId=<id>&operation=<op>`, also accepting case-insensitive `modelid` / `model_id` / `id` aliases), including `commonArguments`, `modelSpecificArguments`, `defaults`, `capabilities`, `inputSchema`, `sources`, `notices`, and validated `examples`                                                       |
| `GET /v1/collections`               | `collections.list` | Lists all 12 curated factual model collections with slugs, factual selection criteria, modalities, and `modelIds`                                                                                                                                                                                                                                     |
| `GET /v1/collections/{slug}`        | `collections.get`  | Returns full collection detail including constituent `models` (with `generationProfiles`), `series`, and privacy-disclosed `routes`                                                                                                                                                                                                                   |
| `GET /v1/routes`                    | `routes.list`      | Lists documented and live-verified regional routes with `privacyDisclosure`, `rates`, `publishedPricing`, and `pricingSource`. Filters: `?modelId=` and `?operation=`                                                                                                                                                                                 |

> [!NOTE]
> Free-text model search uses REST query param `q` (or alias `query`) on `GET /v1/models` and MCP `find_models` argument `query`; single-model inspection uses `GET /v1/models/{provider}/{model}` on REST and argument `id` (or alias `modelId`) on MCP `get_model` (compact by default; pass `detail: "full"` for complete raw JSON Schemas and full pricing/privacy matrices).

### When a search finds no name

Search for a model or maker name first. When no name matches, `GET /v1/models` and MCP `find_models` read plain words instead:

- `cheap video` lists the models for `text-to-video`, lowest starting price first. Words such as `best` do not rank anything. `note` says how your words were read.
- `sort=price` gives that order for any search. Prices are ordered only within one media type and unit, because a price per image and a price per second do not compare. Models without a listed price come last.
- When nothing matches, the list is empty and `suggestion` says what to use instead. Its `kind` is `replacement` when the maker of the model you asked for names one, with the `source`. It is `alternatives` for other models that do the same work or have a similar name, and `outside-filters` when only your filters leave out the matches. These are different models, so check their inputs and price.
- An unknown `collection` returns `404 collection_not_found` with every valid slug in `collections`, the closest first.

### Compact search and single-call inspection

```bash tab="cURL"
# Compact filtered search (returns ~25 KB or smaller summaries without JSON Schemas)
curl --fail-with-body \
  "$OPENGEN_API_URL/v1/models?modality=video&operation=image-to-video&inputRole=firstFrame"

# Opt-in bulk schema expansion when needed
curl --fail-with-body \
  "$OPENGEN_API_URL/v1/models?collection=image-utilities&expand=schemas"

# Single-call model inspection (schemas + routes + privacy disclosures + pricing + deployments)
curl --fail-with-body \
  "$OPENGEN_API_URL/v1/models/bytedance/seedance-2.5?operation=image-to-video"

# Exact schema profile only (JSON Schema + defaults + example payload)
curl --fail-with-body \
  "$OPENGEN_API_URL/v1/models/schema?modelId=bytedance%2Fseedance-2.5&operation=image-to-video"

# List regional routes for one model
curl --fail-with-body \
  "$OPENGEN_API_URL/v1/routes?modelId=alibaba%2Fwan-3.0&operation=text-to-video"
```

```ts tab="TypeScript"
const baseUrl = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';

// 1. Search compact models
const list = await fetch(
  `${baseUrl}/v1/models?modality=video&operation=image-to-video&inputRole=firstFrame`,
).then((r) => r.json());

// 2. Single-call inspection of one variant
const detail = await fetch(
  `${baseUrl}/v1/models/bytedance/seedance-2.5?operation=image-to-video`,
).then((r) => r.json());

console.log(list.data.length, detail.model.generationProfiles[0].capabilities);
```

```python tab="Python"
import os
import httpx

base_url = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")

with httpx.Client(base_url=base_url, timeout=30.0) as client:
    models = client.get(
        "/v1/models",
        params={"modality": "video", "operation": "image-to-video", "inputRole": "firstFrame"},
    ).raise_for_status().json()
    detail = client.get(
        "/v1/models/bytedance/seedance-2.5",
        params={"operation": "image-to-video"},
    ).raise_for_status().json()

print(len(models["data"]), detail["routes"][0]["id"])
```

```json tab="MCP"
{
  "tool": "get_model",
  "arguments": {
    "id": "bytedance/seedance-2.5",
    "operation": "image-to-video",
    "detail": "full"
  }
}
```

```bash tab="CLI"
opengen catalog search --modality video --operation image-to-video --input-role firstFrame
opengen catalog get bytedance/seedance-2.5
opengen routes --model alibaba/wan-3.0 --operation text-to-video
opengen collections image-to-video
```

## Supported operations and input roles

Every generation or world-session request declares an exact `operation` from the **24** canonical operations in `@media-router/contracts`. Each operation has a dedicated walkthrough guide with live supported-model tables:

| Operation            | Modality      | Primary Input Roles                                                  | Guide                                                   |
| -------------------- | ------------- | -------------------------------------------------------------------- | ------------------------------------------------------- |
| `text-to-image`      | Image         | `prompt`                                                             | [Text to Image](/docs/guides/text-to-image)             |
| `image-edit`         | Image         | `prompt`, `references.image`, optional `mask`                        | [Image Edit](/docs/guides/image-edit)                   |
| `image-upscale`      | Image         | `references.image`, `scale`                                          | [Image Upscale](/docs/guides/image-upscale)             |
| `background-remove`  | Image         | `references.image`                                                   | [Background Remove](/docs/guides/background-remove)     |
| `text-to-video`      | Video         | `prompt`                                                             | [Text to Video](/docs/guides/text-to-video)             |
| `image-to-video`     | Video         | `firstFrame`, optional `lastFrame`, `keyframes`                      | [Image to Video](/docs/guides/image-to-video)           |
| `reference-to-video` | Video         | `references.image` / `video` / `audio` / `document`, `elements`      | [Reference to Video](/docs/guides/reference-to-video)   |
| `video-edit`         | Video         | `sourceVideo`, `prompt`, optional `references` / `elements`          | [Video Edit](/docs/guides/video-edit)                   |
| `video-extend`       | Video         | `sourceVideo` or `previousJobId`                                     | [Video Extend](/docs/guides/video-extend)               |
| `code-to-video`      | Video         | `prompt`, or `script` for your own Blender scene                     | [Code to Video](/docs/guides/code-to-video)             |
| `voice-cloning`      | Audio         | `references.audio`                                                   | [Voice cloning](/docs/guides/voice-cloning)             |
| `voice-design`       | Audio         | `systemPrompt`                                                       | [Voice design](/docs/guides/voice-design)               |
| `image-to-audio`     | Audio         | `references.image`                                                   | [Image to audio](/docs/guides/image-to-audio)           |
| `video-dubbing`      | Audio         | `sourceVideo`                                                        | [Video dubbing](/docs/guides/video-dubbing)             |
| `video-translation`  | Video + audio | `sourceVideo`                                                        | [Video translation](/docs/guides/video-translation)     |
| `audio-separation`   | Audio         | `references.audio`                                                   | [Stem separation](/docs/guides/audio-separation)        |
| `text-to-dialogue`   | Audio         | `prompt`                                                             | [Multi-speaker dialogue](/docs/guides/text-to-dialogue) |
| `text-to-audio`      | Audio         | `prompt`, optional audio or image references                         | [Text to Audio](/docs/guides/text-to-audio)             |
| `text-to-speech`     | Audio         | `prompt`, `voice`, `speed`, optional `references.audio`              | [Text to Speech](/docs/guides/text-to-speech)           |
| `text-to-3d`         | 3D            | `prompt`, optional `geometryQuality`, `topology`, `faceCount`, `pbr` | [Text to 3D](/docs/guides/text-to-3d)                   |
| `image-to-3d`        | 3D            | `references.image` (`1`–`8` views), optional `prompt` & 3D controls  | [Image to 3D](/docs/guides/image-to-3d)                 |
| `3d-retexture`       | 3D            | `sourceMesh` (`.glb`), `prompt` and/or `references.image`, `pbr`     | [3D Retexturing](/docs/guides/3d-retexture)             |
| `3d-rig`             | 3D            | `sourceMesh` (`.glb`)                                                | [3D Auto-Rigging](/docs/guides/3d-rig)                  |
| `world-session`      | World         | `maxDurationSeconds`, optional `prompt`, `firstFrame`, `references`  | [Interactive World Session](/docs/guides/world-session) |

Filter `GET /v1/models` or MCP `find_models` by any of the **13** canonical `inputRole` values: `firstFrame`, `lastFrame`, `keyframes`, `sourceVideo`, `sourceMesh`, `references.image`, `references.video`, `references.audio`, `references.document`, `references.mesh`, `mask`, `elements`, and `targetAudio`.

## Discover capabilities for a shot

Filter `GET /v1/models` or MCP `find_models` by `capability`, and optionally by `operation`, `inputRole`, `providerId` and `region`. For example, `GET /v1/models?capability=music` finds soundtrack models. `GET /v1/models?capability=native-audio&operation=image-to-video` finds video models with synchronized sound. The filters must match on the same operation and regional route.

Check the exact generation profile, `capabilities.audioTasks`, `capabilities.audio`, available routes, lifecycle and effective input schema before planning. A provider feature may be unavailable on a partner route. Use `estimate_cost` with real inputs to verify execution and the required hold.

## Curated factual collections (13 slugs)

Collections are computed deterministically from live catalog metadata via `GET /v1/collections` and `GET /v1/collections/{slug}` (or MCP `find_models({ listCollections: true })` / `find_models({ collection: "<slug>" })`). REST returns full detail. MCP returns one short row per model, so an assistant can read the whole list:

- `fast-image` — Image variants explicitly designated Flash, Klein, Lite, Turbo, or Highspeed.
- `image-editing` — Image models supporting `image-edit`.
- `image-utilities` — Specialized `image-upscale` and `background-remove` models.
- `text-to-video` — Video models supporting `text-to-video`.
- `image-to-video` — Video models supporting first-frame, last-frame, or keyframe conditioning.
- `audio-enabled-video` — Video models with documented `switchable` or `always-on` synchronized audio.
- `reference-consistent-video` — Video models supporting `reference-to-video`.
- `text-to-audio` — Music, effects, ambience and dialogue from a written prompt.
- `text-to-speech` — Audio speech synthesis models supporting `text-to-speech`.
- `code-to-video` — Models that write a Blender scene from your description, and your own script, rendered on a GPU.
- `3d-generation` — 3D asset generation, multi-view reconstruction, retexturing, and auto-rigging models producing verified `.glb` meshes.
- `world-models` — Real-time interactive streaming World Models executed through `/v1/world-sessions`.
- `open-weights` — Exact catalog variants published with open weights across all modalities (each retaining its own license).

## Reading `GenerationProfile` and `examples`

`GET /v1/models/{provider}/{model}` and `GET /v1/models/schema` return `GenerationProfile` objects containing:

- `commonArguments` and `modelSpecificArguments`: exact allowlisted keys for `input`. Unknown or unsupported fields fail fast with `400 invalid_generation` before hitting any provider.
- `capabilities`: exact `resolutions`, `aspectRatios`, `duration` (`minimum`, `maximum`, `integer`, `auto`), `references` (`types`, per-type `maximum`, `totalMaximum`), `frames` (`first`, `last`, `lastOnly`, `keyframesMaximum`, `timed`), `frameReferenceMix`, `audio` (`switchable | always-on | unsupported | unverified`), `quality`, `countMaximum`, 3D bounds (`geometryQuality`, `topology`, `faceCount`, `texture`, `pbr`, `textureResolution`, `pose`), and `session` (`WorldSessionCapabilities` for interactive world models: `maxDurationSeconds`, `defaultMaxDurationSeconds`, `minBillableSeconds`, `defaultHeartbeatTimeoutSeconds`, `transports`, `controls`, `supportsSeedImage`, `audio`, `fps`).
- `inputSchema`: JSON Schema for the nested `input` object.
- `examples`: ready-to-edit `request`, `generate` envelope, `cli` command, `placeholders` (asset keys to replace after uploading), and `notices`.

### Optional watermarks

For images, video and speech, OpenGen defaults optional provider watermarks to **off**. Leave `input.watermark` unset in REST and MCP to keep all eligible routes available. OpenGen sends `false` only to providers that accept the setting for the selected operation. The Playground shows **Off (default)** on supported routes.

Set `input.watermark` to `true` to opt in. An explicit value, including `false`, requires a compatible route. Check `generationProfiles` and run an estimate before submitting. Mandatory provenance labels may still appear.

## Model-specific connect instructions & `.md` twins

Model series pages such as `/openai/gpt-image-2.5` and `/bytedance/seedance-2.5` use `@media-router/catalog` for pricing and `@media-router/docs` for connection instructions.

- **Quick estimate** opens at the lowest supported text-only sample across the series, unless the URL selects a specific variant. Choose a variant to load its own starting settings. Provider pricing stays visible in a separate section for each exact variant. The Markdown **Pricing at a Glance** table summarizes published unit rates. Confirm the cost of your exact request via `POST /v1/pricing/estimate` or MCP `estimate_cost` (see [Pricing & Analytics](/docs/pricing-and-analytics)).
- **Generate with MCP & API** uses the selected variant and operation. Copying opens a preview and submits nothing. For a supported text-only sample, the MCP `generate` call and `POST /v1/generations` request share the route, inputs, billing, spending limit and idempotency key. Run one after reviewing the cost. Save the key and job ID for recovery. For media templates, upload your own inputs, check the new estimate and set a positive cap before submitting.
- Edit **Prompt** or **Speech text** to update both generation requests. OpenGen sends text-only edits to the pricing estimator and refreshes the spending limit before enabling copy. **Reset sample** restores the original input. Drafts stay in page memory for each variant and operation.
- Under **Setup & guides**, select **Set up your agent** to copy the model instructions or **Code templates** to copy the active language. The plus button previews the content without copying it. Templates use their own sample inputs.
- A copyable **Agent Prompt** box tailored to the selected exact variant and operation (with zero-auth `GET /v1/models/{provider}/{model}` / MCP `get_model`, dry-run `POST /v1/pricing/estimate`, private `/v1/assets` upload when required, and persisted `Idempotency-Key` safety).
- Step-by-step connection checklists and synced 5-tab copy-paste examples (`cURL`, `TypeScript`, `Python`, `MCP`, and `CLI`) backed by live `GenerationProfile` schemas.
- Direct backlinks to the matching `/docs/guides/<operation>` page and core platform docs (`/docs/quickstart`, `/docs/mcp`, `/docs/clients`, `/docs/authentication`, `/docs/generations`, `/docs/world-sessions`, `/docs/regional-routing`, `/docs/pricing-and-analytics`, `/docs/webhooks`, and `/docs/api`).
- A full Markdown twin at `/[provider]/[series].md` (and via `Accept: text/markdown`) including `## Pricing at a Glance`, `## Agent Prompt`, and optional `?variant=<modelId>&operation=<operation>` selection.

> [!TIP]
> Browse the live model directory at [/models](/models), compare providers at [/providers](/providers), or fetch any series page directly as Markdown (for example [`/openai/gpt-image-2.5.md`]({{ORIGIN}}/openai/gpt-image-2.5.md) or [`/openai/gpt-image-2.5.md?operation=image-edit`]({{ORIGIN}}/openai/gpt-image-2.5.md?operation=image-edit)).
