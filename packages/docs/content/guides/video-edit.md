---
slug: video-edit
path: /docs/guides/video-edit
section: guides
order: 8
title: Video Editing API — Per-Model Override Rules | OpenGen
h1: Edit videos with source clips and references
description: Upload or reuse a private MP4 clip, edit scenes with FLUX 3 Video, Grok Imagine Video, or Kling 4.0, and respect per-model override rules.
summary: OpenGen video-edit modifies an existing workspace-private clip via input.sourceVideo (uploaded up to 100 MiB or reused from an owned prior job output) or top-level previousJobId. Inspect each model's exact override restrictions with GET /v1/models/{provider}/{model}?operation=video-edit because models like FLUX 3 Video preserve source duration and dimensions, estimate cost with POST /v1/pricing/estimate, and submit once with a persisted Idempotency-Key.
agentPrompt: |
  Walk me through a video-edit generation on OpenGen ({{ORIGIN}}):
  1. Discover models supporting video-edit via GET {{ORIGIN}}/v1/models?operation=video-edit (or MCP find_models with operation="video-edit").
  2. Inspect the exact model via GET {{ORIGIN}}/v1/models/{provider}/{model}?operation=video-edit (or MCP get_model with detail="full", e.g. id="bfl/flux-3-video" or "xai/grok-imagine-video", operation="video-edit", detail="full") to check which override fields (duration, resolution, aspectRatio, audio) are forbidden vs allowed.
  3. Upload the source MP4/WebM via POST {{ORIGIN}}/v1/assets (presigned PUT up to 100 MiB) or reuse an owned OpenGen video output via POST {{ORIGIN}}/v1/assets with source="job_output" (or pass top-level previousJobId when supported).
  4. Run POST {{ORIGIN}}/v1/pricing/estimate (or MCP estimate_cost) and wait for my confirmation of the selected route and maxCostMicros spend ceiling.
  5. Submit once with a persisted Idempotency-Key via POST {{ORIGIN}}/v1/generations or MCP generate, and follow read-only via job_get until delivered.
keywords: [video-edit API, AI video editing, FLUX 3 Video, Grok Imagine Video, OpenGen]
schemaType: HowTo
supportedOperation: video-edit
reviewedAt: 2026-12-18
mcpTopic: generation
---

OpenGen `video-edit` transforms an existing private video clip (`input.sourceVideo`) or continues a prior owned generation (`previousJobId`) with prompt-guided lighting, weather, object, or style edits. Because models and providers enforce very different override rules on video editing, inspect each model's `generationProfiles` via `GET /v1/models/{provider}/{model}?operation=video-edit` (or MCP `get_model` with `detail: "full"`)—OpenGen validates every field before admission instead of silently discarding unsupported parameters.

## 1. Check per-model `video-edit` constraints

