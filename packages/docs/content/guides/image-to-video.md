---
slug: image-to-video
path: /docs/guides/image-to-video
section: guides
order: 6
title: Image-to-Video API — Frame Controls & Schemas | OpenGen
h1: Animate an owned image into video
description: Upload a private first frame to OpenGen, inspect Seedance 2.5 or Wan 3.0 frame limits, cap spend, submit safely, and recover jobs read-only.
summary: OpenGen image-to-video animates workspace-private start and optional end frames across supported video models without publishing your source media. Upload your image through POST /v1/assets until state is ready, place its assetKey in input.firstFrame, run POST /v1/pricing/estimate to verify route capabilities and cost, submit once with a persisted Idempotency-Key, and resume or recover read-only until private video delivery is available.
agentPrompt: |
  Walk me through an image-to-video generation on OpenGen ({{ORIGIN}}):
  1. Discover image-to-video models with GET {{ORIGIN}}/v1/models?operation=image-to-video&inputRole=firstFrame (or MCP find_models with operation="image-to-video", inputRole="firstFrame").
  2. Inspect the exact chosen model via GET {{ORIGIN}}/v1/models/{provider}/{model}?operation=image-to-video (or MCP get_model with detail="full", e.g. id="bytedance/seedance-2.5", operation="image-to-video", detail="full") to verify supported resolutions, duration bounds, firstFrame/lastFrame support, regional routes, and published pricing.
  3. Upload the user's private image via POST {{ORIGIN}}/v1/assets (or MCP upload_asset / upload_attachment) and require state="ready" before placing its assetKey in input.firstFrame.
  4. Run POST {{ORIGIN}}/v1/pricing/estimate (or MCP estimate_cost) and wait for my confirmation of the selected route, billing payer, and maxCostMicros spend cap.
  5. Persist a unique Idempotency-Key and submit once via POST {{ORIGIN}}/v1/generations or MCP generate, then follow via job_get(id, afterRevision, waitMs=40000) without ever resubmitting under a new key.
keywords:
  - image-to-video API
  - Seedance 2.5
  - Wan 3.0
  - firstFrame video
  - OpenGen
  - photo to video
  - animate a photo
  - start and end
schemaType: HowTo
supportedOperation: image-to-video
reviewedAt: 2026-12-18
mcpTopic: generation
---

OpenGen `image-to-video` animates an owned start frame (and optional end frame or keyframes on supported models) while keeping both input media and generated clips private to your workspace.

## Prerequisites

- An OpenGen credential with `read` and `generate` scopes (`OPENGEN_API_KEY`, OAuth MCP at [`/mcp`]({{ORIGIN}}/mcp), or `@opengen-dev/cli` browser login via `opengen login && opengen doctor`).
- A valid PNG, JPEG, or WebP image you own or have permission to animate (up to `4 MiB` for single-step multipart upload or up to `100 MiB` via presigned single-PUT).

## 1. Inspect the exact model, frame roles, and routes

Frame controls, duration bounds, audio policies, and model-specific fields vary by model and route. Inspect `generationProfiles` via `GET /v1/models/{provider}/{model}?operation=image-to-video` (or MCP `get_model` with `detail: "full"`) before uploading:

