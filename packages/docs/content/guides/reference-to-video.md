---
slug: reference-to-video
path: /docs/guides/reference-to-video
section: guides
order: 7
title: Reference-to-Video API — Subject Refs & Schemas | OpenGen
h1: Keep subjects consistent with reference-to-video
description: Combine typed image, video, audio, or element references on HappyHorse 1.1, Seedance 2.5, and Kling 4.0 with private uploads and spend caps.
summary: OpenGen reference-to-video preserves characters, products, and style across 23 video models using typed input.references entries and structured Kling elements. Upload private reference media via POST /v1/assets, inspect per-type reference limits via GET /v1/models/{provider}/{model}?operation=reference-to-video, confirm pricing with POST /v1/pricing/estimate, and submit once with a persisted Idempotency-Key without mixing incompatible frame modes.
agentPrompt: |
  Walk me through a reference-to-video generation on OpenGen ({{ORIGIN}}):
  1. Discover models supporting reference-to-video via GET {{ORIGIN}}/v1/models?operation=reference-to-video (or MCP find_models with operation="reference-to-video"; filter by inputRole="references.image", "references.video", "references.audio", or "elements" as needed).
  2. Inspect the exact chosen model via GET {{ORIGIN}}/v1/models/{provider}/{model}?operation=reference-to-video (or MCP get_model with detail="full", e.g. id="alibaba/happy-horse-1.1", operation="reference-to-video", detail="full") to verify per-type reference caps, resolution limits, and published pricing.
  3. Upload each private reference file via POST {{ORIGIN}}/v1/assets (or MCP upload_asset) and confirm state="ready".
  4. Run POST {{ORIGIN}}/v1/pricing/estimate (or MCP estimate_cost) and obtain my explicit confirmation of the route and maxCostMicros spend cap.
  5. Submit once with a persisted Idempotency-Key via POST {{ORIGIN}}/v1/generations or MCP generate, then follow via job_get(id, afterRevision, waitMs=40000) without blind resubmission.
keywords: [reference-to-video API, consistent video, HappyHorse 1.1, Kling 4.0, OpenGen]
schemaType: HowTo
supportedOperation: reference-to-video
reviewedAt: 2026-12-18
mcpTopic: generation
---

OpenGen `reference-to-video` conditions video generation on one or more workspace-private subject images, reference videos, audio clips, or structured elements so characters and products stay consistent across camera moves.

## 1. Pick a model for your reference types and caps

Every model exposes its own `generationProfiles` schema with distinct reference media types, per-type caps, structured `elements`/`shots` support, and resolution limits. Inspect `GET /v1/models/{provider}/{model}?operation=reference-to-video` (or MCP `get_model` with `detail: "full"`) before uploading:

