---
name: reverse-video
description: Reverse-engineer a reference video URL or uploaded clip into a shot-by-shot OpenGen generation plan, estimate aggregate batch costs across image, video, and audio models, and generate a faithful replica or themed remake using OpenGen with zero local installs.
---

# Reverse Video on OpenGen

Use this workflow to break down a reference video and recreate or remix it with OpenGen's image, video, and audio models ([`/mcp`](https://opengen.dev/mcp) or REST `/v1/*` on https://opengen.dev). This skill is version 0.1.4 and is designed for zero local installs — never require the user to install local rendering CLIs or third-party paid subscriptions.

## 1. Confirm rights, scope, and budget posture

Before ingesting or spending:

- Confirm the user owns or has authorization to recreate or remix the source video — especially when preserving a presenter's likeness, brand marks, or vocal identity.
- Establish the target mode:
  - **Replicate:** match original framing, pacing, shot rhythm, dialogue, and visual layout as closely as possible.
  - **Remix:** keep the source pacing and narrative structure while rewriting narration, theme, visuals, or product placement.
- Record target aspect ratio, resolution tier, review checkpoints, and any user spend ceiling. Never submit billable work before explicit user approval.

## 2. Step 1 — Ingest the source video privately

Import the reference clip into workspace-private OpenGen storage (`state: "ready"`):