- [Seedance 2.6](/bytedance/seedance-2.6) (`bytedance/seedance-2.6`): documented across BytePlus ModelArk Singapore, fal, Pika, and Runway; `firstFrame` and optional `lastFrame`, `720p`/`1080p`/`4K`, `4`–`30` seconds (or `"auto"`). **BytePlus**, **fal**, **Pika**, and **Runway** preserve source framing (`aspectRatio: "source"`, plus `"auto"` on Pika; native BytePlus prohibits mixing strict frames with `references`).
- [Seedance 2.5](/bytedance/seedance-2.5) (`bytedance/seedance-2.5`): `firstFrame` and optional `lastFrame`, `480p`/`720p`/`1080p`, `4`–`30` seconds (or `"auto"`). BytePlus, fal, Pika, Replicate, Atlas Cloud, and Runway support `aspectRatio: "source"` (native BytePlus prohibits mixing strict frames with `references`).
- [HappyWan](/alibaba/happy-wan) (`alibaba/happy-wan` and `alibaba/happy-wan-prime`): supports `firstFrame`, `lastFrame`-only, or both (`2`–`45` seconds or `"auto"`, `480p`/`720p`/`1080p`) across Singapore and Virginia Alibaba Model Studio deployments plus fal (standard) and Pika (standard and Prime); `image-to-video` remains `documented` across all 7 routes (hosted live verification currently covers `480p` `2s` `text-to-video` on all 7 routes across Alibaba Singapore & Virginia, fal standard, and Pika standard & Prime).
- [Wan 3.0](/alibaba/wan-3.0) (`alibaba/wan-3.0`): Singapore route `alibaba/ap-southeast-1/wan-3.0` is live-verified for `image-to-video` at `480p` / `2s` (higher resolutions and longer durations remain documented), supporting `480p`/`720p`/`1080p`, `2`–`30` seconds, `firstFrame` + optional `lastFrame`.
- [Kling 4.5](/kling/kling-4.5) (`kling/kling-4.5-preview`): documented across official Kling AI Singapore, fal, Pika, Runway, and Replicate (`480p` and `1080p`, `3`–`45`s, always-on native audio, `aspectRatio: "source"`, `firstFrame` + optional `lastFrame`, with standalone `lastFrame` and optional prompts on fal, Pika, and Runway, where fal and Runway need a prompt when `lastFrame` is sent; `480p` Draft Mode and 14-day `draftJobId` 1080p finalization on Kling AI, fal, Pika, and Runway, while Replicate supports direct `480p`/`1080p` generation without `draft: true` or `draftJobId`).
- [Kling 4.0](/kling/kling-4.0) (`kling/kling-4.0`): active official adapter on `kling-ap-southeast-1/kling-kling-4.0` (live-verified for `text-to-video` at `720p` / `3s`; `image-to-video` remains `documented`), supporting `firstFrame`, `lastFrame`, and up to 10 combined `keyframes` + reference images. `keyframes` run on fal, Pika, Replicate and Atlas Cloud, and are placed in order between the first and last frame. Leave out `at`, and send the start and the end as `firstFrame` and `lastFrame`.

```bash tab="cURL"
curl --fail-with-body \
  "{{ORIGIN}}/v1/models?operation=image-to-video&inputRole=firstFrame"

curl --fail-with-body \
  "{{ORIGIN}}/v1/models/bytedance/seedance-2.5?operation=image-to-video"
```

```ts tab="TypeScript"
const origin = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const detail = await fetch(
  `${origin}/v1/models/bytedance/seedance-2.5?operation=image-to-video`,
).then((r) => r.json());
console.log(detail.model.generationProfiles[0].capabilities.frames, detail.routes.length);
```

```python tab="Python"
import os
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
with httpx.Client(timeout=30.0) as client:
    detail = client.get(
        f"{origin}/v1/models/bytedance/seedance-2.5",
        params={"operation": "image-to-video"},
    ).raise_for_status().json()
    print(detail["model"]["generationProfiles"][0]["capabilities"]["frames"])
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
opengen catalog search --operation image-to-video --input-role firstFrame --modality video
opengen catalog get bytedance/seedance-2.5
opengen pricing --model bytedance/seedance-2.5 --operation image-to-video
```

## 2. Upload your private first frame and verify `state: "ready"`

Never publish a private reference image to a public host or pass a local file path in `assetKey`. Use single-step `POST /v1/assets` (`multipart/form-data` up to `4 MiB`) or presigned single-PUT (`<= 100 MiB` via `POST /v1/assets` `{ mediaType, size }` -> `PUT` to `uploadUrl` without your OpenGen token -> `POST /v1/assets/complete`).

```bash tab="cURL"
# Single-step private upload (<= 4 MiB); for files up to 100 MiB use presigned PUT + /v1/assets/complete
curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/assets" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Idempotency-Key: frame-$(uuidgen | tr '[:upper:]' '[:lower:]')" \
  -F "file=@./owned-reference.png;type=image/png"
```

