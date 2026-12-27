---
slug: 3d-retexture
path: /docs/guides/3d-retexture
section: guides
order: 15
title: 3D Retexturing API — Private .glb Mesh Styling | OpenGen
h1: Retexture existing .glb 3D meshes with PBR materials
description: Upload a private .glb 3D mesh via sourceMesh and apply PBR textures with prompts or image references on Meshy 7 Retexture, Seed3D 3.0, and TRELLIS 2.
summary: OpenGen 3d-retexture reskins a workspace-private glTF 2.0 binary (.glb) mesh passed in input.sourceMesh using a text prompt, reference images, or both across Meshy 7 Retexture, ByteDance Seed3D 3.0, and open-weights Microsoft TRELLIS 2. Upload your .glb mesh via POST /v1/assets (multipart <= 4 MiB or presigned PUT <= 100 MiB, or reuse an owned prior 3D job output), inspect per-model input rules via GET /v1/models/{provider}/{model}?operation=3d-retexture, check pricing with POST /v1/pricing/estimate, and submit once with a persisted Idempotency-Key.
agentPrompt: |
  Walk me through a 3d-retexture generation on OpenGen ({{ORIGIN}}):
  1. Discover models supporting 3d-retexture via GET {{ORIGIN}}/v1/models?modality=3d&operation=3d-retexture&inputRole=sourceMesh (or MCP find_models with modality="3d", operation="3d-retexture", inputRole="sourceMesh").
  2. Inspect the exact variant via GET {{ORIGIN}}/v1/models/{provider}/{model}?operation=3d-retexture (or MCP get_model with detail="full", e.g. id="meshy/meshy-7-retexture", operation="3d-retexture", detail="full") to verify whether it requires a prompt, image references, or both alongside input.sourceMesh.
  3. Upload the private source .glb mesh via POST {{ORIGIN}}/v1/assets with mediaType="model/gltf-binary" (presigned PUT up to 100 MiB) or reuse an owned prior 3D output via source="job_output", plus any required reference images, confirming state="ready".
  4. Run POST {{ORIGIN}}/v1/pricing/estimate (or MCP estimate_cost) and wait for my confirmation of the selectedRouteId and maxCostMicros budget ceiling.
  5. Persist a unique Idempotency-Key and submit once via POST {{ORIGIN}}/v1/generations (or MCP generate), then poll GET {{ORIGIN}}/v1/generations/{id}/status (or MCP job_get) until deliveryStatus="available".
keywords:
  - 3d-retexture API
  - glb retexture
  - sourceMesh
  - Meshy 7 Retexture
  - Seed3D 3.0
  - TRELLIS 2
  - OpenGen
schemaType: HowTo
supportedOperation: 3d-retexture
reviewedAt: 2026-12-27
mcpTopic: generation
---

OpenGen `3d-retexture` preserves the geometry of an existing workspace-private **`.glb` (`model/gltf-binary`)** mesh supplied in `input.sourceMesh` and synthesizes new diffuse and PBR materials from a text prompt, one or more style reference images, or both.

## 1. Compare `3d-retexture` model requirements

Each retexturing variant requires a verified `.glb` in `input.sourceMesh` and enforces its own conditioning rules:

| Model                                                                           | Route & `3d-retexture` Status                               | Conditioning Inputs alongside `sourceMesh`              | Published Pricing & Resolutions                                              |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------- |
| [Meshy 7 Retexture](/meshy/meshy-7-retexture) (`meshy/meshy-7-retexture`)       | `fal-undisclosed/meshy-meshy-7-retexture` (`live-verified`) | `prompt` and/or `1` image in `references`               | `$0.30 / model` (`2048`/`4096`), `$0.45 / model` (`8192`); optional `pbr`    |
| [Seed3D 3.0](/bytedance/seed3d-3.0) (`bytedance/seed3d-3.0`)                    | `fal-undisclosed/bytedance-seed3d-3.0` (`documented`)       | `1`–`6` reference images in `references` (image-driven) | Token-billed `$0.012 / 1K` tokens (`≈$0.288` at `4096`, `≈$0.432` at `8192`) |
| [TRELLIS 2](/microsoft/trellis-2) (`microsoft/trellis-2`, **MIT open-weights**) | `fal-undisclosed/microsoft-trellis-2` (`documented`)        | `1` reference image in `references`                     | `$0.20 / model` (`resolution: "512"`), `$0.24 / model` (`"1024"`)            |

