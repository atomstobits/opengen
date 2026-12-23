---
slug: video-extend
path: /docs/guides/video-extend
section: guides
order: 9
title: Video Extension API — Continuation & Caps | OpenGen
h1: Extend video clips and continue owned jobs
description: Extend existing private videos using input.sourceVideo or stateful previousJobId continuation on FLUX 3 Video, Gemini Omni 1.2, and Seedance.
summary: OpenGen video-extend continues an existing clip across ten video models using either an uploaded or reused input.sourceVideo asset or a stateful top-level previousJobId continuation pinned to the original model and deployment. Inspect route-specific duration caps via GET /v1/models/{provider}/{model}?operation=video-extend, verify spend with POST /v1/pricing/estimate, and submit once with a persisted Idempotency-Key while keeping all outputs workspace-private.
agentPrompt: |
  Walk me through a video-extend generation on OpenGen ({{ORIGIN}}):
  1. Discover models supporting video-extend via GET {{ORIGIN}}/v1/models?operation=video-extend (or MCP find_models with operation="video-extend").
  2. Inspect the exact model via GET {{ORIGIN}}/v1/models/{provider}/{model}?operation=video-extend (or MCP get_model with detail="full", e.g. id="bfl/flux-3-video" or "google/gemini-omni-1.2-flash", operation="video-extend", detail="full") to verify route-specific extension duration bounds and field restrictions.
  3. Either upload/reuse a private source clip via POST {{ORIGIN}}/v1/assets (placed in input.sourceVideo) or pass top-level previousJobId for an owned continuation pinned to the original deployment.
  4. Run POST {{ORIGIN}}/v1/pricing/estimate (or MCP estimate_cost) and wait for my confirmation of the selected route and maxCostMicros spend cap.
  5. Submit once with a persisted Idempotency-Key via POST {{ORIGIN}}/v1/generations or MCP generate, then follow via job_get until delivered.
keywords:
  - video-extend API
  - video continuation
  - FLUX 3 Video
  - Gemini Omni 1.2
  - OpenGen
  - longer video
schemaType: HowTo
supportedOperation: video-extend
reviewedAt: 2026-12-18
mcpTopic: generation
---

OpenGen `video-extend` lengthens an existing shot using either a workspace-private source clip (`input.sourceVideo`) or a stateful top-level `previousJobId` continuation. Every model enforces its own `generationProfiles` extension duration window and parameter rules before billing admission—inspect them via `GET /v1/models/{provider}/{model}?operation=video-extend` (or MCP `get_model` with `detail: "full"`).

## 1. Choose an extension model and inspect route duration caps

