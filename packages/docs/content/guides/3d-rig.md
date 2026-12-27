---
slug: 3d-rig
path: /docs/guides/3d-rig
section: guides
order: 16
title: 3D Auto-Rigging API — Skeletons for .glb Meshes | OpenGen
h1: Auto-rig .glb 3D character meshes for animation
description: Upload a private .glb character mesh via sourceMesh and generate a rigged .glb skeleton using Meshy Rigging or Hyper3D Rigging with budget caps and polling.
summary: OpenGen 3d-rig adds an animation-ready skeletal rig and skin weights to a workspace-private glTF 2.0 binary (.glb) character mesh passed in input.sourceMesh across Meshy Rigging and Hyper3D Rigging ($0.20 / model on fal). Upload your .glb via POST /v1/assets (or reuse a prior OpenGen 3D output generated in A-pose or T-pose), run POST /v1/pricing/estimate, and submit once with a persisted Idempotency-Key.
agentPrompt: |
  Walk me through a 3d-rig generation on OpenGen ({{ORIGIN}}):
  1. Discover rigging models via GET {{ORIGIN}}/v1/models?modality=3d&operation=3d-rig&inputRole=sourceMesh (or MCP find_models with modality="3d", operation="3d-rig", inputRole="sourceMesh").
  2. Inspect the exact variant via GET {{ORIGIN}}/v1/models/{provider}/{model}?operation=3d-rig (or MCP get_model with detail="full", e.g. id="meshy/meshy-rigging", operation="3d-rig", detail="full"). Note that 3d-rig takes input.sourceMesh (.glb) only and forbids prompt or texture fields.
  3. Upload the private character .glb mesh via POST {{ORIGIN}}/v1/assets (mediaType="model/gltf-binary", presigned PUT up to 100 MiB) or reuse an owned prior 3D job output via source="job_output", and confirm state="ready".
  4. Run POST {{ORIGIN}}/v1/pricing/estimate (or MCP estimate_cost) and wait for my confirmation of the route and maxCostMicros budget cap.
  5. Persist a unique Idempotency-Key and submit once via POST {{ORIGIN}}/v1/generations (or MCP generate), then poll GET {{ORIGIN}}/v1/generations/{id}/status (or MCP job_get) until deliveryStatus="available" and share the rigged .glb download URL and expiresAt.
keywords:
  - 3d-rig API
  - auto-rigging
  - glb skeleton
  - Meshy Rigging
  - Hyper3D Rigging
  - sourceMesh
  - OpenGen
schemaType: HowTo
supportedOperation: 3d-rig
reviewedAt: 2026-12-27
mcpTopic: generation
---

OpenGen `3d-rig` automatically generates an animation-ready skeletal rig and vertex skin weights for a workspace-private **`.glb` (`model/gltf-binary`)** character mesh supplied in `input.sourceMesh`.

For best rigging quality, start from a clean, compact polygon humanoid character `.glb` generated in **A-pose or T-pose** (for example using `pose: "t-pose"` or `pose: "a-pose"` on [Meshy 7.5](/meshy/meshy-7.5) or [Rodin V2.5](/hyper3d/rodin-2.5); avoid point-cloud `.glb`s or overly dense raw meshes, which auto-riggers reject with `invalid_request`). Note that `3d-rig` accepts `input.sourceMesh` and `outputFormat: "glb"` only — `prompt`, `references`, `texture`, and `pbr` are rejected upfront by schema validation.

## 1. Compare `3d-rig` models

| Model                                                         | Route (`live-verified`)               | Published Rate  | Accepted `input` Fields                      |
| ------------------------------------------------------------- | ------------------------------------- | --------------- | -------------------------------------------- |
| [Meshy Rigging](/meshy/meshy-rigging) (`meshy/meshy-rigging`) | `fal-undisclosed/meshy-meshy-rigging` | `$0.20 / model` | `sourceMesh` (`.glb`), `outputFormat: "glb"` |
| [Hyper3D Rigging](/hyper3d/rigging) (`hyper3d/rigging`)       | `fal-undisclosed/hyper3d-rigging`     | `$0.20 / model` | `sourceMesh` (`.glb`), `outputFormat: "glb"` |

