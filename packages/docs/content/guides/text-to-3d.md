---
slug: text-to-3d
path: /docs/guides/text-to-3d
section: guides
order: 13
title: Text-to-3D API — .glb Meshes, Schemas & Pricing | OpenGen
h1: Generate 3D meshes from text prompts
description: Generate private .glb 3D assets from text prompts across Tripo, Meshy, Hunyuan 3D, and Hyper3D Rodin with exact schemas, cost estimates, and safe polling.
summary: OpenGen text-to-3d generates verified glTF 2.0 binary (.glb) 3D models from text prompts across Tripo H3.5, Tripo H3.1, Meshy 7.5, Tencent Hunyuan 3D 3.6 & 3.1, and Hyper3D Rodin routes on fal, Runway, Replicate, and BytePlus. Inspect per-model geometry, topology, faceCount, texture, PBR, and pose options via GET /v1/models/{provider}/{model}?operation=text-to-3d, run POST /v1/pricing/estimate, submit once with a persisted Idempotency-Key, and download the private signed .glb output.
agentPrompt: |
  Walk me through a text-to-3d generation on OpenGen ({{ORIGIN}}):
  1. Discover text-to-3d models via GET {{ORIGIN}}/v1/models?modality=3d&operation=text-to-3d (or MCP find_models with modality="3d", operation="text-to-3d", or collection="3d-generation").
  2. Inspect the chosen exact variant's geometryQuality, topology, faceCount, texture, pbr, textureResolution, and pose capabilities plus published per-model pricing via GET {{ORIGIN}}/v1/models/{provider}/{model}?operation=text-to-3d (or MCP get_model with detail="full", e.g. id="tripo/tripo-h3.5", operation="text-to-3d", detail="full").
  3. Run a stateless dry-run estimate via POST {{ORIGIN}}/v1/pricing/estimate (or MCP estimate_cost) and present the selectedRouteId, estimatedCostMicros, recommendedMaxCostMicros, and workspaceEligibility.
  4. Wait for my confirmation of the exact route and maxCostMicros cap before submitting.
  5. Persist a unique Idempotency-Key and submit once via POST {{ORIGIN}}/v1/generations (or MCP generate), poll GET {{ORIGIN}}/v1/generations/{id}/status (or MCP job_get) until deliveryStatus="available", and share the job ID, private .glb download URL, and expiresAt.
keywords: [text-to-3d API, AI 3D generation, glb, Tripo H3.5, Meshy 7.5, Hunyuan 3D, Rodin, OpenGen]
schemaType: HowTo
supportedOperation: text-to-3d
reviewedAt: 2026-12-27
mcpTopic: generation
---

OpenGen `text-to-3d` turns a text prompt into a workspace-private, container-verified **glTF 2.0 binary (`.glb`, `model/gltf-binary`)** 3D mesh across multiple providers while keeping per-model geometry controls, option-tiered tariffs (`unit: "model"`), and privacy disclosures explicit before you spend.

Every 3D job uses the same canonical `{ modelId, operation: "text-to-3d", input }` envelope as image, video, and audio jobs, and runs asynchronously on OpenGen's durable worker pool. Supported 3D options (`geometryQuality`, `topology`, `faceCount`, `texture`, `pbr`, `textureResolution`, `pose`, `seed`) vary by exact variant and route — inspect `GET /v1/models/{provider}/{model}?operation=text-to-3d` (or MCP `get_model`) before submitting so unsupported fields fail fast instead of being silently ignored.

## 1. Compare `text-to-3d` models, options, and multi-provider routes

Compare flagship `text-to-3d` variants and their route-specific capabilities:

| Model                                                                                                                   | Serving Routes & Support Status                                                                            | Default Published Rate              | Key `input` Controls                                                                            |
| ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------- |
| [Tripo H3.5](/tripo/tripo-h3.5) (`tripo/tripo-h3.5`)                                                                    | `fal-undisclosed/tripo-tripo-h3.5` (`live-verified`)                                                       | `$0.40 / model`                     | `geometryQuality` (`standard`/`high`), `faceCount` (`1K`–`5M`), `texture`, `pbr`, `1024`–`8192` |
| [Tripo H3.1](/tripo/tripo-h3.1) (`tripo/tripo-h3.1`)                                                                    | `fal-undisclosed/tripo-tripo-h3.1` (`live-verified`), `runway-undisclosed/tripo-tripo-h3.1` (`documented`) | `$0.20 / model`                     | `geometryQuality`, `topology: "triangle"` (`.glb`), `faceCount` (`1K`–`2M`), `texture`, `pbr`   |
| [Meshy 7.5](/meshy/meshy-7.5) (`meshy/meshy-7.5`)                                                                       | `fal-undisclosed/meshy-meshy-7.5` (`live-verified`)                                                        | `$1.20 / model`                     | `geometryQuality`, `topology` (`triangle`/`quad`), `faceCount` (`100`–`300K`), `pbr`, `pose`    |
| [Hunyuan 3D 3.6](/tencent/hunyuan-3d-3.6) (`tencent/hunyuan-3d-3.6`)                                                    | `replicate-undisclosed/tencent-hunyuan-3d-3.6` (`live-verified`), `fal-undisclosed/...` (`documented`)     | `$0.50` (Replicate) / `$1.40` (fal) | `texture`, `pbr`, `faceCount` (`1K`–`2M`), `textureResolution` (`2048`–`8192` on fal)           |
| [Hunyuan 3D 3.1 Pro](/tencent/hunyuan-3d-3.1?variant=tencent%2Fhunyuan-3d-3.1-pro) (`tencent/hunyuan-3d-3.1-pro`)       | `fal` (`live-verified`), `runway` (`documented`), `replicate` (`documented`)                               | `$0.38`–`$0.50 / model`             | `texture`, `pbr`, `faceCount` (`40K`–`1.5M`, gated on Replicate)                                |
| [Hunyuan 3D 3.1 Rapid](/tencent/hunyuan-3d-3.1?variant=tencent%2Fhunyuan-3d-3.1-rapid) (`tencent/hunyuan-3d-3.1-rapid`) | `fal-undisclosed/tencent-hunyuan-3d-3.1-rapid` (`live-verified`)                                           | `$0.30 / model`                     | Fast geometry-only `.glb` (prompts `≤ 200` chars); use 3.1 Pro for textured `.glb`              |
| [Rodin V2.5](/hyper3d/rodin-2.5) (`hyper3d/rodin-2.5`, `hyper3d/rodin-2.5-fast`)                                        | `fal-undisclosed/hyper3d-rodin-2.5` (`live-verified`), `...-fast` (`live-verified`)                        | `$0.40` / `$0.10`                   | `geometryQuality` (`draft`–`ultra`), `topology`, `faceCount`, `pbr`, `pose` (`a-pose`/`t-pose`) |
| [Rodin Gen-2](/hyper3d/rodin-2) (`hyper3d/rodin-2`)                                                                     | `byteplus-modelark-ap-southeast-1/...` (`live-verified`), `fal` (`documented`), `replicate` (`documented`) | `$0.399`–`$0.40 / model`            | `geometryQuality`, `topology`, `faceCount`, `pbr`, `pose` (`HighPack` gated on Replicate)       |

> [!NOTE]
> fal removes both Hunyuan 3D 3.1 models on February 8, 2027. OpenGen takes no new jobs on those two fal routes from February 7, 2027, 00:00 UTC. Hunyuan 3D 3.1 Pro then runs on Runway or Replicate. Only fal serves 3.1 Rapid, and fal recommends [Hunyuan 3D 3.6](/tencent/hunyuan-3d-3.6) instead.

```bash tab="cURL"
# Discover all 3D models supporting text-to-3d
curl --fail-with-body \
  "{{ORIGIN}}/v1/models?modality=3d&operation=text-to-3d"

# Inspect Tripo H3.5 exact schema, options, and published pricing
curl --fail-with-body \
  "{{ORIGIN}}/v1/models/tripo/tripo-h3.5?operation=text-to-3d"
```

```ts tab="TypeScript"
const origin = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const detail = await fetch(`${origin}/v1/models/tripo/tripo-h3.5?operation=text-to-3d`).then((r) =>
  r.json(),
);
console.log(detail.model.generationProfiles[0].capabilities, detail.routes.length);
```

```python tab="Python"
import os
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
with httpx.Client(timeout=30.0) as client:
    detail = client.get(
        f"{origin}/v1/models/tripo/tripo-h3.5",
        params={"operation": "text-to-3d"},
    ).raise_for_status().json()
    print(detail["model"]["generationProfiles"][0]["capabilities"], len(detail["routes"]))
```