```bash tab="cURL"
curl --fail-with-body \
  "{{ORIGIN}}/v1/models?modality=3d&operation=3d-retexture&inputRole=sourceMesh"

curl --fail-with-body \
  "{{ORIGIN}}/v1/models/meshy/meshy-7-retexture?operation=3d-retexture"
```

```ts tab="TypeScript"
const origin = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const detail = await fetch(
  `${origin}/v1/models/meshy/meshy-7-retexture?operation=3d-retexture`,
).then((r) => r.json());
console.log(detail.model.generationProfiles[0].commonArguments, detail.routes[0].rates);
```

```python tab="Python"
import os
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
with httpx.Client(timeout=30.0) as client:
    detail = client.get(
        f"{origin}/v1/models/meshy/meshy-7-retexture",
        params={"operation": "3d-retexture"},
    ).raise_for_status().json()
    print(detail["model"]["generationProfiles"][0]["commonArguments"])
```

```json tab="MCP"
{
  "tool": "get_model",
  "arguments": {
    "id": "meshy/meshy-7-retexture",
    "operation": "3d-retexture",
    "detail": "full"
  }
}
```

```bash tab="CLI"
opengen catalog search --modality 3d --operation 3d-retexture --input-role sourceMesh
opengen catalog get meshy/meshy-7-retexture
```

## 2. Upload your private `.glb` mesh (or reuse a prior 3D job output)

OpenGen validates every uploaded `.glb` strictly against the Khronos glTF 2.0 binary container header (`glTF` magic, version `2`, exact byte length, 4-byte-aligned chunks, JSON chunk 0) and rejects plain JSON `.gltf` files or spoofed MIME types.

- For meshes up to **4 MiB**, use single-step `POST /v1/assets` multipart (`type=model/gltf-binary`).
- For meshes larger than `4 MiB` (up to **100 MiB**), use presigned single-PUT (`POST /v1/assets` with `{ "mediaType": "model/gltf-binary", "size": <bytes> }` → direct storage `PUT` → `POST /v1/assets/complete`).
- If the mesh came from an earlier OpenGen `text-to-3d` or `image-to-3d` job, reuse it server-side with `{ "source": "job_output", "sourceJobId": "<job-uuid>", "outputIndex": 0 }`.

```bash tab="cURL"
# Presigned PUT for local .glb meshes up to 100 MiB
FILE_SIZE=$(wc -c < statue.glb | tr -d ' ')
PLAN=$(curl --fail-with-body -X POST "{{ORIGIN}}/v1/assets" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -d "{\"mediaType\":\"model/gltf-binary\",\"size\":$FILE_SIZE}")

ASSET_KEY=$(printf '%s' "$PLAN" | jq -r '.key')
UPLOAD_URL=$(printf '%s' "$PLAN" | jq -r '.uploadUrl')

printf '%s' "$PLAN" \
  | jq -r '.headers | to_entries[] | "header = " + ("\(.key): \(.value)" | @json)' \
  | curl --fail -X PUT "$UPLOAD_URL" -K - --data-binary @statue.glb

curl --fail-with-body -X POST "{{ORIGIN}}/v1/assets/complete" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -d "{\"key\":\"$ASSET_KEY\"}"
```

```ts tab="TypeScript"
import { readFile } from 'node:fs/promises';

const origin = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const apiHeaders = {
  Authorization: `Bearer ${process.env.OPENGEN_API_KEY}`,
  'Content-Type': 'application/json',
};

const bytes = await readFile('./statue.glb');
const plan = await fetch(`${origin}/v1/assets`, {
  method: 'POST',
  headers: apiHeaders,
  body: JSON.stringify({ mediaType: 'model/gltf-binary', size: bytes.byteLength }),
}).then((r) => r.json());

const putRes = await fetch(plan.uploadUrl, {
  method: 'PUT',
  headers: plan.headers,
  body: bytes,
  redirect: 'error',
});
if (!putRes.ok) throw new Error(`Storage PUT failed (${putRes.status})`);

const sourceAsset = await fetch(`${origin}/v1/assets/complete`, {
  method: 'POST',
  headers: apiHeaders,
  body: JSON.stringify({ key: plan.key }),
}).then((r) => r.json());
console.log(sourceAsset.assetKey, sourceAsset.state);
```