```bash tab="cURL"
curl --fail-with-body \
  "{{ORIGIN}}/v1/models?modality=3d&operation=3d-rig&inputRole=sourceMesh"

curl --fail-with-body \
  "{{ORIGIN}}/v1/models/meshy/meshy-rigging?operation=3d-rig"
```

```ts tab="TypeScript"
const origin = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const detail = await fetch(`${origin}/v1/models/meshy/meshy-rigging?operation=3d-rig`).then((r) =>
  r.json(),
);
console.log(detail.model.generationProfiles[0].commonArguments, detail.routes[0].rates);
```

```python tab="Python"
import os
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
with httpx.Client(timeout=30.0) as client:
    detail = client.get(
        f"{origin}/v1/models/meshy/meshy-rigging",
        params={"operation": "3d-rig"},
    ).raise_for_status().json()
    print(detail["model"]["generationProfiles"][0]["commonArguments"])
```

```json tab="MCP"
{
  "tool": "get_model",
  "arguments": {
    "id": "meshy/meshy-rigging",
    "operation": "3d-rig",
    "detail": "full"
  }
}
```

```bash tab="CLI"
opengen catalog search --modality 3d --operation 3d-rig --input-role sourceMesh
opengen catalog get meshy/meshy-rigging
```

## 2. Upload your character `.glb` or reuse a prior 3D job output

Reuse a completed OpenGen character `.glb` directly server-side via `source: "job_output"`, or upload a local `.glb` up to **100 MiB** via presigned single-PUT (`mediaType: "model/gltf-binary"`):

```bash tab="cURL"
# Reuse a completed OpenGen 3D character job output without re-uploading bytes
curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/assets" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: reuse-mesh-$(uuidgen | tr '[:upper:]' '[:lower:]')" \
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
  headers: { ...auth, 'Idempotency-Key': `reuse-mesh-${randomUUID()}` },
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
        headers={**auth, "Idempotency-Key": f"reuse-mesh-{uuid.uuid4()}"},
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
    "idempotencyKey": "reuse-mesh-001"
  }
}
```

```bash tab="CLI"
# Or upload a local .glb character mesh directly (up to 100 MiB)
opengen upload /absolute/path/character-tpose.glb --media-type model/gltf-binary
```

## 3. Estimate cost and submit the auto-rigging job

Run `POST /v1/pricing/estimate` first to verify eligibility and confirm the `$0.20` (`200000` micro-USD) flat tariff, then submit once with a persisted `Idempotency-Key`.

```bash tab="cURL"
set -eu
umask 077
if [ -e rig-submission.key ]; then
  echo "Existing rig-submission.key found; recover read-only via GET /v1/generations/lookup before replacing rig-request.json." >&2
  exit 1
fi
rm -f rig-request.json
cat <<'JSON' > rig-request.json
{
  "modelId": "meshy/meshy-rigging",
  "operation": "3d-rig",
  "input": {
    "sourceMesh": {
      "assetKey": "inputs/YOUR_WORKSPACE/RETURNED_MESH_UUID.glb"
    },
    "outputFormat": "glb"
  },
  "routeId": "fal-undisclosed/meshy-meshy-rigging",
  "billing": "managed",
  "maxCostMicros": 250000
}
JSON
chmod 600 rig-request.json

curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/pricing/estimate" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  --data @rig-request.json
```

```json tab="MCP"
{
  "tool": "estimate_cost",
  "arguments": {
    "modelId": "meshy/meshy-rigging",
    "operation": "3d-rig",
    "input": {
      "sourceMesh": {
        "assetKey": "inputs/YOUR_WORKSPACE/RETURNED_MESH_UUID.glb"
      },
      "outputFormat": "glb"
    },
    "routeId": "fal-undisclosed/meshy-meshy-rigging",
    "billing": "managed",
    "maxCostMicros": 250000
  }
}
```

```bash tab="CLI"
opengen pricing estimate --input rig-request.json
```