```json tab="MCP"
{
  "tool": "get_model",
  "arguments": {
    "id": "tripo/tripo-h3.5",
    "operation": "text-to-3d",
    "detail": "full"
  }
}
```

```bash tab="CLI"
opengen catalog search --modality 3d --operation text-to-3d
opengen catalog get tripo/tripo-h3.5
opengen pricing --model tripo/tripo-h3.5 --operation text-to-3d
```

## 2. Estimate option-tiered pricing before submitting

3D tariffs often vary with `texture`, `pbr`, `geometryQuality`, `textureResolution`, and custom `faceCount` (for example, `tripo/tripo-h3.5` costs `$0.30` untextured, `$0.40` standard textured, `$0.50` at `2048`, `$0.60` at `8192`, plus `$0.15` for `geometryQuality: "high"`). Always run `POST /v1/pricing/estimate` with your exact options so OpenGen calculates the exact managed reservation before you submit.

```bash tab="cURL"
set -eu
umask 077
if [ -e t23d-submission.key ]; then
  echo "Existing t23d-submission.key found; recover read-only via GET /v1/generations/lookup before replacing t23d-request.json." >&2
  exit 1
fi
rm -f t23d-request.json
cat <<'JSON' > t23d-request.json
{
  "modelId": "tripo/tripo-h3.5",
  "operation": "text-to-3d",
  "input": {
    "prompt": "A weathered brass compass with an etched nautical dial and hinged lid, clean game-ready prop.",
    "geometryQuality": "standard",
    "texture": true,
    "pbr": true,
    "textureResolution": "1024",
    "outputFormat": "glb"
  },
  "routeId": "fal-undisclosed/tripo-tripo-h3.5",
  "billing": "managed",
  "maxCostMicros": 450000
}
JSON
chmod 600 t23d-request.json

curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/pricing/estimate" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  --data @t23d-request.json
```

```json tab="MCP"
{
  "tool": "estimate_cost",
  "arguments": {
    "modelId": "tripo/tripo-h3.5",
    "operation": "text-to-3d",
    "input": {
      "prompt": "A weathered brass compass with an etched nautical dial and hinged lid, clean game-ready prop.",
      "geometryQuality": "standard",
      "texture": true,
      "pbr": true,
      "textureResolution": "1024",
      "outputFormat": "glb"
    },
    "routeId": "fal-undisclosed/tripo-tripo-h3.5",
    "billing": "managed",
    "maxCostMicros": 450000
  }
}
```

```bash tab="CLI"
opengen pricing estimate --input t23d-request.json
```

## 3. Submit once and poll for verified `.glb` delivery

Because 3D mesh synthesis typically takes 20 seconds to 2 minutes, omit `Prefer: wait` and follow progress with `GET /v1/generations/{id}/status?waitMs=25000` (or SSE `/events` / per-request webhooks). OpenGen downloads the upstream `.glb`, verifies its glTF 2.0 binary header and chunk framing, archives it into workspace-private storage, and emits a signed `/media/v1....glb` link once `deliveryStatus: "available"`.

```bash tab="cURL"
set -eu
umask 077
if [ -e t23d-submission.key ]; then
  echo "Existing t23d-submission.key found; recover read-only via GET /v1/generations/lookup before creating a new submission." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="t23d-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > t23d-submission.key)

curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/generations" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $IDEMPOTENCY_KEY" \
  --data @t23d-request.json > t23d-receipt.json

JOB_ID="$(jq -r '.id' t23d-receipt.json)"
curl --fail-with-body \
  "{{ORIGIN}}/v1/generations/$JOB_ID/status?waitMs=25000" \
  -H "Authorization: Bearer $OPENGEN_API_KEY"
```