```python tab="Python"
import os
from pathlib import Path
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
auth = {"Authorization": f"Bearer {os.environ['OPENGEN_API_KEY']}"}
data = Path("statue.glb").read_bytes()

with httpx.Client(timeout=60.0) as client:
    plan = client.post(
        f"{origin}/v1/assets",
        headers=auth,
        json={"mediaType": "model/gltf-binary", "size": len(data)},
    ).raise_for_status().json()
    client.put(plan["uploadUrl"], headers=plan["headers"], content=data, follow_redirects=False).raise_for_status()
    source_asset = client.post(
        f"{origin}/v1/assets/complete",
        headers=auth,
        json={"key": plan["key"]},
    ).raise_for_status().json()
    print(source_asset["assetKey"], source_asset["state"])
```

```json tab="MCP"
{
  "tool": "upload_asset",
  "arguments": {
    "source": "presign_prepare",
    "mediaType": "model/gltf-binary",
    "size": 8388608
  }
}
```

```bash tab="CLI"
opengen upload /absolute/path/statue.glb --media-type model/gltf-binary
```

## 3. Estimate cost and submit the retexture request

Attach the ready `.glb` handle under `input.sourceMesh` and specify your prompt (and/or reference image, depending on the model). Run `POST /v1/pricing/estimate` before submitting once with a persisted `Idempotency-Key`.

```bash tab="cURL"
set -eu
umask 077
if [ -e retexture-submission.key ]; then
  echo "Existing retexture-submission.key found; recover read-only via GET /v1/generations/lookup before replacing retexture-request.json." >&2
  exit 1
fi
rm -f retexture-request.json
cat <<'JSON' > retexture-request.json
{
  "modelId": "meshy/meshy-7-retexture",
  "operation": "3d-retexture",
  "input": {
    "sourceMesh": {
      "assetKey": "inputs/YOUR_WORKSPACE/RETURNED_MESH_UUID.glb"
    },
    "prompt": "Hand-hammered oxidized bronze with subtle verdigris patina in the recessed grooves.",
    "textureResolution": "4096",
    "pbr": true,
    "outputFormat": "glb"
  },
  "routeId": "fal-undisclosed/meshy-meshy-7-retexture",
  "billing": "managed",
  "maxCostMicros": 350000
}
JSON
chmod 600 retexture-request.json

curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/pricing/estimate" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  --data @retexture-request.json
```

```json tab="MCP"
{
  "tool": "estimate_cost",
  "arguments": {
    "modelId": "meshy/meshy-7-retexture",
    "operation": "3d-retexture",
    "input": {
      "sourceMesh": {
        "assetKey": "inputs/YOUR_WORKSPACE/RETURNED_MESH_UUID.glb"
      },
      "prompt": "Hand-hammered oxidized bronze with subtle verdigris patina in the recessed grooves.",
      "textureResolution": "4096",
      "pbr": true,
      "outputFormat": "glb"
    },
    "routeId": "fal-undisclosed/meshy-meshy-7-retexture",
    "billing": "managed",
    "maxCostMicros": 350000
  }
}
```

```bash tab="CLI"
opengen pricing estimate --input retexture-request.json
```

### Submit once after reviewing the estimate

```bash tab="cURL"
set -eu
umask 077
if [ -e retexture-submission.key ]; then
  echo "Existing retexture-submission.key found; recover read-only via GET /v1/generations/lookup before creating a new submission." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="retex-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > retexture-submission.key)

curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/generations" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $IDEMPOTENCY_KEY" \
  --data @retexture-request.json > retexture-receipt.json
```