```ts tab="TypeScript"
import { readFile, stat } from 'node:fs/promises';

const origin = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const auth = { Authorization: `Bearer ${process.env.OPENGEN_API_KEY}` };
const filePath = './owned-reference.png';
const { size } = await stat(filePath);

// Presigned single-PUT flow (supports up to 100 MiB)
const plan = await fetch(`${origin}/v1/assets`, {
  method: 'POST',
  headers: { ...auth, 'Content-Type': 'application/json' },
  body: JSON.stringify({ mediaType: 'image/png', size }),
}).then((r) => r.json());

const putRes = await fetch(plan.uploadUrl, {
  method: 'PUT',
  headers: plan.headers, // Never send OpenGen Authorization to storage
  body: await readFile(filePath),
});
if (!putRes.ok) throw new Error(`Storage PUT failed: ${putRes.status}`);

const completed = await fetch(`${origin}/v1/assets/complete`, {
  method: 'POST',
  headers: { ...auth, 'Content-Type': 'application/json' },
  body: JSON.stringify({ key: plan.key }),
}).then((r) => r.json());

if (completed.state !== 'ready') throw new Error(`Asset not ready: ${completed.state}`);
console.log(completed.assetKey);
```

```python tab="Python"
import os
from pathlib import Path
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
auth = {"Authorization": f"Bearer {os.environ['OPENGEN_API_KEY']}"}
data = Path("owned-reference.png").read_bytes()

with httpx.Client(timeout=120.0) as client:
    plan = client.post(
        f"{origin}/v1/assets",
        headers=auth,
        json={"mediaType": "image/png", "size": len(data)},
    ).raise_for_status().json()

    client.put(plan["uploadUrl"], headers=plan["headers"], content=data).raise_for_status()

    asset = client.post(
        f"{origin}/v1/assets/complete",
        headers=auth,
        json={"key": plan["key"]},
    ).raise_for_status().json()
    assert asset["state"] == "ready"
    print(asset["assetKey"])
```

```json tab="MCP"
{
  "tool": "upload_asset",
  "arguments": {
    "source": "presign_prepare",
    "mediaType": "image/png",
    "size": 123456
  }
}
```

```bash tab="CLI"
opengen upload /absolute/path/owned-reference.png --media-type image/png
```

> [!IMPORTANT]
> Over MCP with `presign_prepare`, PUT the exact file bytes directly to the returned `uploadUrl` with its supplied headers, then call `upload_asset` with `{ "source": "presign_complete", "key": "<returned key>" }`. Preparation plans expire after 10 minutes. For hosted chat attachments, use `upload_attachment`; for reusing an existing OpenGen image output, use `source: "job_output"`.

## 3. Build, estimate, and review the canonical request

Place the ready workspace key in `input.firstFrame` (and optionally `input.lastFrame` for start-to-end interpolation on models that support `frames.last`). Using `aspectRatio: "source"` preserves the input image's framing. Run `POST /v1/pricing/estimate` before submitting so you see exact route eligibility, published pricing, and `recommendedMaxCostMicros`.

```bash tab="cURL"
set -eu
umask 077
if [ -e i2v-submission.key ]; then
  echo "Existing i2v-submission.key found; recover read-only via GET /v1/generations/lookup before replacing i2v-request.json." >&2
  exit 1
fi
rm -f i2v-request.json
cat <<'JSON' > i2v-request.json
{
  "modelId": "bytedance/seedance-2.5",
  "operation": "image-to-video",
  "input": {
    "prompt": "A slow camera push toward the subject, keeping the original lighting and composition steady.",
    "firstFrame": {
      "assetKey": "inputs/YOUR_WORKSPACE/RETURNED_FRAME_UUID.png"
    },
    "duration": 5,
    "resolution": "720p",
    "aspectRatio": "source"
  },
  "routeId": "byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5",
  "billing": "managed",
  "maxCostMicros": 1500000
}
JSON
chmod 600 i2v-request.json

curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/pricing/estimate" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  --data @i2v-request.json
```

```ts tab="TypeScript"
const i2vPayload = {
  modelId: 'bytedance/seedance-2.5',
  operation: 'image-to-video',
  input: {
    prompt:
      'A slow camera push toward the subject, keeping the original lighting and composition steady.',
    firstFrame: { assetKey: completed.assetKey },
    duration: 5,
    resolution: '720p',
    aspectRatio: 'source',
  },
  routeId: 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5',
  billing: 'managed',
  maxCostMicros: 1500000,
} as const;

const estimate = await fetch(`${origin}/v1/pricing/estimate`, {
  method: 'POST',
  headers: { ...auth, 'Content-Type': 'application/json' },
  body: JSON.stringify(i2vPayload),
}).then((r) => r.json());
console.log(estimate);
```

