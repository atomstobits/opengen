---
slug: image-to-3d
path: /docs/guides/image-to-3d
section: guides
order: 14
title: Image-to-3D API — Single & Multi-View Refs | OpenGen
h1: Reconstruct 3D meshes from single or multi-view images
description: Convert 1 to 8 private reference images into verified .glb 3D meshes across Seed3D 3.0, Hunyuan 3D, Tripo, Meshy, Rodin, TRELLIS 2, and Sperid Labs Idol.
summary: OpenGen image-to-3d converts 1 to 8 workspace-private reference images in input.references into verified glTF 2.0 binary (.glb) 3D models across 13 models on fal, Runway, Replicate, and BytePlus — including open-weights Microsoft TRELLIS 2 (MIT) and Sperid Labs Idol (Apache-2.0) plus multi-view flagship models like Seed3D 3.0 (1-6 views) and Hunyuan 3D 3.6 & 3.1 Pro (1-8 views). Upload private reference images via POST /v1/assets, check per-model view limits via GET /v1/models/{provider}/{model}?operation=image-to-3d, run POST /v1/pricing/estimate, and submit once with a persisted Idempotency-Key.
agentPrompt: |
  Walk me through an image-to-3d generation on OpenGen ({{ORIGIN}}):
  1. Discover image-to-3d models via GET {{ORIGIN}}/v1/models?modality=3d&operation=image-to-3d (or MCP find_models with modality="3d", operation="image-to-3d").
  2. Inspect the target exact variant via GET {{ORIGIN}}/v1/models/{provider}/{model}?operation=image-to-3d (or MCP get_model with detail="full", e.g. id="bytedance/seed3d-3.0", operation="image-to-3d", detail="full") to check maximum reference image counts (single-view vs up to 8 multi-view images), resolution/quality controls, and published pricing.
  3. Upload 1 to N workspace-private reference images via POST {{ORIGIN}}/v1/assets (or MCP upload_asset) and confirm state="ready" before placing their assetKey handles in ordered input.references.
  4. Run POST {{ORIGIN}}/v1/pricing/estimate (or MCP estimate_cost) and wait for my confirmation of the exact route and maxCostMicros spend cap.
  5. Persist a unique Idempotency-Key and submit once via POST {{ORIGIN}}/v1/generations (or MCP generate), then poll GET {{ORIGIN}}/v1/generations/{id}/status (or MCP job_get) until deliveryStatus="available" and share the private .glb download URL and expiresAt.
keywords: [image-to-3d API, multi-view 3D, Seed3D 3.0, Hunyuan 3D 3.6, TRELLIS 2, glb, OpenGen]
schemaType: HowTo
supportedOperation: image-to-3d
reviewedAt: 2026-12-27
mcpTopic: generation
---

OpenGen `image-to-3d` reconstructs a workspace-private **glTF 2.0 binary (`.glb`, `model/gltf-binary`)** 3D model from one reference image or an ordered multi-view set of up to **8 images** inside `input.references`.