- [HappyWan](/alibaba/happy-wan) (`alibaba/happy-wan` and `alibaba/happy-wan-prime`): documented across Singapore and Virginia Alibaba Model Studio deployments plus fal (standard) and Pika (standard and Prime), supporting up to `70` multimodal references (`50` images, `10` videos, `10` audio clips), `2`–`45` seconds (or `"auto"`), `480p`/`720p`/`1080p`, and switchable native audio.
- [HappyHorse 1.1](/alibaba/happy-horse-1.1) (`alibaba/happy-horse-1.1`): active official routes across Alibaba Model Studio Singapore (`alibaba-model-studio-ap-southeast-1/alibaba-happy-horse-1.1`), Tokyo (`ap-northeast-1`), and Virginia (`us-east-1`)—each live-verified for `text-to-video` at `480p` / `3s`, while `reference-to-video` remains `documented`. Supports up to `9` image references, `3`–`15` seconds, `480p`/`720p`/`1080p`, and always-on synchronized audio.
- [Kling 4.0](/kling/kling-4.0) (`kling/kling-4.0`): active official route on `kling-ap-southeast-1/kling-kling-4.0` (live-verified for `text-to-video` at `720p` / `3s`; `reference-to-video` remains `documented`), supporting up to `10` images, `5` videos, and `3` audio clips (`15` total). Structured `elements` (`id`, `images` or `video`) run on the fal, Pika and Atlas Cloud routes.
- [Seedance 2.6](/bytedance/seedance-2.6) (`bytedance/seedance-2.6`): documented across BytePlus ModelArk Singapore, fal, Pika, and Runway routes; up to `30` images, `10` videos, and `10` audio clips (`50` combined), `4`–`30` seconds (or `"auto"`), `720p`/`1080p`/`4K`, switchable native audio (no `480p` or `draft`/`draftJobId`; Runway requires an explicit `aspectRatio` from `21:9`, `16:9`, `4:3`, `1:1`, `3:4`, or `9:16`). On BytePlus, a prompt that asks to edit or extend a reference clip can fail, so use [`video-edit`](/docs/guides/video-edit) or [`video-extend`](/docs/guides/video-extend).
- [Seedance 2.5](/bytedance/seedance-2.5) (`bytedance/seedance-2.5`, `bytedance/seedance-2.5-flash`): executable across BytePlus ModelArk, fal, Pika, and Runway routes (plus Replicate on `bytedance/seedance-2.5`); up to `30` images, `10` videos, and `10` audio clips (`50` combined; `10`/`5`/`5` and `20` combined on Flash), `4`–`30` seconds (or `"auto"`), `480p`–`1080p` (`480p`/`720p` on Flash). On BytePlus, a prompt that asks to edit or extend a reference clip can fail, so use `video-edit` or `video-extend`. On Replicate, such a prompt needs `aspectRatio: "auto"`, and an edit also needs `duration: "auto"`.
- [Wan 3.0](/alibaba/wan-3.0) (`alibaba/wan-3.0`): active Singapore route `alibaba/ap-southeast-1/wan-3.0` (live-verified for `text-to-video` and `image-to-video` at `480p` / `2s`; `reference-to-video` remains `documented`), up to `10` images, `5` videos, `5` audio clips, and `1` document reference.

```bash tab="cURL"
curl --fail-with-body \
  "{{ORIGIN}}/v1/models?operation=reference-to-video&inputRole=references.image"

curl --fail-with-body \
  "{{ORIGIN}}/v1/models/alibaba/happy-horse-1.1?operation=reference-to-video"
```

```ts tab="TypeScript"
const origin = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const detail = await fetch(
  `${origin}/v1/models/alibaba/happy-horse-1.1?operation=reference-to-video`,
).then((r) => r.json());
console.log(detail.model.generationProfiles[0].capabilities.references);
```

```python tab="Python"
import os
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
with httpx.Client(timeout=30.0) as client:
    detail = client.get(
        f"{origin}/v1/models/alibaba/happy-horse-1.1",
        params={"operation": "reference-to-video"},
    ).raise_for_status().json()
    print(detail["model"]["generationProfiles"][0]["capabilities"]["references"])
```

```json tab="MCP"
{
  "tool": "get_model",
  "arguments": {
    "id": "alibaba/happy-horse-1.1",
    "operation": "reference-to-video",
    "detail": "full"
  }
}
```

```bash tab="CLI"
opengen catalog search --operation reference-to-video --input-role references.image
opengen catalog get alibaba/happy-horse-1.1
opengen pricing --model alibaba/happy-horse-1.1 --operation reference-to-video
```

> [!NOTE]
> `reference-to-video` uses typed `input.references` entries (`{ type: "image" | "video" | "audio" | "document", asset: { assetKey } }`) or Kling `input.elements`—never `input.sourceVideo`. Native BytePlus and Alibaba routes prohibit combining `firstFrame`/`lastFrame` with `references`, and `xai/grok-imagine-video-1.5` caps image-reference output at `720p`.

## 2. Upload your private reference assets

Upload each reference image, video, or audio clip privately via `POST /v1/assets` and verify every returned asset reports `state: "ready"`.

```bash tab="cURL"
curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/assets" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Idempotency-Key: ref-front-$(uuidgen | tr '[:upper:]' '[:lower:]')" \
  -F "file=@./character-front.png;type=image/png"

curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/assets" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Idempotency-Key: ref-side-$(uuidgen | tr '[:upper:]' '[:lower:]')" \
  -F "file=@./character-side.png;type=image/png"
```