```python tab="Python"
i2v_payload = {
    "modelId": "bytedance/seedance-2.5",
    "operation": "image-to-video",
    "input": {
        "prompt": "A slow camera push toward the subject, keeping the original lighting and composition steady.",
        "firstFrame": {"assetKey": asset["assetKey"]},
        "duration": 5,
        "resolution": "720p",
        "aspectRatio": "source",
    },
    "routeId": "byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5",
    "billing": "managed",
    "maxCostMicros": 1500000,
}

with httpx.Client(timeout=30.0) as client:
    estimate = client.post(
        f"{origin}/v1/pricing/estimate",
        headers=auth,
        json=i2v_payload,
    ).raise_for_status().json()
    print(estimate)
```

```json tab="MCP"
{
  "tool": "estimate_cost",
  "arguments": {
    "modelId": "bytedance/seedance-2.5",
    "operation": "image-to-video",
    "input": {
      "prompt": "A slow camera push toward the subject, keeping the original lighting and composition steady.",
      "firstFrame": {
        "assetKey": "inputs/YOUR_WORKSPACE/RETURNED_FRAME_UUID.png"
      },
      "duration": 5,
      "resolution": "720p",
      "aspectRatio": "source"
    },
    "routeId": "byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5",
    "billing": "managed",
    "maxCostMicros": 1500000
  }
}
```

```bash tab="CLI"
opengen pricing estimate --input i2v-request.json
```

`maxCostMicros: 1500000` (`$1.50`) is an illustrative ceiling above the route's published 5-second `720p` reservation (`1,220,656` micro-USD), not a price commitment or permission to spend it. Set `billing: "byok"` only after connecting your own encrypted provider key and confirming that provider account as the payer.

## 4. Submit once and keep the receipt

Save the canonical request and one unique `Idempotency-Key` in a private file (`umask 077`, refusing to overwrite an existing unresolved record) before calling `POST /v1/generations`. Save the returned job ID immediately before waiting.

```bash tab="cURL"
set -eu
umask 077
# Refuse to overwrite an existing unresolved submission record so retries never create a second paid job
if [ -e i2v-submission.key ]; then
  echo "Existing i2v-submission.key found; recover read-only via GET /v1/generations/lookup before creating a new submission." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="i2v-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > i2v-submission.key)

curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/generations" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $IDEMPOTENCY_KEY" \
  --data @i2v-request.json > i2v-receipt.json
```

```ts tab="TypeScript"
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const idempotencyKey = `i2v-${randomUUID()}`;
// flag: 'wx' refuses to overwrite an existing unresolved submission record.
await writeFile(
  'i2v-submission.json',
  JSON.stringify({ idempotencyKey, payload: i2vPayload }, null, 2),
  { mode: 0o600, flag: 'wx' },
);

const res = await fetch(`${origin}/v1/generations`, {
  method: 'POST',
  headers: {
    ...auth,
    'Content-Type': 'application/json',
    'Idempotency-Key': idempotencyKey,
  },
  body: JSON.stringify(i2vPayload),
});
if (!res.ok) throw new Error(`Generation submission failed (${res.status}): ${await res.text()}`);
const job = await res.json();
console.log(job.id, job.status);
```

```python tab="Python"
import json
import os
import uuid

idempotency_key = f"i2v-{uuid.uuid4()}"
# O_EXCL refuses to overwrite an existing unresolved submission record.
fd = os.open("i2v-submission.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
with os.fdopen(fd, "w", encoding="utf-8") as handle:
    json.dump({"idempotencyKey": idempotency_key, "payload": i2v_payload}, handle, indent=2)

with httpx.Client(timeout=45.0) as client:
    job = client.post(
        f"{origin}/v1/generations",
        headers={**auth, "Idempotency-Key": idempotency_key},
        json=i2v_payload,
    ).raise_for_status().json()
    print(job["id"], job["status"])
```