Multi-view conditioning fits natively inside `image-to-3d` — pass 1 `{ "type": "image", "asset": { "assetKey": "..." } }` entry for single-view reconstruction, or pass several views, in the [order the model expects](#order-of-the-views), on models whose `capabilities.references.maximum.image` allows multi-view input.

## 1. Compare single-view vs. multi-view `image-to-3d` models

View limits, open-weight licenses, token vs. fixed pricing, and route-specific restrictions differ across variants and providers:

| Model                                                                                                                   | Max Views (`references.image`)            | Routes, `image-to-3d` Status & Pricing Notes                                                                                                                                 |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Hunyuan 3D 3.6](/tencent/hunyuan-3d-3.6) (`tencent/hunyuan-3d-3.6`)                                                    | **1–8** (fal), **1** (Replicate)          | `replicate-undisclosed/tencent-hunyuan-3d-3.6` (`$0.50` default, `documented`), `fal-undisclosed/tencent-hunyuan-3d-3.6` (`$1.30` 1-view / `$1.70` multi-view, `documented`) |
| [Hunyuan 3D 3.1 Pro](/tencent/hunyuan-3d-3.1?variant=tencent%2Fhunyuan-3d-3.1-pro) (`tencent/hunyuan-3d-3.1-pro`)       | **1–8** (fal & Runway), **1** (Replicate) | `fal` (`$0.50` + `$0.20` multi-view, `documented`), `runway` (`$0.38` + `$0.15`, `documented`), `replicate` (`$0.50`, `documented`)                                          |
| [Hunyuan 3D 3.1 Rapid](/tencent/hunyuan-3d-3.1?variant=tencent%2Fhunyuan-3d-3.1-rapid) (`tencent/hunyuan-3d-3.1-rapid`) | **1**                                     | `fal` (`$0.30` geometry-only `.glb`, `texture: false` only, `documented` for `image-to-3d`; `text-to-3d` `live-verified`)                                                    |
| [Seed3D 3.0](/bytedance/seed3d-3.0) (`bytedance/seed3d-3.0`)                                                            | **1–6**                                   | `fal-undisclosed/bytedance-seed3d-3.0` (`live-verified`; token-billed `$0.012 / 1K` tokens; `≈$0.504` standard + 4K, up to `8192` texture)                                   |
| [Rodin V2.5](/hyper3d/rodin-2.5) (`hyper3d/rodin-2.5`, `...-fast`)                                                      | **1–5**                                   | `fal` (`$0.40` standard / `$1.20` `ultra`; Fast `$0.10` flat up to 20K faces; `documented` for `image-to-3d`); optional `prompt` guidance alongside images                   |
| [Rodin Gen-2](/hyper3d/rodin-2) (`hyper3d/rodin-2`)                                                                     | **1–5**                                   | `byteplus-modelark-ap-southeast-1/hyper3d-rodin-2` (`$0.399`, `documented`), `fal` (`$0.40`, `documented`), `replicate` (`$0.40`, `documented`); optional `prompt` guidance  |
| [Tripo H3.5](/tripo/tripo-h3.5) / [H3.1](/tripo/tripo-h3.1) & [Meshy 7.5](/meshy/meshy-7.5)                             | **1–4**                                   | `fal` (`documented` for `image-to-3d`, plus `runway` `documented` on `tripo/tripo-h3.1` at `$0.30` default); pure image/multi-view conditioning                              |
| [TRELLIS 2](/microsoft/trellis-2) (`microsoft/trellis-2`, **MIT open-weights**)                                         | **1**                                     | `fal` (`live-verified`) and `runway` (`documented`) (`$0.25` at `512`, `$0.30` at `1024`, `$0.35` at `1536`)                                                                 |
| [Sperid Labs Idol](/speridlabs/idol) (`speridlabs/idol`, **Apache-2.0**)                                                | **1**                                     | `fal` (`live-verified`; `$0.10` flat on `idol`; `$0.20` + `$0.10` PBR on `speridlabs/idol-max`)                                                                              |

> [!NOTE]
> fal removes both Hunyuan 3D 3.1 models on February 8, 2027. OpenGen takes no new jobs on those two fal routes from February 7, 2027, 00:00 UTC. Hunyuan 3D 3.1 Pro then runs on Runway (1–8 views) or Replicate (1 view). Only fal serves 3.1 Rapid, and fal recommends [Hunyuan 3D 3.6](/tencent/hunyuan-3d-3.6) instead.

```bash tab="cURL"
# List all image-to-3d variants
curl --fail-with-body \
  "{{ORIGIN}}/v1/models?modality=3d&operation=image-to-3d"

# Inspect Seed3D 3.0 multi-view limits (up to 6 images) and quality tiers
curl --fail-with-body \
  "{{ORIGIN}}/v1/models/bytedance/seed3d-3.0?operation=image-to-3d"
```