| Model                                                                                                          | Extension duration                                               | Key constraints on `video-extend`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [FLUX 3 Video](/bfl/flux-3-video) (`bfl/flux-3-video`)                                                         | `5`–`15`s on official BFL (`5`–`20`s on Atlas Cloud)             | Active official route `bfl-undisclosed/bfl-flux-3-video` (live-verified for `text-to-video` at `720p`/`5s`; `video-extend` remains `documented`; official tariff `$0.21/s` 720p, `$0.27/s` 1080p, `$0.31/s` 1440p, `$0.45/s` 2160p) plus documented Atlas Cloud route (`atlascloud-undisclosed/bfl-flux-3-video`, `$0.451/s` 720p, `$0.583/s` 1080p, explicit integer `5`–`20`s).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| [Grok Imagine Video](/xai/grok-imagine-video?variant=xai%2Fgrok-imagine-video) (`xai/grok-imagine-video`)      | `1`–`15`s (`2`–`10`s on fal, Replicate, and Atlas Cloud)         | Active official route `xai-undisclosed/xai-grok-imagine-video` (live-verified for `video-edit` at `720p`/`3s`; `video-extend` remains `documented`) plus documented `fal`, `Replicate`, and `Atlas Cloud` (`$0.077/output-s + $0.011/input-s`, `720p` cap) routes. Preserves source resolution (`input.resolution` is rejected on `video-extend`, except Atlas Cloud's `720p` cap) and source aspect ratio on Atlas Cloud; Replicate bills the complete stitched output (`source + extension`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| [Gemini Omni 1.1 / 1.2 Flash](/google/gemini-omni-1.2-flash) (`google/gemini-omni-1.1-flash`, `...-1.2-flash`) | `3`–`10`s per extension call (`3`–`10`s or `"auto"` on Runway)   | Native `audio` is always on. **Google** supports stateful `previousJobId` continuation pinned to the originating deployment and model version; **fal** (1.2), **Runway** (1.1/1.2), and **Atlas Cloud** (1.1/1.2) require explicit `sourceVideo`. Runway 1.2 and Atlas Cloud accept selectable `resolution`, whereas Runway 1.1 derives source-framed output resolution from `sourceVideo` (**rejects `resolution`**).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| [Seedance 2.6](/bytedance/seedance-2.6) (`bytedance/seedance-2.6`)                                             | `4`–`30`s on Pika (`4`–`30`s or `"auto"` on BytePlus/fal/Runway) | Documented on official BytePlus ModelArk (`byteplus-modelark-ap-southeast-1/bytedance-seedance-2.6`), fal (`fal-undisclosed/bytedance-seedance-2.6`), Pika (`pika-undisclosed/bytedance-seedance-2.6`), and Runway (`runway-undisclosed/bytedance-seedance-2.6`); requires `sourceVideo` and `prompt`, supports `aspectRatio: "source"` or `"auto"`, switchable audio, and up to `49` extra references (`30` images, `9` extra videos, `10` audio; no `480p` or `draft`/`draftJobId`). **BytePlus**, **fal**, and **Pika** accept selectable `resolution` (`720p`/`1080p`/`4K`; defaults to `720p`); **Runway** derives output resolution from the source video (`720p` for ≤720p sources, `1080p` for >720p sources, without `4K`) and rejects explicit `resolution`.                                                                                                                                                                                                                                                                                                                                    |
| [Seedance 2.5](/bytedance/seedance-2.5) (`bytedance/seedance-2.5`, `bytedance/seedance-2.5-flash`)             | `4`–`30`s on Pika (`4`–`30`s or `"auto"` on Runway/Atlas Cloud)  | Documented on Pika (`pika-undisclosed/bytedance-seedance-2.5`, `...-flash`), Runway (`runway-undisclosed/bytedance-seedance-2.5`, `...-flash`), and Atlas Cloud (`atlascloud-undisclosed/...`, `atlascloud-us/bytedance-seedance-2.5`); requires `sourceVideo` and `prompt` (unless finalizing an owned `draftJobId` on 2.5), supports `aspectRatio: "source"` or `"auto"`, and switchable audio. **Pika** and **Runway** accept up to `49` (`19` on Flash) extra references (`9`/`4` extra videos), whereas **Atlas Cloud** accepts `sourceVideo` plus up to `30`/`10` image and `10`/`5` audio references (**rejects extra video references** alongside `sourceVideo`). **Pika** and **Atlas Cloud** accept selectable `resolution` (`480p`/`720p`/`1080p` on 2.5; `480p`/`720p` on Flash; defaults to `720p`; `atlascloud-us` rejects `draft`/`draftJobId`); **Runway** derives output resolution from the source video (`720p` for ≤720p sources, `1080p` for >720p sources on 2.5; `720p` on Flash) and rejects explicit `resolution` except `480p` with `draft: true` or `1080p` with `draftJobId`. |
| [HappyWan](/alibaba/happy-wan) (`alibaba/happy-wan`, `alibaba/happy-wan-prime`)                                | `2`–`45`s (or `"auto"`)                                          | Documented across Singapore and Virginia Alibaba Model Studio deployments plus fal (standard), Pika (standard and Prime), and Atlas Cloud (standard and Prime); requires `sourceVideo`, `aspectRatio: "source"` or `"auto"`, supports `480p`/`720p`/`1080p`, and switchable audio. **Alibaba Model Studio**, **fal**, and **Pika** accept up to `69` extra multimodal references (`50` images, `9` videos, `10` audio), whereas **Atlas Cloud** `video-extend` takes `sourceVideo` only (**rejects `references`**).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| [Muse Video 2](/meta/muse-video-2) (`meta/muse-video-2`)                                                       | `4`–`30`s integer                                                | Documented `video-extend` on official Meta Model API (`meta-undisclosed/meta-muse-video-2`, `previous_video`), fal (`fal-undisclosed/meta-muse-video-2`, `continue-video`), and Pika (`pika-undisclosed/meta-muse-video-2`, `video-extension`); requires `sourceVideo` (≥`4`s; ≤`30`s processed), `720p` resolution, always-on native audio, and optional reference images (up to `20`) and audio clips (up to `5`; extra video references supported on Meta only; Pika requires an explicit `aspectRatio`). Published tariff: `$0.08/s` on Meta/fal (`$0.088/s` on Pika) for new clip + input video.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

```bash tab="cURL"
curl --fail-with-body \
  "{{ORIGIN}}/v1/models?operation=video-extend"

curl --fail-with-body \
  "{{ORIGIN}}/v1/models/bfl/flux-3-video?operation=video-extend"
```

```ts tab="TypeScript"
const origin = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const detail = await fetch(`${origin}/v1/models/bfl/flux-3-video?operation=video-extend`).then(
  (r) => r.json(),
);
console.log(detail.pricing);
```

```python tab="Python"
import os
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
with httpx.Client(timeout=30.0) as client:
    detail = client.get(
        f"{origin}/v1/models/bfl/flux-3-video",
        params={"operation": "video-extend"},
    ).raise_for_status().json()
    print(detail["pricing"])
```

```json tab="MCP"
{
  "tool": "get_model",
  "arguments": {
    "id": "bfl/flux-3-video",
    "operation": "video-extend",
    "detail": "full"
  }
}
```

```bash tab="CLI"
opengen catalog search --operation video-extend
opengen catalog get bfl/flux-3-video
opengen pricing --model bfl/flux-3-video --operation video-extend
```

## 2. Provide `input.sourceVideo` (upload or reuse an owned output)

Upload a local MP4/WebM clip (up to `100 MiB` via presigned single-PUT + `POST /v1/assets/complete`) or promote an existing OpenGen job output into a ready workspace input with `{ "source": "job_output", "sourceJobId": "<job-uuid>", "outputIndex": 0 }`:

```bash tab="cURL"
curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/assets" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: extend-src-$(uuidgen | tr '[:upper:]' '[:lower:]')" \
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

const sourceAsset = await fetch(`${origin}/v1/assets`, {
  method: 'POST',
  headers: { ...auth, 'Idempotency-Key': `extend-src-${randomUUID()}` },
  body: JSON.stringify({
    source: 'job_output',
    sourceJobId: '550e8400-e29b-41d4-a716-446655440000',
    outputIndex: 0,
  }),
}).then((r) => r.json());
console.log(sourceAsset.assetKey, sourceAsset.state);
```

```python tab="Python"
import os
import uuid
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
auth = {"Authorization": f"Bearer {os.environ['OPENGEN_API_KEY']}"}

with httpx.Client(timeout=60.0) as client:
    source_asset = client.post(
        f"{origin}/v1/assets",
        headers={**auth, "Idempotency-Key": f"extend-src-{uuid.uuid4()}"},
        json={
            "source": "job_output",
            "sourceJobId": "550e8400-e29b-41d4-a716-446655440000",
            "outputIndex": 0,
        },
    ).raise_for_status().json()
    print(source_asset["assetKey"], source_asset["state"])
```

```json tab="MCP"
{
  "tool": "upload_asset",
  "arguments": {
    "source": "job_output",
    "sourceJobId": "550e8400-e29b-41d4-a716-446655440000",
    "outputIndex": 0,
    "idempotencyKey": "extend-src-001"
  }
}
```

```bash tab="CLI"
opengen upload /absolute/path/clip-to-extend.mp4 --media-type video/mp4
```

## 3. Estimate route eligibility before submitting

Run `POST /v1/pricing/estimate` first to confirm route and duration eligibility before submitting.

> [!NOTE]
> Managed `video-extend` requests reserve a conservative upper bound covering the requested extension duration (and any source-video input billing, tightened automatically on input-duration-billed routes when uploaded clips expose verified container duration), then settle against authoritative provider billing when available (releasing any unused hold) or against the bounded listed quote on verified delivery when per-job provider billing is unavailable. Switch `"billing"` to `"byok"` to bill your connected provider account directly.

```bash tab="cURL"
set -eu
umask 077
if [ -e video-extend-submission.key ]; then
  echo "Existing video-extend-submission.key found; recover read-only via GET /v1/generations/lookup before replacing video-extend-request.json." >&2
  exit 1
fi
rm -f video-extend-request.json
cat <<'JSON' > video-extend-request.json
{
  "modelId": "bfl/flux-3-video",
  "operation": "video-extend",
  "input": {
    "prompt": "Continue the tracking shot smoothly past the lighthouse as evening clouds drift across the horizon.",
    "sourceVideo": {
      "assetKey": "inputs/YOUR_WORKSPACE/RETURNED_VIDEO_UUID.mp4"
    },
    "duration": 5,
    "resolution": "720p",
    "aspectRatio": "source",
    "audio": true
  },
  "routeId": "bfl-undisclosed/bfl-flux-3-video",
  "billing": "managed"
}
JSON
chmod 600 video-extend-request.json

# Dry-run estimate only (review selectedRouteId and workspaceEligibility before submitting)
curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/pricing/estimate" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  --data @video-extend-request.json
```

```json tab="MCP"
{
  "tool": "estimate_cost",
  "arguments": {
    "modelId": "bfl/flux-3-video",
    "operation": "video-extend",
    "input": {
      "prompt": "Continue the tracking shot smoothly past the lighthouse as evening clouds drift across the horizon.",
      "sourceVideo": {
        "assetKey": "inputs/YOUR_WORKSPACE/RETURNED_VIDEO_UUID.mp4"
      },
      "duration": 5,
      "resolution": "720p",
      "aspectRatio": "source",
      "audio": true
    },
    "routeId": "bfl-undisclosed/bfl-flux-3-video",
    "billing": "managed"
  }
}
```

```bash tab="CLI"
opengen pricing estimate --input video-extend-request.json
```

### Submit once after reviewing the estimate

Run this step only after reviewing the estimate output above and confirming `selectedRouteId`, `workspaceEligibility`, and your spend ceiling.

```bash tab="cURL"
set -eu
umask 077
if [ -e video-extend-submission.key ]; then
  echo "Existing video-extend-submission.key found; recover read-only via GET /v1/generations/lookup before creating a new submission." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="vext-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > video-extend-submission.key)

curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/generations" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $IDEMPOTENCY_KEY" \
  --data @video-extend-request.json > video-extend-receipt.json
```

```ts tab="TypeScript"
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const extendPayload = {
  modelId: 'bfl/flux-3-video',
  operation: 'video-extend',
  input: {
    prompt:
      'Continue the tracking shot smoothly past the lighthouse as evening clouds drift across the horizon.',
    sourceVideo: { assetKey: sourceAsset.assetKey },
    duration: 5,
    resolution: '720p',
    aspectRatio: 'source',
    audio: true,
  },
  routeId: 'bfl-undisclosed/bfl-flux-3-video',
  billing: 'managed',
} as const;

const estRes = await fetch(`${origin}/v1/pricing/estimate`, {
  method: 'POST',
  headers: auth,
  body: JSON.stringify(extendPayload),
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
  const idempotencyKey = `vext-${randomUUID()}`;
  await writeFile(
    'video-extend-submission.json',
    JSON.stringify({ idempotencyKey, payload: extendPayload }, null, 2),
    { mode: 0o600, flag: 'wx' },
  );
  const genRes = await fetch(`${origin}/v1/generations`, {
    method: 'POST',
    headers: { ...auth, 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(extendPayload),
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

extend_payload = {
    "modelId": "bfl/flux-3-video",
    "operation": "video-extend",
    "input": {
        "prompt": "Continue the tracking shot smoothly past the lighthouse as evening clouds drift across the horizon.",
        "sourceVideo": {"assetKey": source_asset["assetKey"]},
        "duration": 5,
        "resolution": "720p",
        "aspectRatio": "source",
        "audio": True,
    },
    "routeId": "bfl-undisclosed/bfl-flux-3-video",
    "billing": "managed",
}

with httpx.Client(timeout=45.0) as client:
    estimate = client.post(
        f"{origin}/v1/pricing/estimate",
        headers=auth,
        json=extend_payload,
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
        idempotency_key = f"vext-{uuid.uuid4()}"
        fd = os.open("video-extend-submission.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump({"idempotencyKey": idempotency_key, "payload": extend_payload}, handle, indent=2)
        job = client.post(
            f"{origin}/v1/generations",
            headers={**auth, "Idempotency-Key": idempotency_key},
            json=extend_payload,
        ).raise_for_status().json()
        print(job["id"], job["status"])
```

```json tab="MCP"
{
  "tool": "generate",
  "arguments": {
    "idempotencyKey": "vext-example-001",
    "modelId": "bfl/flux-3-video",
    "operation": "video-extend",
    "input": {
      "prompt": "Continue the tracking shot smoothly past the lighthouse as evening clouds drift across the horizon.",
      "sourceVideo": {
        "assetKey": "inputs/YOUR_WORKSPACE/RETURNED_VIDEO_UUID.mp4"
      },
      "duration": 5,
      "resolution": "720p",
      "aspectRatio": "source",
      "audio": true
    },
    "routeId": "bfl-undisclosed/bfl-flux-3-video",
    "billing": "managed"
  }
}
```

```bash tab="CLI"
set -eu
umask 077
if [ -e video-extend-submission.key ]; then
  echo "Existing video-extend-submission.key found; run 'opengen job recover --idempotency-key \"\$(cat video-extend-submission.key)\"' before creating a new submission." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="vext-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > video-extend-submission.key)
opengen generate --input video-extend-request.json --idempotency-key "$IDEMPOTENCY_KEY" > video-extend-receipt.json
```

### Stateful continuation with top-level `previousJobId`

On stateful continuation models such as [Gemini Omni 1.2 Flash](/google/gemini-omni-1.2-flash) (`google/gemini-omni-1.2-flash`), you can omit `input.sourceVideo` and pass top-level `previousJobId` instead. OpenGen verifies workspace ownership and pins the continuation to the original model version and deployment:

```json
{
  "modelId": "google/gemini-omni-1.2-flash",
  "operation": "video-extend",
  "previousJobId": "550e8400-e29b-41d4-a716-446655440000",
  "input": {
    "prompt": "Keep the camera gliding through the archway as lantern light warms the courtyard.",
    "duration": 5,
    "resolution": "720p",
    "aspectRatio": "source"
  },
  "routeId": "google-undisclosed/google-gemini-omni-1.2-flash",
  "billing": "managed"
}
```

> [!NOTE]
> `google/gemini-omni-1.2-flash` caps `video-extend` duration at `3`–`10` seconds per call (even though `text-to-video` allows up to `15` seconds). Submitting `duration > 10` is rejected with `400 invalid_generation`.

## 4. Follow progress and retrieve privately

Poll `GET /v1/generations/{id}/status?waitMs=25000` (or `GET /v1/generations/{id}/events` / MCP `job_get`) until `deliveryStatus: "available"`, then fetch fresh signed output links via `GET /v1/generations/{id}`.

## Next steps

- Need to restyle an existing clip rather than lengthen it? See [Video Editing](/docs/guides/video-edit).
- Deliver video completion events to your Next.js backend via [Next.js Webhook Verification](/docs/guides/webhooks-nextjs).