```ts tab="TypeScript"
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const origin = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const auth = {
  Authorization: `Bearer ${process.env.OPENGEN_API_KEY}`,
  'Content-Type': 'application/json',
};

const t23dPayload = {
  modelId: 'tripo/tripo-h3.5',
  operation: 'text-to-3d',
  input: {
    prompt:
      'A weathered brass compass with an etched nautical dial and hinged lid, clean game-ready prop.',
    geometryQuality: 'standard',
    texture: true,
    pbr: true,
    textureResolution: '1024',
    outputFormat: 'glb',
  },
  routeId: 'fal-undisclosed/tripo-tripo-h3.5',
  billing: 'managed',
  maxCostMicros: 450000,
} as const;

const estRes = await fetch(`${origin}/v1/pricing/estimate`, {
  method: 'POST',
  headers: auth,
  body: JSON.stringify(t23dPayload),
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
  const idempotencyKey = `t23d-${randomUUID()}`;
  await writeFile(
    't23d-submission.json',
    JSON.stringify({ idempotencyKey, payload: t23dPayload }, null, 2),
    { mode: 0o600, flag: 'wx' },
  );
  const genRes = await fetch(`${origin}/v1/generations`, {
    method: 'POST',
    headers: { ...auth, 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(t23dPayload),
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

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
auth = {"Authorization": f"Bearer {os.environ['OPENGEN_API_KEY']}"}
t23d_payload = {
    "modelId": "tripo/tripo-h3.5",
    "operation": "text-to-3d",
    "input": {
        "prompt": "A weathered brass compass with an etched nautical dial and hinged lid, clean game-ready prop.",
        "geometryQuality": "standard",
        "texture": True,
        "pbr": True,
        "textureResolution": "1024",
        "outputFormat": "glb",
    },
    "routeId": "fal-undisclosed/tripo-tripo-h3.5",
    "billing": "managed",
    "maxCostMicros": 450000,
}

with httpx.Client(timeout=45.0) as client:
    estimate = client.post(
        f"{origin}/v1/pricing/estimate",
        headers=auth,
        json=t23d_payload,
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
        idempotency_key = f"t23d-{uuid.uuid4()}"
        fd = os.open("t23d-submission.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump({"idempotencyKey": idempotency_key, "payload": t23d_payload}, handle, indent=2)
        job = client.post(
            f"{origin}/v1/generations",
            headers={**auth, "Idempotency-Key": idempotency_key},
            json=t23d_payload,
        ).raise_for_status().json()
        print(job["id"], job["status"])
```

```json tab="MCP"
{
  "tool": "generate",
  "arguments": {
    "idempotencyKey": "t23d-example-001",
    "modelId": "tripo/tripo-h3.5",
    "operation": "text-to-3d",
    "input": {
      "prompt": "A weathered brass compass with an etched nautical dial and hinged lid, clean game-ready prop.",
      "geometryQuality": "standard",
      "texture": true,
      "pbr": true,
      "textureResolution": "1024",
      "outputFormat": "glb"
    },
    "routeId": "fal-undisclosed/tripo-tripo-h3.5",
    "billing": "managed",
    "maxCostMicros": 450000
  }
}
```

```bash tab="CLI"
set -eu
umask 077
if [ -e t23d-submission.key ]; then
  echo "Existing t23d-submission.key found; run 'opengen job recover --idempotency-key \"\$(cat t23d-submission.key)\"' before creating a new submission." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="t23d-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > t23d-submission.key)
opengen generate --input t23d-request.json --idempotency-key "$IDEMPOTENCY_KEY" > t23d-receipt.json
JOB_ID="$(jq -r '.id' t23d-receipt.json)"
opengen job wait "$JOB_ID"
opengen job get "$JOB_ID"
```

## 4. Download, inspect, and chain your `.glb` output

Once `deliveryStatus: "available"`, download the private `.glb` from the signed URL returned by `GET /v1/generations/{id}` (using `curl -L` since `.glb` files larger than `3.5 MiB` redirect via `302 Found` to short-lived private storage). You can also chain any completed `.glb` output straight into [3D Retexturing](/docs/guides/3d-retexture) or [3D Auto-Rigging](/docs/guides/3d-rig) without downloading and re-uploading bytes by reusing it via `POST /v1/assets` with `{ "source": "job_output", "sourceJobId": "<jobId>", "outputIndex": 0 }`.

> [!NOTE]
> C2PA Content Credentials do not define a glTF/GLB container embedding standard, so OpenGen returns `provenance.status: "unavailable"` (`reason: "unsupported_media_type"`) on `.glb` outputs cleanly while still enforcing strict glTF 2.0 binary container validation and SHA-256 verification.

## Next steps

- Start from 1 to 8 concept photos or orthographic turnarounds in [Image to 3D](/docs/guides/image-to-3d).
- Reskin an existing `.glb` mesh with new PBR materials in [3D Retexturing](/docs/guides/3d-retexture).
- Add an animation skeleton to a character mesh in [3D Auto-Rigging](/docs/guides/3d-rig).