```ts tab="TypeScript"
const origin = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const detail = await fetch(`${origin}/v1/models/bytedance/seed3d-3.0?operation=image-to-3d`).then(
  (r) => r.json(),
);
console.log(detail.model.generationProfiles[0].capabilities.references);
```

```python tab="Python"
import os
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
with httpx.Client(timeout=30.0) as client:
    detail = client.get(
        f"{origin}/v1/models/bytedance/seed3d-3.0",
        params={"operation": "image-to-3d"},
    ).raise_for_status().json()
    print(detail["model"]["generationProfiles"][0]["capabilities"]["references"])
```

```json tab="MCP"
{
  "tool": "get_model",
  "arguments": {
    "id": "bytedance/seed3d-3.0",
    "operation": "image-to-3d",
    "detail": "full"
  }
}
```

```bash tab="CLI"
opengen catalog search --modality 3d --operation image-to-3d
opengen catalog get bytedance/seed3d-3.0
```

## 2. Upload your private single-view or multi-view images

Upload each view privately via `POST /v1/assets` and verify `state: "ready"` before referencing its `assetKey`. For multi-view reconstruction, upload one image for each side of the object (up to the model's `capabilities.references.maximum.image` cap, up to `8` on Hunyuan 3D 3.6 / 3.1 Pro on fal and Runway, or up to `6` on Seed3D 3.0) with consistent lighting and clean backgrounds — use [Background Removal](/docs/guides/background-remove) first if your photos have cluttered scenes.

```bash tab="cURL"
curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/assets" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Idempotency-Key: view-front-$(uuidgen | tr '[:upper:]' '[:lower:]')" \
  -F "file=@./chair-front.png;type=image/png"

curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/assets" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Idempotency-Key: view-back-$(uuidgen | tr '[:upper:]' '[:lower:]')" \
  -F "file=@./chair-back.png;type=image/png"
```

```ts tab="TypeScript"
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

const origin = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
async function uploadView(path: string, name: string): Promise<string> {
  const form = new FormData();
  form.append('file', new Blob([await readFile(path)], { type: 'image/png' }), name);
  const res = await fetch(`${origin}/v1/assets`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.OPENGEN_API_KEY}`,
      'Idempotency-Key': `view-${randomUUID()}`,
    },
    body: form,
  });
  if (!res.ok) throw new Error(await res.text());
  const asset = await res.json();
  if (asset.state !== 'ready') throw new Error(`Asset not ready: ${asset.state}`);
  return asset.assetKey;
}

const frontKey = await uploadView('./chair-front.png', 'chair-front.png');
const backKey = await uploadView('./chair-back.png', 'chair-back.png');
```

```python tab="Python"
import os
import uuid
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
auth = {"Authorization": f"Bearer {os.environ['OPENGEN_API_KEY']}"}

def upload_view(client: httpx.Client, path: str) -> str:
    with open(path, "rb") as fh:
        asset = client.post(
            f"{origin}/v1/assets",
            headers={**auth, "Idempotency-Key": f"view-{uuid.uuid4()}"},
            files={"file": (path, fh, "image/png")},
        ).raise_for_status().json()
    assert asset["state"] == "ready"
    return asset["assetKey"]

with httpx.Client(timeout=60.0) as client:
    front_key = upload_view(client, "chair-front.png")
    back_key = upload_view(client, "chair-back.png")