```ts tab="TypeScript"
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

const origin = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
async function uploadImage(path: string, filename: string): Promise<string> {
  const form = new FormData();
  form.append('file', new Blob([await readFile(path)], { type: 'image/png' }), filename);
  const res = await fetch(`${origin}/v1/assets`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.OPENGEN_API_KEY}`,
      'Idempotency-Key': `ref-${randomUUID()}`,
    },
    body: form,
  });
  if (!res.ok) throw new Error(await res.text());
  const asset = await res.json();
  if (asset.state !== 'ready') throw new Error(`Asset not ready: ${asset.state}`);
  return asset.assetKey;
}

const frontKey = await uploadImage('./character-front.png', 'character-front.png');
const sideKey = await uploadImage('./character-side.png', 'character-side.png');
```

```python tab="Python"
import os
import uuid
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
auth = {"Authorization": f"Bearer {os.environ['OPENGEN_API_KEY']}"}

def upload_image(client: httpx.Client, path: str) -> str:
    with open(path, "rb") as fh:
        asset = client.post(
            f"{origin}/v1/assets",
            headers={**auth, "Idempotency-Key": f"ref-{uuid.uuid4()}"},
            files={"file": (path, fh, "image/png")},
        ).raise_for_status().json()
    assert asset["state"] == "ready"
    return asset["assetKey"]

with httpx.Client(timeout=60.0) as client:
    front_key = upload_image(client, "character-front.png")
    side_key = upload_image(client, "character-side.png")
```

```json tab="MCP"
{
  "tool": "upload_asset",
  "arguments": {
    "source": "job_output",
    "sourceJobId": "550e8400-e29b-41d4-a716-446655440000",
    "outputIndex": 0,
    "idempotencyKey": "ref-reuse-character-front"
  }
}
```

```bash tab="CLI"
opengen upload /absolute/path/character-front.png --media-type image/png
opengen upload /absolute/path/character-side.png --media-type image/png
```

## 3. Estimate route eligibility before submitting

Order your uploaded references inside `input.references`, run `POST /v1/pricing/estimate`, and review route eligibility before submitting.

> [!NOTE]
> Managed `reference-to-video` requests work across all executable routes (including [HappyHorse 1.1](/alibaba/happy-horse-1.1), [HappyWan](/alibaba/happy-wan), [Seedance 2.5](/bytedance/seedance-2.5), [Kling 4.0](/kling/kling-4.0), and [Wan 3.0](/alibaba/wan-3.0)). OpenGen reserves a conservative upper bound (tightened automatically when uploaded video references expose verified container duration), then settles against authoritative provider billing when available (releasing any unused hold) or against the bounded listed quote on verified delivery when a provider does not expose per-job billing. Switch `"billing"` to `"byok"` if you prefer to bill your connected provider account directly.

```bash tab="cURL"
set -eu
umask 077
if [ -e r2v-submission.key ]; then
  echo "Existing r2v-submission.key found; recover read-only via GET /v1/generations/lookup before replacing r2v-request.json." >&2
  exit 1
fi
rm -f r2v-request.json
cat <<'JSON' > r2v-request.json
{
  "modelId": "alibaba/happy-horse-1.1",
  "operation": "reference-to-video",
  "input": {
    "prompt": "The ceramic character from the reference images walks across a sunlit studio workbench and picks up a brass wrench, steady medium shot.",
    "references": [
      {
        "type": "image",
        "asset": {
          "assetKey": "inputs/YOUR_WORKSPACE/CHARACTER_FRONT_UUID.png"
        }
      },
      {
        "type": "image",
        "asset": {
          "assetKey": "inputs/YOUR_WORKSPACE/CHARACTER_SIDE_UUID.png"
        }
      }
    ],
    "duration": 5,
    "resolution": "720p",
    "aspectRatio": "16:9",
    "audio": true
  },
  "routeId": "alibaba-model-studio-ap-southeast-1/alibaba-happy-horse-1.1",
  "billing": "managed"
}
JSON
chmod 600 r2v-request.json