```json tab="MCP"
{
  "tool": "generate",
  "arguments": {
    "idempotencyKey": "i2v-example-001",
    "modelId": "bytedance/seedance-2.5",
    "operation": "image-to-video",
    "input": {
      "prompt": "A slow camera push toward the subject, keeping the original lighting and composition steady.",
      "firstFrame": {
        "assetKey": "inputs/YOUR_WORKSPACE/RETURNED_FRAME_UUID.png"
      },
      "duration": 5,
      "resolution": "720p",
      "aspectRatio": "source"
    },
    "routeId": "byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5",
    "billing": "managed",
    "maxCostMicros": 1500000
  }
}
```

```bash tab="CLI"
set -eu
umask 077
if [ -e i2v-submission.key ]; then
  echo "Existing i2v-submission.key found; run 'opengen job recover --idempotency-key \"\$(cat i2v-submission.key)\"' before creating a new submission." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="i2v-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > i2v-submission.key)
opengen generate --input i2v-request.json --idempotency-key "$IDEMPOTENCY_KEY" > i2v-receipt.json
```

## 5. Wait, recover read-only, and refresh expiring download URLs

Follow the existing job ID with `GET /v1/generations/{id}/status?waitMs=25000` (passing `afterRevision` on subsequent polls) or `opengen job wait`. If your client lost the submission response before seeing a job ID, recover read-only with the original `Idempotency-Key` via `GET /v1/generations/lookup` or `opengen job recover --idempotency-key`:

```bash tab="cURL"
# Load the saved Idempotency-Key and recover read-only without resubmitting
IDEMPOTENCY_KEY="$(cat i2v-submission.key)"
curl --fail-with-body \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  "{{ORIGIN}}/v1/generations/lookup?idempotencyKey=$IDEMPOTENCY_KEY"

# Fetch fresh 24-hour first-party /media/... capability URLs right before downloading
curl --fail-with-body \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  "{{ORIGIN}}/v1/generations/$JOB_ID"
```

```ts tab="TypeScript"
import { readFile } from 'node:fs/promises';

const saved = JSON.parse(await readFile('i2v-submission.json', 'utf8')) as {
  idempotencyKey: string;
};
const recovered = await fetch(
  `${origin}/v1/generations/lookup?idempotencyKey=${encodeURIComponent(saved.idempotencyKey)}`,
  { headers: auth },
).then((r) => r.json());

const fullJob = await fetch(`${origin}/v1/generations/${recovered.id}`, {
  headers: auth,
}).then((r) => r.json());
console.log(fullJob.deliveryStatus, fullJob.outputs);
```

```python tab="Python"
import json
from pathlib import Path

saved = json.loads(Path("i2v-submission.json").read_text(encoding="utf-8"))
with httpx.Client(timeout=30.0) as client:
    recovered = client.get(
        f"{origin}/v1/generations/lookup",
        headers=auth,
        params={"idempotencyKey": saved["idempotencyKey"]},
    ).raise_for_status().json()
    full_job = client.get(f"{origin}/v1/generations/{recovered['id']}", headers=auth).raise_for_status().json()
    print(full_job["deliveryStatus"], full_job["outputs"])
```

```json tab="MCP"
{
  "tool": "job_get",
  "arguments": {
    "idempotencyKey": "i2v-example-001"
  }
}
```

```bash tab="CLI"
IDEMPOTENCY_KEY="$(cat i2v-submission.key)"
opengen job recover --idempotency-key "$IDEMPOTENCY_KEY"
opengen job resume "$JOB_ID" --timeout-ms 900000
opengen job get "$JOB_ID"
```

> [!WARNING]
> A `404` on recovery does not prove a concurrent submission was rejected, and `submission-unknown` requires operator reconciliation rather than a replacement submission. Signed first-party `/media/...` output URLs expire after 24 hours by default; call `GET /v1/generations/{id}` (or MCP `job_get`) again to receive fresh URLs while the file is retained.

## Next steps

- Need multiple character, object, or audio references instead of strict start/end frames? See [Reference to Video](/docs/guides/reference-to-video).
- Want to continue the finished video clip? See [Video Extension](/docs/guides/video-extend).
- Review client verification boundaries in [Client Setup](/docs/clients).