### Submit once after reviewing the estimate

```bash tab="cURL"
set -eu
umask 077
if [ -e rig-submission.key ]; then
  echo "Existing rig-submission.key found; recover read-only via GET /v1/generations/lookup before creating a new submission." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="rig-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > rig-submission.key)

curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/generations" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $IDEMPOTENCY_KEY" \
  --data @rig-request.json > rig-receipt.json
```

```ts tab="TypeScript"
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const rigPayload = {
  modelId: 'meshy/meshy-rigging',
  operation: '3d-rig',
  input: {
    sourceMesh: { assetKey: reused.assetKey },
    outputFormat: 'glb',
  },
  routeId: 'fal-undisclosed/meshy-meshy-rigging',
  billing: 'managed',
  maxCostMicros: 250000,
} as const;

const estRes = await fetch(`${origin}/v1/pricing/estimate`, {
  method: 'POST',
  headers: auth,
  body: JSON.stringify(rigPayload),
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
  const idempotencyKey = `rig-${randomUUID()}`;
  await writeFile(
    'rig-submission.json',
    JSON.stringify({ idempotencyKey, payload: rigPayload }, null, 2),
    { mode: 0o600, flag: 'wx' },
  );
  const genRes = await fetch(`${origin}/v1/generations`, {
    method: 'POST',
    headers: { ...auth, 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(rigPayload),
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

rig_payload = {
    "modelId": "meshy/meshy-rigging",
    "operation": "3d-rig",
    "input": {
        "sourceMesh": {"assetKey": reused["assetKey"]},
        "outputFormat": "glb",
    },
    "routeId": "fal-undisclosed/meshy-meshy-rigging",
    "billing": "managed",
    "maxCostMicros": 250000,
}

with httpx.Client(timeout=45.0) as client:
    estimate = client.post(
        f"{origin}/v1/pricing/estimate",
        headers=auth,
        json=rig_payload,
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
        idempotency_key = f"rig-{uuid.uuid4()}"
        fd = os.open("rig-submission.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump({"idempotencyKey": idempotency_key, "payload": rig_payload}, handle, indent=2)
        job = client.post(
            f"{origin}/v1/generations",
            headers={**auth, "Idempotency-Key": idempotency_key},
            json=rig_payload,
        ).raise_for_status().json()
        print(job["id"], job["status"])
```

```json tab="MCP"
{
  "tool": "generate",
  "arguments": {
    "idempotencyKey": "rig-example-001",
    "modelId": "meshy/meshy-rigging",
    "operation": "3d-rig",
    "input": {
      "sourceMesh": {
        "assetKey": "inputs/YOUR_WORKSPACE/RETURNED_MESH_UUID.glb"
      },
      "outputFormat": "glb"
    },
    "routeId": "fal-undisclosed/meshy-meshy-rigging",
    "billing": "managed",
    "maxCostMicros": 250000
  }
}
```

```bash tab="CLI"
set -eu
umask 077
if [ -e rig-submission.key ]; then
  echo "Existing rig-submission.key found; run 'opengen job recover --idempotency-key \"\$(cat rig-submission.key)\"' before creating a new submission." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="rig-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > rig-submission.key)
opengen generate --input rig-request.json --idempotency-key "$IDEMPOTENCY_KEY" > rig-receipt.json
JOB_ID="$(jq -r '.id' rig-receipt.json)"
opengen job wait "$JOB_ID"
opengen job get "$JOB_ID"
```

## 4. Poll and retrieve your rigged `.glb`

Follow status via `GET /v1/generations/{id}/status?waitMs=25000` (or MCP `job_get`) until `deliveryStatus: "available"`, then fetch the signed `/media/v1....glb` download URL from `GET /v1/generations/{id}`.

## Next steps

- Generate an A-pose or T-pose character from text in [Text to 3D](/docs/guides/text-to-3d) or from turnaround photos in [Image to 3D](/docs/guides/image-to-3d).
- Reskin the character mesh before or after rigging in [3D Retexturing](/docs/guides/3d-retexture).