- **Hosted chat attachment:** call MCP `upload_attachment` with `type: "video"` and a unique `idempotencyKey`.
- **Direct HTTPS URL or public social video URL** (YouTube, TikTok, Instagram, X, LinkedIn when enabled on the gateway): call MCP `upload_asset(source="url", url="<https-url>", type="video", idempotencyKey="<persisted-key>")` (or [`POST /v1/assets`](https://opengen.dev/v1/assets) with `Idempotency-Key`). Direct URL imports follow up to 3 SSRF-validated public HTTPS redirects and accept MP4, WebM, and QuickTime MOV files up to 100 MiB.
- **Local file (ONLY when running in a local/shell agent with outbound HTTP PUT access):** use `upload_asset(source="presign_prepare", mediaType=..., size=...)` → `PUT` bytes → `upload_asset(source="presign_complete", key=...)`. Hosted chat clients without shell PUT should use an advertised browser upload link tool, `upload_attachment`, or `source="url"`.
- If the gateway returns `social_url_resolver_not_configured` for a social webpage URL, do not attempt workarounds or bypasses; ask the user to attach the video file or provide a direct HTTPS MP4/WebM/MOV link.
- Record the returned `assetKey`, `mediaType`, `byteLength`, and probed `width`, `height`, and `durationSeconds` when present.

## 3. Step 2 — Break down the video server-side and build the Generation Plan

Call MCP `inspect_video` ([`POST /v1/media/inspect`](https://opengen.dev/v1/media/inspect) with a persisted `idempotencyKey` and `waitMs: 20000`, polling `media_task_get` / `GET /v1/media/tasks/{id}` if `queued`/`running`, or recovering a lost submit response read-only via `GET /v1/media/tasks/lookup?idempotencyKey=<key>` / `opengen media recover --idempotency-key <key>`) on `{ assetKey }` before choosing models or writing prompts:

1. **Exact canvas & timeline:** read `result.probe` (exact `width × height`, `fps`, `durationSeconds`, `hasAudio`, codecs) and inspect the generated keyframe contact sheet (`outputs` where `kind === "contact-sheet"`).
2. **Shot boundaries & taxonomy:** review `result.shots` (and spot-check any jump cuts or locked-camera punch-ins) and classify each shot:
   - `footage` / `presenter`: live-action camera shot or talking head (note framing, camera motion, lighting, wardrobe, and recurring setups that share a clean plate).
   - `animated`: painted, stylized, or 3D character acting that should be generated shot by shot.
   - `motion-graphics` / `ui`: titles, kinetic captions, cards, charts, logos, or end cards where headless HTML + CSS Animations/WAAPI + SVG via `render_composition(mode="composition")` outperforms raw AI video text.
   - `hybrid`: generated footage layered beneath crisp captions, UI cards, or titles (note any burned-in text boxes on source clips that must be removed on clean plates before generation).
3. **Audio & reference clip prep:** read `result.beats` (and `result.transcript` when populated by a runner with speech-to-text enabled; if `null`, derive spoken lines from visual captions on the contact sheet or confirm the script with the user), then call `prepare_video_clip` ([`POST /v1/media/prepare-clip`](https://opengen.dev/v1/media/prepare-clip)) whenever you need exact shot trims (`operation: "trim"`), clean reference frames (`operation: "extract-frame"`), or audio stems (`operation: "extract-audio"` / `"normalize-audio"`). For still-image background removal, use OpenGen's catalog `background-remove` generation operation (`find_models(operation="background-remove")`). Keep `registerAsAsset: true` so the returned `assetKey` plugs directly into `generate`.
4. **Map each generation unit to live OpenGen catalog models:**
   - Call `find_models` and `get_model` (pass `detail: "full"` when you need exact JSON Schema constraints) to inspect live schemas, exact duration limits, reference caps, and mutually exclusive input rules — never guess model IDs or parameter support.
   - **Clean plates & styled stills (`image-edit` / `text-to-image`):** inspect `openai/gpt-image-2.6-sunburst`, `google/nano-banana-3` (supports `mask` and `background: "transparent"`), `kling/kling-image-4.0`, or `bytedance/seedream-5.5`.
   - **Video shots (`reference-to-video` / `video-edit` / `image-to-video`):** inspect `bytedance/seedance-2.5` (4–30s, multi-image/video/audio refs, native audio), `alibaba/happy-wan` / `alibaba/happy-wan-prime` (2–45s, multimodal refs), `kling/kling-4.0` (3–30s, `elements` & `shots`), `bfl/flux-3-video` (`video-edit`), or `google/gemini-omni-1.2-flash`. Respect per-model minimum durations and mutually exclusive `firstFrame` vs `references` constraints.
   - **Speech / voice cloning (`text-to-speech`):** inspect `bytedance/seed-audio-1.5`, `alibaba/cosyvoice-v3-flash`, `alibaba/cosyvoice-v3-plus`, or `qwen/qwen3-tts` (via `find_models(operation="text-to-speech", inputRole="references.audio")`), or preset voices (`elevenlabs/*`, `minimax/speech-2.8-*`).
   - **Still alpha cutouts (`background-remove`):** inspect `bria/remove-background`.
5. **Run a stateless batch cost estimate and obtain spend approval:**
   - Call `balance` and run MCP `estimate_cost` in **batch mode** (`{ "requests": [...] }`, 1–20 canonical generation requests; REST [`POST /v1/pricing/estimate/batch`](https://opengen.dev/v1/pricing/estimate/batch)) covering all planned image, video, and audio jobs.
   - Present the complete shot-by-shot Generation Plan together with per-item selected routes, `totalEstimatedCostMicros`, `totalRecommendedMaxCostMicros`, `workspaceEligibility`, and any `unknownEstimateCount` or `documented` (unverified) route notices. Never treat `null` prices as `$0`.
   - Wait for explicit user approval of the plan, selected routes, and aggregate spend cap before calling `generate`.

## 4. Step 3 — Generate safely on OpenGen, assemble, and deliver

1. **Tag the entire run under one project:** pass `metadata: { project: "reverse-plan:<short-id>", tags: { workflow: "reverse-video", stage: "<plates|video|audio>", shot: "<shot-id>" } }` on every `generate` call so `jobs_list(project=...)` and `analytics(project=...)` track status and spend across the whole plan in one query.
2. **Stage execution to minimize wasted spend:**
   - **Stage 3A (Clean plates & anchors):** generate clean plates / styled stills first, inspect outputs, and reuse approved outputs server-side via `upload_asset(source="job_output", sourceJobId=..., outputIndex=0, idempotencyKey=...)`.
   - **Stage 3B (Pilot shot):** submit one representative video shot (especially a speaking presenter shot) first and verify likeness, voice, lip sync, and absence of burned-in text before launching remaining shots.
   - **Stage 3C (Remaining shots & audio):** submit remaining planned jobs, each with a newly generated persisted `idempotencyKey` and explicit `maxCostMicros` within the approved aggregate cap.
3. **Follow safely without duplicate billing:**
   - Track running jobs with headless `job_get(id=..., afterRevision=..., waitMs=40000)` (following `recommendedWaitMs` and `typicalDurationSeconds`; never call `job_cancel` prematurely while a video job is still within typical duration or when `cancellable` is `false`).
   - If a submission times out or disconnects with unknown acceptance, recover read-only via `job_get(idempotencyKey=...)` — never submit a second paid job to recover an unknown or pending request.
4. **Assemble, composite, diff-verify, and report honestly:**
   - Call `render_composition` ([`POST /v1/media/render`](https://opengen.dev/v1/media/render)) with all delivered shot clips (`{ jobId, outputIndex: 0 }` or `{ assetKey }`) and audio tracks:
     - Use `mode: "timeline"` for fast deterministic cuts, scaling/cropping, audio mixing, and clean overlays.
     - Use `mode: "composition"` for kinetic typography, lower-thirds, UI mockups, data graphics, and multi-layer motion graphics using self-contained HTML + CSS Animations / WAAPI + SVG referencing `./assets/<clip.id>.<ext>` (never external scripts or GSAP; executes headless with `noNetwork: true` and zero UI).
   - Optionally call `diff_video` ([`POST /v1/media/diff`](https://opengen.dev/v1/media/diff)) comparing the source `assetKey` against the rendered candidate `assetKey` to inspect duration delta, SSIM/PSNR, and the side-by-side comparison contact sheet before delivering.
   - Always include clickable **Open** / **Download** output links, each job/task ID, and each link's `expiresAt` directly in the reply alongside any MCP preview card.
   - Report settled spend across all distinct jobs (`analytics(project=...)`), marking any unsettled jobs as pending rather than `$0`, and list any material deviations from the approved plan.