```

```json tab="MCP"
{
  "tool": "upload_asset",
  "arguments": {
    "source": "presign_prepare",
    "mediaType": "image/png",
    "size": 312400
  }
}
```

```bash tab="CLI"
opengen upload /absolute/path/chair-front.png --media-type image/png
opengen upload /absolute/path/chair-back.png --media-type image/png
```

## 3. Estimate pricing and submit your `image-to-3d` request

### Order of the views

On these models, the position in `input.references` tells which side of the object an image shows:

| Model                             | Order                                                          |
| --------------------------------- | -------------------------------------------------------------- |
| Hunyuan 3D 3.6 and 3.1 Pro on fal | front, back, left, right, top, bottom, left front, right front |
| Seed3D 3.0                        | front, back, left, right, top, bottom                          |
| Tripo H3.5 and H3.1               | front, left, back, right                                       |

You can stop at any point in the order, but you cannot skip a side: on Hunyuan 3D 3.6, the second image is always read as the back. For the extra views, use PNG or JPG.

### Submit the request

Place 1 to 8 uploaded image keys in `input.references` in that order. For token-billed models such as `bytedance/seed3d-3.0`, OpenGen reserves a conservative upper-bound hold (including token headroom) and settles against authoritative provider billing (`FAL_BILLING_KEY`) when available, releasing unused credit automatically.

```bash tab="cURL"
set -eu
umask 077
if [ -e i23d-submission.key ]; then
  echo "Existing i23d-submission.key found; recover read-only via GET /v1/generations/lookup before replacing i23d-request.json." >&2
  exit 1
fi
rm -f i23d-request.json
cat <<'JSON' > i23d-request.json
{
  "modelId": "bytedance/seed3d-3.0",
  "operation": "image-to-3d",
  "input": {
    "references": [
      { "type": "image", "asset": { "assetKey": "inputs/YOUR_WORKSPACE/CHAIR_FRONT_UUID.png" } },
      { "type": "image", "asset": { "assetKey": "inputs/YOUR_WORKSPACE/CHAIR_BACK_UUID.png" } }
    ],
    "geometryQuality": "standard",
    "texture": true,
    "textureResolution": "4096",
    "outputFormat": "glb"
  },
  "routeId": "fal-undisclosed/bytedance-seed3d-3.0",
  "billing": "managed",
  "maxCostMicros": 600000
}
JSON
chmod 600 i23d-request.json

curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/pricing/estimate" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  --data @i23d-request.json
```

```json tab="MCP"
{
  "tool": "estimate_cost",
  "arguments": {
    "modelId": "bytedance/seed3d-3.0",
    "operation": "image-to-3d",
    "input": {
      "references": [
        { "type": "image", "asset": { "assetKey": "inputs/YOUR_WORKSPACE/CHAIR_FRONT_UUID.png" } },
        { "type": "image", "asset": { "assetKey": "inputs/YOUR_WORKSPACE/CHAIR_BACK_UUID.png" } }
      ],
      "geometryQuality": "standard",
      "texture": true,
      "textureResolution": "4096",
      "outputFormat": "glb"
    },
    "routeId": "fal-undisclosed/bytedance-seed3d-3.0",
    "billing": "managed",
    "maxCostMicros": 600000
  }
}
```

```bash tab="CLI"
opengen pricing estimate --input i23d-request.json
```

### Submit once after reviewing the estimate

```bash tab="cURL"
set -eu
umask 077
if [ -e i23d-submission.key ]; then
  echo "Existing i23d-submission.key found; recover read-only via GET /v1/generations/lookup before creating a new submission." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="i23d-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > i23d-submission.key)

curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/generations" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $IDEMPOTENCY_KEY" \
  --data @i23d-request.json > i23d-receipt.json
```

```ts tab="TypeScript"
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const i23dPayload = {
  modelId: 'bytedance/seed3d-3.0',
  operation: 'image-to-3d',
  input: {
    references: [
      { type: 'image', asset: { assetKey: frontKey } },
      { type: 'image', asset: { assetKey: backKey } },
    ],
    geometryQuality: 'standard',
    texture: true,
    textureResolution: '4096',
    outputFormat: 'glb',
  },
  routeId: 'fal-undisclosed/bytedance-seed3d-3.0',
  billing: 'managed',
  maxCostMicros: 600000,
} as const;

const headers = {
  Authorization: `Bearer ${process.env.OPENGEN_API_KEY}`,
  'Content-Type': 'application/json',
};