# Dry-run estimate only (review selectedRouteId and workspaceEligibility before submitting)
curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/pricing/estimate" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  --data @r2v-request.json
```

```json tab="MCP"
{
  "tool": "estimate_cost",
  "arguments": {
    "modelId": "alibaba/happy-horse-1.1",
    "operation": "reference-to-video",
    "input": {
      "prompt": "The ceramic character from the reference images walks across a sunlit studio workbench and picks up a brass wrench, steady medium shot.",
      "references": [
        {
          "type": "image",
          "asset": {
            "assetKey": "inputs/YOUR_WORKSPACE/CHARACTER_FRONT_UUID.png"
          }
        },
        {
          "type": "image",
          "asset": {
            "assetKey": "inputs/YOUR_WORKSPACE/CHARACTER_SIDE_UUID.png"
          }
        }
      ],
      "duration": 5,
      "resolution": "720p",
      "aspectRatio": "16:9",
      "audio": true
    },
    "routeId": "alibaba-model-studio-ap-southeast-1/alibaba-happy-horse-1.1",
    "billing": "managed"
  }
}
```

```bash tab="CLI"
opengen pricing estimate --input r2v-request.json
```

### Submit once after reviewing the estimate

Run this step only after reviewing the estimate output above and confirming `selectedRouteId`, `workspaceEligibility`, and your spend ceiling.

```bash tab="cURL"
set -eu
umask 077
if [ -e r2v-submission.key ]; then
  echo "Existing r2v-submission.key found; recover read-only via GET /v1/generations/lookup before creating a new submission." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="r2v-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > r2v-submission.key)

curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/generations" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $IDEMPOTENCY_KEY" \
  --data @r2v-request.json > r2v-receipt.json
```

```ts tab="TypeScript"
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const r2vPayload = {
  modelId: 'alibaba/happy-horse-1.1',
  operation: 'reference-to-video',
  input: {
    prompt:
      'The ceramic character from the reference images walks across a sunlit studio workbench and picks up a brass wrench, steady medium shot.',
    references: [
      { type: 'image', asset: { assetKey: frontKey } },
      { type: 'image', asset: { assetKey: sideKey } },
    ],
    duration: 5,
    resolution: '720p',
    aspectRatio: '16:9',
    audio: true,
  },
  routeId: 'alibaba-model-studio-ap-southeast-1/alibaba-happy-horse-1.1',
  billing: 'managed',
} as const;

const auth = {
  Authorization: `Bearer ${process.env.OPENGEN_API_KEY}`,
  'Content-Type': 'application/json',
};

// 1. Run dry-run estimate and stop if rejected.
const estRes = await fetch(`${origin}/v1/pricing/estimate`, {
  method: 'POST',
  headers: auth,
  body: JSON.stringify(r2vPayload),
});
if (!estRes.ok) throw new Error(`Estimate failed (${estRes.status}): ${await estRes.text()}`);
const estimate = await estRes.json();
console.log('Review estimate before submitting:', estimate);

