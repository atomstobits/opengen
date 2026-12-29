---
slug: media-processing
path: /docs/media-processing
section: concepts
order: 5
title: Video Inspection, Clip Prep & Composition API | OpenGen
h1: Media Processing & Reverse-Video Utilities
description: Inspect private videos, trim clips, render FFmpeg or HTML/CSS/SVG compositions, and diff outputs via OpenGen’s 7 /v1/media/* API routes and MCP tools.
summary: OpenGen provides seven workspace-private server-side media utility endpoints (POST /v1/media/inspect, POST /v1/media/prepare-clip, POST /v1/media/render, POST /v1/media/diff, POST /v1/media/check-script, GET /v1/media/tasks/lookup, GET /v1/media/tasks/{id}) and six matching MCP tools (inspect_video, prepare_video_clip, render_composition, diff_video, check_blender_script, media_task_get) so agents can reverse-engineer, clip, composite, and QA videos, and try Blender scripts, without installing local CLIs or binaries.
agentPrompt: |
  Use OpenGen's server-side media utilities at {{ORIGIN}}/docs/media-processing with zero local installs:
  1. Ingest the source video privately via POST {{ORIGIN}}/v1/assets (or MCP upload_asset / upload_attachment) to obtain an assetKey.
  2. Call POST {{ORIGIN}}/v1/media/inspect (MCP inspect_video) with an Idempotency-Key to extract probe dimensions/fps/codecs, shot boundaries, keyframe contact sheets, audio beats, and optional transcript (when configured on the runner; otherwise null); poll GET {{ORIGIN}}/v1/media/tasks/{id} (MCP media_task_get) until terminal, or recover a lost submit response read-only via GET {{ORIGIN}}/v1/media/tasks/lookup?idempotencyKey=<key>.
  3. Call POST {{ORIGIN}}/v1/media/prepare-clip (MCP prepare_video_clip) to trim shots, extract reference frames, or extract/normalize audio stems (use catalog background-remove generation routes for still cutouts) — optionally registering the result directly as a ready private assetKey for POST {{ORIGIN}}/v1/generations. Estimate the price and ask the user to approve it before you submit a generation.
  4. Assemble and composite final clips, audio tracks, and crisp captions/SVG overlays via POST {{ORIGIN}}/v1/media/render (MCP render_composition) in mode="timeline" or headless HTML+CSS/WAAPI+SVG mode="composition" (no external scripts, no GSAP), then verify fidelity against the reference via POST {{ORIGIN}}/v1/media/diff (MCP diff_video).
keywords:
  - media
  - reverse-video
  - inspect_video
  - render_composition
  - diff_video
  - trim video
  - join videos
  - combine clips
schemaType: TechArticle
reviewedAt: 2026-12-18
mcpTopic: assets
---

## Zero-local-install media processing API

Every `/v1/media/*` route operates strictly on workspace-owned assets (`{ "assetKey": "..." }` or `{ "jobId": "...", "outputIndex": 0 }`), runs inside an isolated zero-secret media runner container, persists durable task state in PostgreSQL, and returns private expiring `/media/:token` download links alongside optional ready `assetKey` handles for downstream generations.

| Method & Path                 | Operation ID        | MCP Tool               | Scope      | `Idempotency-Key` | Purpose                                                                                                                                                                  |
| ----------------------------- | ------------------- | ---------------------- | ---------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /v1/media/inspect`      | `media.inspect`     | `inspect_video`        | `generate` | **Required**      | Probe dimensions/fps/codecs, detect shot boundaries, generate keyframe contact sheets, detect beats, and return transcript when enabled                                  |
| `POST /v1/media/prepare-clip` | `media.prepareClip` | `prepare_video_clip`   | `generate` | **Required**      | Trim shots, extract exact frames, extract/normalize audio stems (optional cutout when configured); optionally register `assetKey`                                        |
| `POST /v1/media/render`       | `media.render`      | `render_composition`   | `generate` | **Required**      | Render final private MP4 via fast FFmpeg `timeline` mode or headless `composition` mode (HTML + CSS/WAAPI + SVG)                                                         |
| `POST /v1/media/diff`         | `media.diff`        | `diff_video`           | `generate` | **Required**      | Compute duration delta, SSIM/PSNR frame metrics, and a side-by-side comparison contact sheet against a reference                                                         |
| `POST /v1/media/check-script` | `media.checkScript` | `check_blender_script` | `generate` | **Required**      | Try a Blender script without a render: pictures, measured notes and what to fix. See [Check your script for free](/docs/guides/code-to-video#check-your-script-for-free) |
| `GET /v1/media/tasks/lookup`  | `media.lookupTask`  | —                      | `read`     | Not required      | Recover an admitted media utility task read-only by its original `?idempotencyKey=<key>` when a submit response was lost                                                 |
| `GET /v1/media/tasks/{id}`    | `media.getTask`     | `media_task_get`       | `read`     | Not required      | Read or long-poll (`?waitMs=0..25000`) task status, structured `result`, `telemetry`, and fresh private output URLs                                                      |

All five `POST` endpoints support optional RFC 7240 `Prefer: wait=<N>` (`0–25` seconds), returning `200 OK` if the task completes within the wait window or `202 Accepted` with `Location: /v1/media/tasks/{id}` when still queued or running. If a submission response is lost, recover read-only via `GET /v1/media/tasks/lookup?idempotencyKey=<persisted-key>` (or `opengen media recover --idempotency-key <persisted-key>` / `opengen media task <id>`) rather than generating a new key.

## Included utility quotas and safety guardrails

- **Unfunded `inspect_video` preview & spend-scaled fair-use quotas:** On hosted gateways, `/v1/media/*` tasks are included utility operations (`telemetry.billingMode: "included-utility"`). Unfunded personal workspaces opened with Google or GitHub can resolve up to **`2` free lifetime social video links** and any unfunded workspace can run up to **`10` free `POST /v1/media/inspect` (`inspect_video`) preview inspections** (`1` active task, `<= 120s` duration, `<= 12` contact-sheet frames) — directly in the browser on `/skills/reverse-video` or through MCP — to break down a reference video and build a batch `estimate_cost` quote before adding credit; `prepare_video_clip`, `render_composition`, and `diff_video` require a funded workspace (`402 funded_workspace_required`). When a smaller request or an uploaded file would work without credit, that error also has `freeAlternative: true` and its message says what to change. Funded workspaces unlock default max `2` active concurrent tasks, a spend-scaled rolling 24h allowance starting at **`50` tasks/24h** and increasing by **`+50` tasks per `$1.00`** of settled managed generation spend over the trailing 30 days (up to a default ceiling of **`2,000` tasks/24h**; cancelled tasks that never started do not consume quota), `<= 180s` inspect duration, `<= 120s` render duration, and `<= 100 MiB` output size. When `429 media_daily_quota_exceeded` is returned, responses include `Retry-After` and `error.quota` (`used`, `limit`, `baseLimit`, `spendBonus`, `hardCap`, `spendWindowDays`, `qualifyingSpendMicros`, `resetAt`).
- **Script checks have a quota of their own:** `POST /v1/media/check-script` is free. A workspace that never had credit gets **`10` checks**, one at a time. Every other workspace gets **`50` checks in 24 hours**, also when its balance is zero now. They do not count toward the tasks above. A check that breaks on our side does not count.
- **Zero-secret isolation:** The media runner receives only short-lived signed read URLs for the workspace-owned assets referenced in the task. It holds zero database credentials, zero provider API keys, and zero external network access during HTML composition rendering (`noNetwork: true`).
- **Headless HTML/CSS/SVG compositions (`mode: "composition"`):** Supply self-contained HTML using CSS Animations, Web Animations API (WAAPI), and SVG referencing local mounted `./assets/<clip.id>.<ext>` files. External `<script>`/`<link>`/`<iframe>` URLs and GSAP are rejected upfront (`400`).
- **Optional runner capabilities:** When speech-to-text is not enabled on the media runner, `inspect_video` returns `transcript: null` (agents inspect the contact sheet and user script instead). `prepare_video_clip` supports `trim`, `extract-frame`, `extract-audio`, and `normalize-audio` on the standard FFmpeg runner; for still-image background removal, use OpenGen's catalog `background-remove` generation operation (`POST /v1/generations`).
- **Interactive MCP-only playground:** Configure a Reverse Video brief, inspect the 6-step MCP tool payloads, or run a `$0` zero-auth batch quote dry-run in the [MCP Skills Playground](/skills/reverse-video) (separate from the single-model [Model Playground](/playground)).

## Inspect, prepare, render, and diff example

```bash tab="cURL"
# 1. Inspect an already-imported private video asset
curl --fail-with-body -X POST "$OPENGEN_API_URL/v1/media/inspect" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: inspect-$(uuidgen)" \
  -H "Prefer: wait=20" \
  -d '{
    "asset": { "assetKey": "inputs/ws-1/00000000-0000-4000-8000-000000000001.mp4" },
    "includeBeats": true,
    "includeContactSheet": true,
    "maxFrames": 12
  }'

# 2. Poll GET /v1/media/tasks/{id} until terminal if 202 Accepted was returned
curl --fail-with-body "$OPENGEN_API_URL/v1/media/tasks/$MEDIA_TASK_ID?waitMs=15000" \
  -H "Authorization: Bearer $OPENGEN_API_KEY"
```

```ts tab="TypeScript"
const baseUrl = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const headers = {
  Authorization: `Bearer ${process.env.OPENGEN_API_KEY}`,
  'Content-Type': 'application/json',
};

const submitted = await fetch(`${baseUrl}/v1/media/render`, {
  method: 'POST',
  headers: {
    ...headers,
    'Idempotency-Key': crypto.randomUUID(),
    Prefer: 'wait=20',
  },
  body: JSON.stringify({
    mode: 'timeline',
    width: 1080,
    height: 1920,
    fps: 30,
    durationSeconds: 8,
    clips: [
      { id: 'shot_1', asset: { jobId: '00000000-0000-4000-8000-000000000011', outputIndex: 0 } },
    ],
    audioTracks: [
      { id: 'voice', asset: { jobId: '00000000-0000-4000-8000-000000000012', outputIndex: 0 } },
    ],
  }),
}).then((r) => r.json());

let task = submitted;
while (task.status === 'queued' || task.status === 'running') {
  task = await fetch(`${baseUrl}/v1/media/tasks/${task.id}?waitMs=15000`, {
    headers: { Authorization: headers.Authorization },
  }).then((r) => r.json());
}
console.log(task.status, task.outputs[0]?.url);
```

```python tab="Python"
import os
import uuid
import httpx

base_url = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
headers = {"Authorization": f"Bearer {os.environ['OPENGEN_API_KEY']}"}

with httpx.Client(base_url=base_url, headers=headers, timeout=30.0) as client:
    task = client.post(
        "/v1/media/diff",
        headers={"Idempotency-Key": str(uuid.uuid4()), "Prefer": "wait=20"},
        json={
            "referenceAsset": {"assetKey": "inputs/ws-1/00000000-0000-4000-8000-000000000001.mp4"},
            "candidateAsset": {"assetKey": "inputs/ws-1/00000000-0000-4000-8000-000000000002.mp4"},
            "maxFrames": 8,
        },
    ).raise_for_status().json()

    while task["status"] in ("queued", "running"):
        task = client.get(f"/v1/media/tasks/{task['id']}", params={"waitMs": 15000}).raise_for_status().json()

print(task["status"], task.get("result"))
```

See the [MCP Skills Playground](/skills/reverse-video) and bundled `reverse-video` workflow skill ([`/skills/reverse-video/SKILL.md`]({{ORIGIN}}/skills/reverse-video/SKILL.md), MCP resource `opengen://skills/reverse-video`, and MCP prompt `reverse-video`) for the full end-to-end breakdown, batch cost estimation, staged generation, composition, and diff QA procedure.

## Reverse Video asset reuse

Replicate and Remix generate new visuals and sound by default. Use the source for inspection and comparison. Generate still images from the shot descriptions, register them with `upload_asset(source="job_output")`, then animate the new images. For synchronized effects or dialogue, enable native audio on a compatible video model. For a continuous score or separate tracks, use [Seed Audio 1.5](/docs/guides/text-to-audio). Mix the layers in `render_composition`.

Send the same top-level `reverseVideo` object on each estimate, generation and render. Give each run a unique project, such as `{"project":"reverse-plan:launch-01"}`. The existing `metadata.tags.workflow` value `reverse-video` and `reverse-plan:` project prefix also activate default generation checks. Use the same project for metadata and the asset policy.

Only when the user explicitly requests reuse, add the approved workspace keys to `reuseVisuals` or `reuseAudio`. For example, to keep just an approved music track, set `reverseVideo` to `{"project":"reverse-plan:launch-01","reuseAudio":["<owned-music-key>"]}` and pass that key in `audioTracks`. For visual-only reuse set the original video clip volume to zero. Sending a video reference to a generator requires permission for both channels. To use only one frame, register that frame separately. A new source needs new approval.

The engine checks private workspace ownership and project origin before submitting jobs and rendering. Dry runs can use placeholder keys for planned images. Recheck the exact inputs and price before submitting. A permission list records the calling agent’s assertion of approval. Only the user can grant that permission.