const estRes = await fetch(`${origin}/v1/pricing/estimate`, {
  method: 'POST',
  headers,
  body: JSON.stringify(i23dPayload),
});
if (!estRes.ok) throw new Error(`Estimate failed (${estRes.status}): ${await estRes.text()}`);
const estimate = await estRes.json();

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
  const idempotencyKey = `i23d-${randomUUID()}`;
  await writeFile(
    'i23d-submission.json',
    JSON.stringify({ idempotencyKey, payload: i23dPayload }, null, 2),
    { mode: 0o600, flag: 'wx' },
  );
  const genRes = await fetch(`${origin}/v1/generations`, {
    method: 'POST',
    headers: { ...headers, 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(i23dPayload),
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
import httpx

i23d_payload = {
    "modelId": "bytedance/seed3d-3.0",
    "operation": "image-to-3d",
    "input": {
        "references": [
            {"type": "image", "asset": {"assetKey": front_key}},
            {"type": "image", "asset": {"assetKey": back_key}},
        ],
        "geometryQuality": "standard",
        "texture": True,
        "textureResolution": "4096",
        "outputFormat": "glb",
    },
    "routeId": "fal-undisclosed/bytedance-seed3d-3.0",
    "billing": "managed",
    "maxCostMicros": 600000,
}

with httpx.Client(timeout=45.0) as client:
    estimate = client.post(
        f"{origin}/v1/pricing/estimate",
        headers=auth,
        json=i23d_payload,
    ).raise_for_status().json()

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
        idempotency_key = f"i23d-{uuid.uuid4()}"
        fd = os.open("i23d-submission.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump({"idempotencyKey": idempotency_key, "payload": i23d_payload}, handle, indent=2)
        job = client.post(
            f"{origin}/v1/generations",
            headers={**auth, "Idempotency-Key": idempotency_key},
            json=i23d_payload,
        ).raise_for_status().json()
        print(job["id"], job["status"])
```

```json tab="MCP"
{
  "tool": "generate",
  "arguments": {
    "idempotencyKey": "i23d-example-001",
    "modelId": "bytedance/seed3d-3.0",
    "operation": "image-to-3d",
    "input": {
      "references": [
        { "type": "image", "asset": { "assetKey": "inputs/YOUR_WORKSPACE/CHAIR_FRONT_UUID.png" } },
        { "type": "image", "asset": { "assetKey": "inputs/YOUR_WORKSPACE/CHAIR_BACK_UUID.png" } }
      ],
      "geometryQuality": "standard",
      "texture": true,
      "textureResolution": "4096",
      "outputFormat": "glb"
    },
    "routeId": "fal-undisclosed/bytedance-seed3d-3.0",
    "billing": "managed",
    "maxCostMicros": 600000
  }
}
```

```bash tab="CLI"
set -eu
umask 077
if [ -e i23d-submission.key ]; then
  echo "Existing i23d-submission.key found; run 'opengen job recover --idempotency-key \"\$(cat i23d-submission.key)\"' before creating a new submission." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="i23d-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > i23d-submission.key)
opengen generate --input i23d-request.json --idempotency-key "$IDEMPOTENCY_KEY" > i23d-receipt.json
JOB_ID="$(jq -r '.id' i23d-receipt.json)"
opengen job wait "$JOB_ID"
opengen job get "$JOB_ID"
```

## 4. Poll and retrieve your verified `.glb` mesh

Poll `GET /v1/generations/{id}/status?waitMs=25000` (or MCP `job_get`) until `deliveryStatus: "available"`, then fetch `GET /v1/generations/{id}` for the signed first-party `/media/v1....glb` link. Note that high-poly textured `.glb` assets (for example Hunyuan 3D 3.6 defaults) can reach tens of megabytes — follow `302 Found` redirects with `curl -L` when downloading.

## Next steps

- Generate a 3D asset directly from text in [Text to 3D](/docs/guides/text-to-3d).
- Replace textures on the resulting `.glb` in [3D Retexturing](/docs/guides/3d-retexture).
- Add an animation skeleton in [3D Auto-Rigging](/docs/guides/3d-rig).