| Model                                                                                                          | Route(s) & verification scope                                                                                                                                                                                                                                           | Required source                              | Forbidden / restricted fields on `video-edit`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [FLUX 3 Video](/bfl/flux-3-video) (`bfl/flux-3-video`)                                                         | `bfl-undisclosed/bfl-flux-3-video` (official `/v1/flux-tools/video-edit-v1`), `fal-undisclosed/bfl-flux-3-video` (fal `edit-video`), and `atlascloud-undisclosed/bfl-flux-3-video` (Atlas Cloud `edit-video`)                                                           | `sourceVideo` or `previousJobId`             | Preserves source clip length (up to 15s), dimensions (downscales >720p to 720p), and audio; `duration`, `resolution`, `aspectRatio`, and `audio` are rejected. Published list tariff: `$0.03/s` (official BFL and Atlas Cloud).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| [Grok Imagine Video](/xai/grok-imagine-video?variant=xai%2Fgrok-imagine-video) (`xai/grok-imagine-video`)      | `xai-undisclosed/xai-grok-imagine-video` (live-verified for `video-edit` at `720p`/`3s`; other durations/resolutions remain `documented`), plus documented fal, Replicate, and Atlas Cloud (`atlascloud-undisclosed/xai-grok-imagine-video`, `$0.088/input-s`) routes   | `sourceVideo` or `previousJobId`             | Preserves source clip duration, shape, and audio (`duration`, `references`, and `audio: false` are rejected; `aspectRatio` is `source` or omitted). Set `resolution` (`480p`/`720p`) only on fal. The other routes follow the source.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| [Kling 4.0](/kling/kling-4.0) (`kling/kling-4.0`)                                                              | `kling-ap-southeast-1/kling-kling-4.0`, `fal-undisclosed/kling-kling-4.0`, `runway-undisclosed/kling-kling-4.0`, and `atlascloud-undisclosed/kling-kling-4.0` (Kling AI and Runway are live-verified for `text-to-video` `720p`/`3s`; `video-edit` is `documented`)     | `sourceVideo` (all routes)                   | Native `audio` is always on and `prompt` is required across all routes. **Kling AI** accepts explicit `duration` (`3`–`30`s, required), `resolution` (`720p`/`1080p`/`4K`), `aspectRatio` (explicit or `auto`; rejects `source`), `firstFrame`, `lastFrame`, `references` (images/videos), and `watermark` (rejects `elements`). **fal** and **Atlas Cloud** accept optional `duration` (`3`–`30`s or omitted/`auto`), `resolution` (`720p`/`1080p`), `firstFrame`, `lastFrame`, `keyframes`, `references`, and `elements` (up to `7`); **Atlas Cloud** preserves source aspect ratio on `video-edit` (`aspectRatio: "source"` or `"auto"`). **Runway** preserves source clip duration (**rejects `duration`**), accepts `resolution` (`720p`/`1080p`), `aspectRatio`, and `references` (images/videos), and **rejects `elements`** and `previousJobId` (use Runway `kling/kling-4.0-flash` for explicit edit `duration`, or fal/Atlas Cloud for `elements`). |
| [Gemini Omni 1.1 / 1.2 Flash](/google/gemini-omni-1.2-flash) (`google/gemini-omni-1.1-flash`, `...-1.2-flash`) | Documented routes across Google, fal, Runway, Atlas Cloud, Pika (1.1), and Replicate (1.1)                                                                                                                                                                              | `sourceVideo` (or `previousJobId` on Google) | Native `audio` is always on. **Google** accepts `sourceVideo` or stateful `previousJobId` continuation, `resolution` (`360p`/`720p`/`1080p`/`4K`), and `duration` (`3`–`10`s on 1.1; optional `3`–`15`s on 1.2). **fal**, **Runway**, and **Atlas Cloud** require `sourceVideo` and preserve source duration (**reject `duration`**); Runway 1.2 accepts selectable `resolution` (`360p`–`4K`), whereas Runway 1.1 and Atlas Cloud (1.1/1.2) derive output resolution from the source video (**reject `resolution`**). **Pika** (1.1) requires `sourceVideo` and **rejects `duration`** while inheriting source aspect ratio and resolution. **Replicate** (1.1) requires `sourceVideo`, uses model-determined duration, and accepts `resolution` (`360p`–`4K`) and `16:9`/`9:16` `aspectRatio`.                                                                                                                                                              |
| [HappyWan](/alibaba/happy-wan) (`alibaba/happy-wan`, `alibaba/happy-wan-prime`)                                | Documented routes on Alibaba Model Studio (Singapore, Virginia), fal (standard), Pika (standard and Prime), and Atlas Cloud (standard and Prime)                                                                                                                        | `sourceVideo`                                | Preserves source clip duration (`duration` is rejected) and adaptive/source ratio (`aspectRatio`: `source` or `auto`); accepts `resolution` (`480p`/`720p`/`1080p`) and `audio`. **Alibaba Model Studio**, **fal**, and **Pika** accept up to `69` additional references (`50` images, `9` extra videos, `10` audio), whereas **Atlas Cloud** accepts up to `50` image and `10` audio references (**rejects extra video references** alongside `sourceVideo`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| [Seedance 2.6](/bytedance/seedance-2.6) (`bytedance/seedance-2.6`)                                             | Documented routes on official BytePlus ModelArk (`byteplus-modelark-ap-southeast-1/bytedance-seedance-2.6`), fal (`fal-undisclosed/bytedance-seedance-2.6`), Pika (`pika-undisclosed/bytedance-seedance-2.6`), and Runway (`runway-undisclosed/bytedance-seedance-2.6`) | `sourceVideo`                                | Preserves source clip duration (`duration` is rejected) and source/adaptive aspect ratio (`aspectRatio`: `source` or `auto`); requires `prompt`, supports switchable `audio` and up to `49` additional references (`30` images, `9` extra videos, `10` audio; no `480p` or `draft`/`draftJobId`). On **BytePlus**, `sourceVideo` is `@Video 1` and the first video reference is `@Video 2`. **BytePlus**, **fal**, and **Pika** accept selectable `resolution` (`720p`/`1080p`/`4K`; defaults to `720p`); **Runway** derives output resolution from the source video (`720p` for ≤720p sources, `1080p` for >720p sources, without `4K`) and rejects explicit `resolution`.                                                                                                                                                                                                                                                                                   |
| [Seedance 2.5](/bytedance/seedance-2.5) (`bytedance/seedance-2.5`, `bytedance/seedance-2.5-flash`)             | Documented routes on Pika (`pika-undisclosed/bytedance-seedance-2.5`, `...-flash`), Runway (`runway-undisclosed/bytedance-seedance-2.5`, `...-flash`), and Atlas Cloud (`atlascloud-undisclosed/...`, `atlascloud-us/bytedance-seedance-2.5`)                           | `sourceVideo` (or `draftJobId` on 2.5)       | Preserves source clip duration (`duration` is rejected) and source/adaptive aspect ratio (`aspectRatio`: `source` or `auto`); accepts `prompt` (required unless finalizing `draftJobId`) and `audio`. **Pika** and **Runway** accept up to `49` (`19` on Flash) additional references (`9`/`4` extra videos), whereas **Atlas Cloud** accepts `sourceVideo` plus up to `30`/`10` image and `10`/`5` audio references (**rejects extra video references** alongside `sourceVideo`). **Pika** and **Atlas Cloud** accept selectable `resolution` (`480p`/`720p`/`1080p` on 2.5; `480p`/`720p` on Flash; defaults to `720p`; `atlascloud-us` rejects `draft`/`draftJobId`); **Runway** derives output resolution from the source video (`720p` for ≤720p sources, `1080p` for >720p sources on 2.5; `720p` on Flash) and rejects explicit `resolution` except `480p` with `draft: true` or `1080p` with `draftJobId`.                                            |
| [Muse Video 2](/meta/muse-video-2) (`meta/muse-video-2`)                                                       | Documented `video-edit` routes on official Meta Model API (`meta-undisclosed/meta-muse-video-2`), fal (`fal-undisclosed/meta-muse-video-2`, `video-to-video`), and Pika (`pika-undisclosed/meta-muse-video-2`, `video-to-video`)                                        | `sourceVideo`                                | Requires explicit `duration` (`4`–`30`s integer), `720p` resolution, non-empty `prompt` referencing `@Video1` (up to `32,000` chars), always-on native `audio`, and up to `4` extra reference videos (`5` total, ≤`30`s combined), `20` reference images, and `5` reference audio clips (Pika requires an explicit `aspectRatio`). Published tariff: `$0.08/s` on Meta/fal (`$0.088/s` on Pika) for output + input video.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

```bash tab="cURL"
curl --fail-with-body \
  "{{ORIGIN}}/v1/models?operation=video-edit"

curl --fail-with-body \
  "{{ORIGIN}}/v1/models/bfl/flux-3-video?operation=video-edit"
```

```ts tab="TypeScript"
const origin = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const detail = await fetch(`${origin}/v1/models/bfl/flux-3-video?operation=video-edit`).then((r) =>
  r.json(),
);
console.log(detail.model.generationProfiles[0].commonArguments);
```

```python tab="Python"
import os
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
with httpx.Client(timeout=30.0) as client:
    detail = client.get(
        f"{origin}/v1/models/bfl/flux-3-video",
        params={"operation": "video-edit"},
    ).raise_for_status().json()
    print(detail["model"]["generationProfiles"][0]["commonArguments"])
```

```json tab="MCP"
{
  "tool": "get_model",
  "arguments": {
    "id": "bfl/flux-3-video",
    "operation": "video-edit",
    "detail": "full"
  }
}
```

```bash tab="CLI"
opengen catalog search --operation video-edit
opengen catalog get bfl/flux-3-video
opengen pricing --model bfl/flux-3-video --operation video-edit
```

## 2. Upload a private MP4/WebM or reuse a prior OpenGen video output

For local video clips (up to **100 MiB** MP4 or WebM), use the presigned single-PUT flow (`POST /v1/assets` -> storage `PUT` -> `POST /v1/assets/complete`). If the clip was generated by an earlier OpenGen job in the same workspace, skip re-uploading completely and copy it server-side with `source: "job_output"`:

```bash tab="cURL"
# Reuse a completed OpenGen video output as an independent ready input asset
curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/assets" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: reuse-vid-$(uuidgen | tr '[:upper:]' '[:lower:]')" \
  --data '{
    "source": "job_output",
    "sourceJobId": "550e8400-e29b-41d4-a716-446655440000",
    "outputIndex": 0
  }'
```

```ts tab="TypeScript"
import { randomUUID } from 'node:crypto';

const origin = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const auth = {
  Authorization: `Bearer ${process.env.OPENGEN_API_KEY}`,
  'Content-Type': 'application/json',
};

const reused = await fetch(`${origin}/v1/assets`, {
  method: 'POST',
  headers: { ...auth, 'Idempotency-Key': `reuse-vid-${randomUUID()}` },
  body: JSON.stringify({
    source: 'job_output',
    sourceJobId: '550e8400-e29b-41d4-a716-446655440000',
    outputIndex: 0,
  }),
}).then((r) => r.json());
console.log(reused.assetKey, reused.state);
```

```python tab="Python"
import os
import uuid
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
auth = {"Authorization": f"Bearer {os.environ['OPENGEN_API_KEY']}"}

with httpx.Client(timeout=60.0) as client:
    reused = client.post(
        f"{origin}/v1/assets",
        headers={**auth, "Idempotency-Key": f"reuse-vid-{uuid.uuid4()}"},
        json={
            "source": "job_output",
            "sourceJobId": "550e8400-e29b-41d4-a716-446655440000",
            "outputIndex": 0,
        },
    ).raise_for_status().json()
    print(reused["assetKey"], reused["state"])
```

```json tab="MCP"
{
  "tool": "upload_asset",
  "arguments": {
    "source": "job_output",
    "sourceJobId": "550e8400-e29b-41d4-a716-446655440000",
    "outputIndex": 0,
    "idempotencyKey": "reuse-vid-001"
  }
}
```

```bash tab="CLI"
# For a local clip up to 100 MiB:
opengen upload /absolute/path/source-clip.mp4 --media-type video/mp4
```

## 3. Estimate route eligibility before submitting

Notice that `bfl/flux-3-video` on `video-edit` accepts only `prompt` and `sourceVideo` (plus optional `count`).

> [!NOTE]
> Managed `video-edit` requests reserve a conservative upper bound based on the route's duration cap and tighten the hold automatically at submission when the uploaded MP4/WebM `sourceVideo` exposes a verified container duration, then settle against authoritative provider billing when available (for example, DashScope durations, xAI ticks, or fal billing events when `FAL_BILLING_KEY` is configured — releasing any unused hold) or against the bounded listed quote on verified delivery when per-job provider billing is unavailable. Switch `"billing"` to `"byok"` to bill your connected provider account directly.

```bash tab="cURL"
set -eu
umask 077
if [ -e video-edit-submission.key ]; then
  echo "Existing video-edit-submission.key found; recover read-only via GET /v1/generations/lookup before replacing video-edit-request.json." >&2
  exit 1
fi
rm -f video-edit-request.json
cat <<'JSON' > video-edit-request.json
{
  "modelId": "bfl/flux-3-video",
  "operation": "video-edit",
  "input": {
    "prompt": "Change the overcast sky to warm golden-hour sunlight and add gentle reflections on the wet pavement.",
    "sourceVideo": {
      "assetKey": "inputs/YOUR_WORKSPACE/RETURNED_VIDEO_UUID.mp4"
    }
  },
  "routeId": "fal-undisclosed/bfl-flux-3-video",
  "billing": "managed"
}
JSON
chmod 600 video-edit-request.json

# Dry-run estimate only (review selectedRouteId and workspaceEligibility before submitting)
curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/pricing/estimate" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  --data @video-edit-request.json
```

```json tab="MCP"
{
  "tool": "estimate_cost",
  "arguments": {
    "modelId": "bfl/flux-3-video",
    "operation": "video-edit",
    "input": {
      "prompt": "Change the overcast sky to warm golden-hour sunlight and add gentle reflections on the wet pavement.",
      "sourceVideo": {
        "assetKey": "inputs/YOUR_WORKSPACE/RETURNED_VIDEO_UUID.mp4"
      }
    },
    "routeId": "fal-undisclosed/bfl-flux-3-video",
    "billing": "managed"
  }
}
```

```bash tab="CLI"
opengen pricing estimate --input video-edit-request.json
```

### Submit once after reviewing the estimate

Run this step only after reviewing the estimate output above and confirming `selectedRouteId`, `workspaceEligibility`, and your spend ceiling.

```bash tab="cURL"
set -eu
umask 077
if [ -e video-edit-submission.key ]; then
  echo "Existing video-edit-submission.key found; recover read-only via GET /v1/generations/lookup before creating a new submission." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="vedit-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > video-edit-submission.key)

curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/generations" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $IDEMPOTENCY_KEY" \
  --data @video-edit-request.json > video-edit-receipt.json
```

```ts tab="TypeScript"
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const editVideoPayload = {
  modelId: 'bfl/flux-3-video',
  operation: 'video-edit',
  input: {
    prompt:
      'Change the overcast sky to warm golden-hour sunlight and add gentle reflections on the wet pavement.',
    sourceVideo: { assetKey: reused.assetKey },
  },
  routeId: 'fal-undisclosed/bfl-flux-3-video',
  billing: 'managed',
} as const;

const estRes = await fetch(`${origin}/v1/pricing/estimate`, {
  method: 'POST',
  headers: auth,
  body: JSON.stringify(editVideoPayload),
});
if (!estRes.ok) throw new Error(`Estimate failed (${estRes.status}): ${await estRes.text()}`);
const estimate = await estRes.json();
console.log('Review estimate before submitting:', estimate);

const eligibility = estimate.workspaceEligibility;
const canSubmit = Boolean(
  estimate.selectedRouteId &&
  eligibility?.policyAllowed === true &&
  eligibility.hasActiveBillingHold === false &&
  eligibility.executableCandidateCount > 0 &&
  (eligibility.billingMode === 'byok' || eligibility.sufficientBalance === true) &&
  Array.isArray(eligibility.blockers) &&
  eligibility.blockers.length === 0,
);
if (canSubmit && process.env.CONFIRM_SUBMIT === '1') {
  const idempotencyKey = `vedit-${randomUUID()}`;
  await writeFile(
    'video-edit-submission.json',
    JSON.stringify({ idempotencyKey, payload: editVideoPayload }, null, 2),
    { mode: 0o600, flag: 'wx' },
  );
  const genRes = await fetch(`${origin}/v1/generations`, {
    method: 'POST',
    headers: { ...auth, 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(editVideoPayload),
  });
  if (!genRes.ok) throw new Error(`Generation failed (${genRes.status}): ${await genRes.text()}`);
  const job = await genRes.json();
  console.log(job.id, job.status);
}
```

```python tab="Python"
import json
import os
import uuid

edit_video_payload = {
    "modelId": "bfl/flux-3-video",
    "operation": "video-edit",
    "input": {
        "prompt": "Change the overcast sky to warm golden-hour sunlight and add gentle reflections on the wet pavement.",
        "sourceVideo": {"assetKey": reused["assetKey"]},
    },
    "routeId": "fal-undisclosed/bfl-flux-3-video",
    "billing": "managed",
}

with httpx.Client(timeout=45.0) as client:
    estimate = client.post(
        f"{origin}/v1/pricing/estimate",
        headers=auth,
        json=edit_video_payload,
    ).raise_for_status().json()
    print("Review estimate before submitting:", estimate)

    eligibility = estimate.get("workspaceEligibility") or {}
    can_submit = (
        bool(estimate.get("selectedRouteId"))
        and eligibility.get("policyAllowed") is True
        and eligibility.get("hasActiveBillingHold") is False
        and eligibility.get("executableCandidateCount", 0) > 0
        and (eligibility.get("billingMode") == "byok" or eligibility.get("sufficientBalance") is True)
        and eligibility.get("blockers") == []
    )
    if can_submit and os.environ.get("CONFIRM_SUBMIT") == "1":
        idempotency_key = f"vedit-{uuid.uuid4()}"
        fd = os.open("video-edit-submission.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump({"idempotencyKey": idempotency_key, "payload": edit_video_payload}, handle, indent=2)
        job = client.post(
            f"{origin}/v1/generations",
            headers={**auth, "Idempotency-Key": idempotency_key},
            json=edit_video_payload,
        ).raise_for_status().json()
        print(job["id"], job["status"])
```

```json tab="MCP"
{
  "tool": "generate",
  "arguments": {
    "idempotencyKey": "vedit-example-001",
    "modelId": "bfl/flux-3-video",
    "operation": "video-edit",
    "input": {
      "prompt": "Change the overcast sky to warm golden-hour sunlight and add gentle reflections on the wet pavement.",
      "sourceVideo": {
        "assetKey": "inputs/YOUR_WORKSPACE/RETURNED_VIDEO_UUID.mp4"
      }
    },
    "routeId": "fal-undisclosed/bfl-flux-3-video",
    "billing": "managed"
  }
}
```

```bash tab="CLI"
set -eu
umask 077
if [ -e video-edit-submission.key ]; then
  echo "Existing video-edit-submission.key found; run 'opengen job recover --idempotency-key \"\$(cat video-edit-submission.key)\"' before creating a new submission." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="vedit-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > video-edit-submission.key)
opengen generate --input video-edit-request.json --idempotency-key "$IDEMPOTENCY_KEY" > video-edit-receipt.json
```

### Editing with Grok Imagine Video

[Grok Imagine Video](/xai/grok-imagine-video?variant=xai%2Fgrok-imagine-video) (`xai/grok-imagine-video`) takes one clip and a prompt. On the xAI route, the result keeps the length, shape, sound, and size of the source, up to `720p`, so leave out `duration` and `resolution`. This model takes no `references` when it edits. To guide an edit with reference images, choose [Seedance 2.6](/bytedance/seedance-2.6), [Kling 4.0](/kling/kling-4.0), or [HappyWan](/alibaba/happy-wan).

```json
{
  "modelId": "xai/grok-imagine-video",
  "operation": "video-edit",
  "input": {
    "prompt": "Change the jacket in the clip to an emerald wool coat.",
    "sourceVideo": {
      "assetKey": "inputs/YOUR_WORKSPACE/RETURNED_VIDEO_UUID.mp4"
    },
    "aspectRatio": "source"
  },
  "routeId": "xai-undisclosed/xai-grok-imagine-video",
  "billing": "managed"
}
```

## 4. Poll and verify delivered output

Poll `GET /v1/generations/{id}/status?waitMs=25000` (or MCP `job_get`) until `deliveryStatus: "available"`, then download privately via `GET /v1/generations/{id}`. Recover any interrupted submission read-only via `GET /v1/generations/lookup?idempotencyKey=$IDEMPOTENCY_KEY`.

## Next steps

- Need to add new footage to the end of a clip instead of editing existing frames? See [Video Extension](/docs/guides/video-extend).
- Learn how input pins protect tombstoned source videos during active jobs in [Owned Assets](/docs/assets).