// 2. Submit only when the estimate is eligible and confirmed, persisting the key exclusively first.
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
  const idempotencyKey = `r2v-${randomUUID()}`;
  await writeFile(
    'r2v-submission.json',
    JSON.stringify({ idempotencyKey, payload: r2vPayload }, null, 2),
    { mode: 0o600, flag: 'wx' },
  );
  const genRes = await fetch(`${origin}/v1/generations`, {
    method: 'POST',
    headers: { ...auth, 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(r2vPayload),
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

r2v_payload = {
    "modelId": "alibaba/happy-horse-1.1",
    "operation": "reference-to-video",
    "input": {
        "prompt": "The ceramic character from the reference images walks across a sunlit studio workbench and picks up a brass wrench, steady medium shot.",
        "references": [
            {"type": "image", "asset": {"assetKey": front_key}},
            {"type": "image", "asset": {"assetKey": side_key}},
        ],
        "duration": 5,
        "resolution": "720p",
        "aspectRatio": "16:9",
        "audio": True,
    },
    "routeId": "alibaba-model-studio-ap-southeast-1/alibaba-happy-horse-1.1",
    "billing": "managed",
}

with httpx.Client(timeout=45.0) as client:
    estimate = client.post(f"{origin}/v1/pricing/estimate", headers=auth, json=r2v_payload).raise_for_status().json()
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
        idempotency_key = f"r2v-{uuid.uuid4()}"
        fd = os.open("r2v-submission.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump({"idempotencyKey": idempotency_key, "payload": r2v_payload}, handle, indent=2)
        job = client.post(
            f"{origin}/v1/generations",
            headers={**auth, "Idempotency-Key": idempotency_key},
            json=r2v_payload,
        ).raise_for_status().json()
        print(job["id"], job["status"])
```

```json tab="MCP"
{
  "tool": "generate",
  "arguments": {
    "idempotencyKey": "r2v-example-001",
    "modelId": "alibaba/happy-horse-1.1",
    "operation": "reference-to-video",
    "input": {
      "prompt": "The ceramic character from the reference images walks across a sunlit studio workbench and picks up a brass wrench, steady medium shot.",
      "references": [
        {
          "type": "image",
          "asset": {
            "assetKey": "inputs/YOUR_WORKSPACE/CHARACTER_FRONT_UUID.png"
          }
        },
        {
          "type": "image",
          "asset": {
            "assetKey": "inputs/YOUR_WORKSPACE/CHARACTER_SIDE_UUID.png"
          }
        }
      ],
      "duration": 5,
      "resolution": "720p",
      "aspectRatio": "16:9",
      "audio": true
    },
    "routeId": "alibaba-model-studio-ap-southeast-1/alibaba-happy-horse-1.1",
    "billing": "managed"
  }
}
```

```bash tab="CLI"
set -eu
umask 077
if [ -e r2v-submission.key ]; then
  echo "Existing r2v-submission.key found; run 'opengen job recover --idempotency-key \"\$(cat r2v-submission.key)\"' before creating a new submission." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="r2v-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > r2v-submission.key)
opengen generate --input r2v-request.json --idempotency-key "$IDEMPOTENCY_KEY" > r2v-receipt.json
```

### Structured subject `elements` on Kling 4.0

On [Kling 4.0](/kling/kling-4.0) (`kling/kling-4.0`), you can group multi-angle images (or a reference video) under named `input.elements` entries so the prompt can address each subject explicitly. The fal, Pika and Atlas Cloud routes take `elements`. The direct Kling AI and Replicate routes do not.

Send 2 to 4 pictures of each subject, the front view first. Pika needs at least two, and has no place for an element's `description` or `voice`. If you have one picture, send it in `input.references` instead.

```json
{
  "modelId": "kling/kling-4.0",
  "operation": "reference-to-video",
  "input": {
    "prompt": "Hero_Robot walks across the greenhouse and adjusts a hanging lantern while rain taps on the glass roof.",
    "elements": [
      {
        "id": "Hero_Robot",
        "images": [
          { "assetKey": "inputs/YOUR_WORKSPACE/CHARACTER_FRONT_UUID.png" },
          { "assetKey": "inputs/YOUR_WORKSPACE/CHARACTER_SIDE_UUID.png" }
        ]
      }
    ],
    "duration": 5,
    "resolution": "720p",
    "aspectRatio": "16:9",
    "audio": true
  },
  "billing": "managed"
}
```

## 4. Follow progress and retrieve privately

Poll `GET /v1/generations/{id}/status?waitMs=25000` (or `GET /v1/generations/{id}/events` SSE / MCP `job_get`) until `deliveryStatus: "available"`, then download your private MP4 from the signed `/media/...` URL returned by `GET /v1/generations/{id}`.

## Next steps

- Need to restyle or modify an existing video clip? See [Video Editing](/docs/guides/video-edit).
- Need to lengthen an existing shot? See [Video Extension](/docs/guides/video-extend).
- Remove backgrounds from subject reference stills first with [Background Removal](/docs/guides/background-remove).