```ts tab="TypeScript"
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const retexturePayload = {
  modelId: 'meshy/meshy-7-retexture',
  operation: '3d-retexture',
  input: {
    sourceMesh: { assetKey: sourceAsset.assetKey },
    prompt: 'Hand-hammered oxidized bronze with subtle verdigris patina in the recessed grooves.',
    textureResolution: '4096',
    pbr: true,
    outputFormat: 'glb',
  },
  routeId: 'fal-undisclosed/meshy-meshy-7-retexture',
  billing: 'managed',
  maxCostMicros: 350000,
} as const;

const headers = {
  Authorization: `Bearer ${process.env.OPENGEN_API_KEY}`,
  'Content-Type': 'application/json',
};

const estRes = await fetch(`${origin}/v1/pricing/estimate`, {
  method: 'POST',
  headers,
  body: JSON.stringify(retexturePayload),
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
  const idempotencyKey = `retex-${randomUUID()}`;
  await writeFile(
    'retexture-submission.json',
    JSON.stringify({ idempotencyKey, payload: retexturePayload }, null, 2),
    { mode: 0o600, flag: 'wx' },
  );
  const genRes = await fetch(`${origin}/v1/generations`, {
    method: 'POST',
    headers: { ...headers, 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(retexturePayload),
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

retexture_payload = {
    "modelId": "meshy/meshy-7-retexture",
    "operation": "3d-retexture",
    "input": {
        "sourceMesh": {"assetKey": source_asset["assetKey"]},
        "prompt": "Hand-hammered oxidized bronze with subtle verdigris patina in the recessed grooves.",
        "textureResolution": "4096",
        "pbr": True,
        "outputFormat": "glb",
    },
    "routeId": "fal-undisclosed/meshy-meshy-7-retexture",
    "billing": "managed",
    "maxCostMicros": 350000,
}

with httpx.Client(timeout=45.0) as client:
    estimate = client.post(
        f"{origin}/v1/pricing/estimate",
        headers=auth,
        json=retexture_payload,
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
        idempotency_key = f"retex-{uuid.uuid4()}"
        fd = os.open("retexture-submission.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump({"idempotencyKey": idempotency_key, "payload": retexture_payload}, handle, indent=2)
        job = client.post(
            f"{origin}/v1/generations",
            headers={**auth, "Idempotency-Key": idempotency_key},
            json=retexture_payload,
        ).raise_for_status().json()
        print(job["id"], job["status"])
```

```json tab="MCP"
{
  "tool": "generate",
  "arguments": {
    "idempotencyKey": "retex-example-001",
    "modelId": "meshy/meshy-7-retexture",
    "operation": "3d-retexture",
    "input": {
      "sourceMesh": {
        "assetKey": "inputs/YOUR_WORKSPACE/RETURNED_MESH_UUID.glb"
      },
      "prompt": "Hand-hammered oxidized bronze with subtle verdigris patina in the recessed grooves.",
      "textureResolution": "4096",
      "pbr": true,
      "outputFormat": "glb"
    },
    "routeId": "fal-undisclosed/meshy-meshy-7-retexture",
    "billing": "managed",
    "maxCostMicros": 350000
  }
}
```

```bash tab="CLI"
set -eu
umask 077
if [ -e retexture-submission.key ]; then
  echo "Existing retexture-submission.key found; run 'opengen job recover --idempotency-key \"\$(cat retexture-submission.key)\"' before creating a new submission." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="retex-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > retexture-submission.key)
opengen generate --input retexture-request.json --idempotency-key "$IDEMPOTENCY_KEY" > retexture-receipt.json
JOB_ID="$(jq -r '.id' retexture-receipt.json)"
opengen job wait "$JOB_ID"
opengen job get "$JOB_ID"
```

## 4. Poll and download your retextured `.glb`

Follow status via `GET /v1/generations/{id}/status?waitMs=25000` (or MCP `job_get`) until `deliveryStatus: "available"`, then fetch the fresh signed `/media/v1....glb` link from `GET /v1/generations/{id}`.

## Next steps

- Auto-rig a character mesh for animation in [3D Auto-Rigging](/docs/guides/3d-rig).
- Learn more about `.glb` container validation and presigned uploads in [Private Assets](/docs/assets).
