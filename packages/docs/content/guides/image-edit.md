---
slug: image-edit
path: /docs/guides/image-edit
section: guides
order: 2
title: Image Editing API — Masks, Refs & Schemas | OpenGen
h1: Edit images with private references and masks
description: Upload private source images and optional masks to OpenGen, inspect per-model edit schemas and cost estimates, and edit images across supported variants safely.
summary: OpenGen image editing pairs workspace-private uploaded assets with per-model generationProfiles schemas. Upload your source image via POST /v1/assets to receive a ready assetKey, inspect each model's reference caps, mask support, and model-specific fields via GET /v1/models/{provider}/{model}?operation=image-edit (or MCP get_model), check pricing with POST /v1/pricing/estimate, and submit once with a persisted Idempotency-Key so retries never double-bill.
agentPrompt: |
  Walk me through an image-edit generation on OpenGen ({{ORIGIN}}):
  1. Discover models supporting image-edit via GET {{ORIGIN}}/v1/models?operation=image-edit (or MCP find_models with operation="image-edit"; add inputRole="mask" if inpainting is needed).
  2. Inspect the exact model via GET {{ORIGIN}}/v1/models/{provider}/{model}?operation=image-edit (or MCP get_model with detail="full", e.g. id="openai/gpt-image-2.5-flare", operation="image-edit", detail="full") to check maximum reference counts, mask support, and published pricing.
  3. Upload each private source image (and optional mask) using POST {{ORIGIN}}/v1/assets (or MCP upload_asset) and confirm state="ready" before referencing its assetKey.
  4. Estimate spend via POST {{ORIGIN}}/v1/pricing/estimate (or MCP estimate_cost) and confirm the route and maxCostMicros cap with me.
  5. Submit once with a persisted Idempotency-Key via POST {{ORIGIN}}/v1/generations (Prefer: wait=20) or MCP generate (waitMs=20000), then follow or refresh private output links via job_get without blind resubmission.
keywords:
  - image-edit API
  - AI image editing
  - inpainting mask
  - GPT Image 2.5
  - Seedream
  - OpenGen
  - sketch
  - change a photo
schemaType: HowTo
supportedOperation: image-edit
reviewedAt: 2026-12-15
mcpTopic: generation
---

OpenGen `image-edit` transforms one or more workspace-private reference images using natural-language instructions and, on mask-capable variants, an explicit alpha mask. Source images always enter through OpenGen's private asset API so files stay scoped to your workspace rather than being published to public URLs.

## Prerequisites

- An OpenGen credential with `read` and `generate` scopes (`OPENGEN_API_KEY`, MCP OAuth on [`/mcp`]({{ORIGIN}}/mcp), or `@opengen-dev/cli` login).
- A local PNG, JPEG, or WebP source image you own or have permission to edit (plus an optional PNG mask when using mask inpainting).

## 1. Inspect an image-edit model and its media limits

Reference limits, mask support, transparent-background rules, and model-specific fields vary by exact variant. Inspect `generationProfiles` via `GET /v1/models/{provider}/{model}?operation=image-edit` (or MCP `get_model` with `detail: "full"`) before uploading or building a payload:

- [GPT Image 2.5 Flare](/openai/gpt-image-2.5?variant=openai%2Fgpt-image-2.5-flare) (`openai/gpt-image-2.5-flare`, official route `openai-undisclosed/openai-gpt-image-2.5-flare`, `documented` with an active OpenAI adapter): up to `16` image references, supports optional `mask`, `background: "transparent"` with `png`/`webp`, and `1K`–`4K` output.
- [Seedream 5.0 Pro](/bytedance/seedream-5.0-pro) (`bytedance/seedream-5.0-pro`): up to `10` image references, supports constrained transparent PNG editing (`references.length === 1`, `background: "transparent"`, `outputFormat: "png"`).
- [Nano Banana 3](/google/nano-banana-3) (`google/nano-banana-3`): `1K`–`8K` editing, up to `14` image references, with `thinkingLevel: "minimal" | "high"` and an optional `mask` on some routes.

```bash tab="cURL"
# Filter models supporting image-edit (add &inputRole=mask for mask inpainting)
curl --fail-with-body \
  "{{ORIGIN}}/v1/models?operation=image-edit&inputRole=mask"

# Inspect exact schema, routes, and published pricing for GPT Image 2.5 Flare
curl --fail-with-body \
  "{{ORIGIN}}/v1/models/openai/gpt-image-2.5-flare?operation=image-edit"
```

```ts tab="TypeScript"
const origin = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const detail = await fetch(
  `${origin}/v1/models/openai/gpt-image-2.5-flare?operation=image-edit`,
).then((r) => r.json());
console.log(detail.model.generationProfiles[0].capabilities.references);
```

```python tab="Python"
import os
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
with httpx.Client(timeout=30.0) as client:
    detail = client.get(
        f"{origin}/v1/models/openai/gpt-image-2.5-flare",
        params={"operation": "image-edit"},
    ).raise_for_status().json()
    print(detail["model"]["generationProfiles"][0]["capabilities"]["references"])
```

```json tab="MCP"
{
  "tool": "get_model",
  "arguments": {
    "id": "openai/gpt-image-2.5-flare",
    "operation": "image-edit",
    "detail": "full"
  }
}
```

```bash tab="CLI"
opengen catalog search --operation image-edit --input-role mask
opengen catalog get openai/gpt-image-2.5-flare
```

## 2. Upload your private source image (and optional mask)

Use `POST /v1/assets` to register your source image privately inside your workspace. Single-step `multipart/form-data` handles files up to **4 MiB** (JSON `base64` handles up to **3 MiB** decoded; files up to **100 MiB** use presigned single-PUT + `POST /v1/assets/complete`—see [Owned Assets](/docs/assets)). Require `state: "ready"` before referencing `assetKey`.

```bash tab="cURL"
curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/assets" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Idempotency-Key: asset-src-$(uuidgen | tr '[:upper:]' '[:lower:]')" \
  -F "file=@./ceramic-mug.png;type=image/png"
```

```ts tab="TypeScript"
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

const origin = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const form = new FormData();
const bytes = await readFile('./ceramic-mug.png');
form.append('file', new Blob([bytes], { type: 'image/png' }), 'ceramic-mug.png');

const uploadRes = await fetch(`${origin}/v1/assets`, {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${process.env.OPENGEN_API_KEY}`,
    'Idempotency-Key': `asset-src-${randomUUID()}`,
  },
  body: form,
});
if (!uploadRes.ok) throw new Error(await uploadRes.text());
const asset = await uploadRes.json();
// Verify asset.state === 'ready' and save asset.assetKey
console.log(asset.assetKey, asset.state);
```

```python tab="Python"
import os
import uuid
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
with open("ceramic-mug.png", "rb") as fh, httpx.Client(timeout=60.0) as client:
    asset = client.post(
        f"{origin}/v1/assets",
        headers={
            "Authorization": f"Bearer {os.environ['OPENGEN_API_KEY']}",
            "Idempotency-Key": f"asset-src-{uuid.uuid4()}",
        },
        files={"file": ("ceramic-mug.png", fh, "image/png")},
    ).raise_for_status().json()
    print(asset["assetKey"], asset["state"])
```

```json tab="MCP"
{
  "tool": "upload_asset",
  "arguments": {
    "source": "presign_prepare",
    "mediaType": "image/png",
    "size": 245760
  }
}
```

```bash tab="CLI"
opengen upload /absolute/path/ceramic-mug.png --media-type image/png
```

> [!TIP]
> To iterate on a previous OpenGen image output without downloading and re-uploading bytes, reuse it directly via [`POST /v1/assets`]({{ORIGIN}}/v1/assets) with `{ "source": "job_output", "sourceJobId": "<prior-job-uuid>", "outputIndex": 0 }` and a stable `Idempotency-Key` (or MCP `upload_asset` with `source: "job_output"`).

## 3. Estimate route eligibility before submitting

Pass uploaded images in `input.references` as `{ "type": "image", "asset": { "assetKey": "..." } }`. Image operations never use video-frame fields (`firstFrame` or `lastFrame`).

> [!NOTE]
> Managed `image-edit` requests reserve a conservative upper bound covering prompt, input-image, optional mask, and output tokens (or per-reference surcharges on flat-rate providers), then settle against authoritative provider billing when reported (releasing any unused credit hold) or against the bounded catalog listed quote on verified delivery when a provider does not expose per-job billing. Run `POST /v1/pricing/estimate` first to review `recommendedMaxCostMicros` (or pass `"billing": "byok"` to bill your connected provider account directly).

```bash tab="cURL"
set -eu
umask 077
if [ -e edit-submission.key ]; then
  echo "Existing edit-submission.key found; recover read-only via GET /v1/generations/lookup before replacing edit-request.json." >&2
  exit 1
fi
rm -f edit-request.json
cat <<'JSON' > edit-request.json
{
  "modelId": "openai/gpt-image-2.5-flare",
  "operation": "image-edit",
  "input": {
    "prompt": "Replace the tabletop background with warm honed travertine stone while keeping the ceramic mug and shadows identical.",
    "references": [
      {
        "type": "image",
        "asset": {
          "assetKey": "inputs/YOUR_WORKSPACE/RETURNED_IMAGE_UUID.png"
        }
      }
    ],
    "resolution": "1K",
    "quality": "medium",
    "outputFormat": "png"
  },
  "routeId": "openai-undisclosed/openai-gpt-image-2.5-flare",
  "billing": "managed"
}
JSON
chmod 600 edit-request.json

# Dry-run estimate only (review selectedRouteId and workspaceEligibility before submitting)
curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/pricing/estimate" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  --data @edit-request.json
```

```json tab="MCP"
{
  "tool": "estimate_cost",
  "arguments": {
    "modelId": "openai/gpt-image-2.5-flare",
    "operation": "image-edit",
    "input": {
      "prompt": "Replace the tabletop background with warm honed travertine stone while keeping the ceramic mug and shadows identical.",
      "references": [
        {
          "type": "image",
          "asset": {
            "assetKey": "inputs/YOUR_WORKSPACE/RETURNED_IMAGE_UUID.png"
          }
        }
      ],
      "resolution": "1K",
      "quality": "medium",
      "outputFormat": "png"
    },
    "routeId": "openai-undisclosed/openai-gpt-image-2.5-flare",
    "billing": "managed"
  }
}
```

```bash tab="CLI"
opengen pricing estimate --input edit-request.json
```

### Submit once after reviewing the estimate

Run this step only after reviewing the estimate output above and confirming `selectedRouteId`, `workspaceEligibility` (`policyAllowed: true`, `hasActiveBillingHold: false`, `executableCandidateCount > 0`, `sufficientBalance: true`, `blockers: []`), and your spend ceiling.

```bash tab="cURL"
set -eu
umask 077
if [ -e edit-submission.key ]; then
  echo "Existing edit-submission.key found; recover read-only via GET /v1/generations/lookup before creating a new submission." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="edit-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > edit-submission.key)

curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/generations" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $IDEMPOTENCY_KEY" \
  -H "Prefer: wait=20" \
  --data @edit-request.json > edit-receipt.json
```

```ts tab="TypeScript"
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const editPayload = {
  modelId: 'openai/gpt-image-2.5-flare',
  operation: 'image-edit',
  input: {
    prompt:
      'Replace the tabletop background with warm honed travertine stone while keeping the ceramic mug and shadows identical.',
    references: [
      {
        type: 'image',
        asset: { assetKey: asset.assetKey },
      },
    ],
    resolution: '1K',
    quality: 'medium',
    outputFormat: 'png',
  },
  routeId: 'openai-undisclosed/openai-gpt-image-2.5-flare',
  billing: 'managed',
} as const;

const headers = {
  Authorization: `Bearer ${process.env.OPENGEN_API_KEY}`,
  'Content-Type': 'application/json',
};

// 1. Run stateless dry-run estimate and stop if the request is rejected or ineligible.
const estRes = await fetch(`${origin}/v1/pricing/estimate`, {
  method: 'POST',
  headers,
  body: JSON.stringify(editPayload),
});
if (!estRes.ok) throw new Error(`Estimate failed (${estRes.status}): ${await estRes.text()}`);
const estimate = await estRes.json();
console.log('Review estimate before submitting:', estimate);

// 2. Only after the estimate is eligible and the user confirms the route and billing payer:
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
  const idempotencyKey = `edit-${randomUUID()}`;
  await writeFile(
    'edit-submission.json',
    JSON.stringify({ idempotencyKey, payload: editPayload }, null, 2),
    { mode: 0o600, flag: 'wx' },
  );
  const genRes = await fetch(`${origin}/v1/generations`, {
    method: 'POST',
    headers: { ...headers, 'Idempotency-Key': idempotencyKey, Prefer: 'wait=20' },
    body: JSON.stringify(editPayload),
  });
  if (!genRes.ok) throw new Error(`Generation failed (${genRes.status}): ${await genRes.text()}`);
  const job = await genRes.json();
  console.log({ jobId: job.id, status: job.status });
}
```

```python tab="Python"
import json
import os
import uuid
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
edit_payload = {
    "modelId": "openai/gpt-image-2.5-flare",
    "operation": "image-edit",
    "input": {
        "prompt": "Replace the tabletop background with warm honed travertine stone while keeping the ceramic mug and shadows identical.",
        "references": [
            {"type": "image", "asset": {"assetKey": asset["assetKey"]}},
        ],
        "resolution": "1K",
        "quality": "medium",
        "outputFormat": "png",
    },
    "routeId": "openai-undisclosed/openai-gpt-image-2.5-flare",
    "billing": "managed",
}

with httpx.Client(timeout=45.0) as client:
    auth = {"Authorization": f"Bearer {os.environ['OPENGEN_API_KEY']}"}
    estimate = client.post(f"{origin}/v1/pricing/estimate", headers=auth, json=edit_payload).raise_for_status().json()
    print("Review estimate before submitting:", estimate)

    # Submit only after confirming route eligibility and billing payer, persisting the key exclusively first.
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
        idempotency_key = f"edit-{uuid.uuid4()}"
        fd = os.open("edit-submission.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump({"idempotencyKey": idempotency_key, "payload": edit_payload}, handle, indent=2)
        job = client.post(
            f"{origin}/v1/generations",
            headers={**auth, "Idempotency-Key": idempotency_key, "Prefer": "wait=20"},
            json=edit_payload,
        ).raise_for_status().json()
        print(job["id"], job["status"])
```

```json tab="MCP"
{
  "tool": "generate",
  "arguments": {
    "idempotencyKey": "edit-example-001",
    "modelId": "openai/gpt-image-2.5-flare",
    "operation": "image-edit",
    "input": {
      "prompt": "Replace the tabletop background with warm honed travertine stone while keeping the ceramic mug and shadows identical.",
      "references": [
        {
          "type": "image",
          "asset": {
            "assetKey": "inputs/YOUR_WORKSPACE/RETURNED_IMAGE_UUID.png"
          }
        }
      ],
      "resolution": "1K",
      "quality": "medium",
      "outputFormat": "png"
    },
    "routeId": "openai-undisclosed/openai-gpt-image-2.5-flare",
    "billing": "managed",
    "waitMs": 20000
  }
}
```

```bash tab="CLI"
set -eu
umask 077
if [ -e edit-submission.key ]; then
  echo "Existing edit-submission.key found; run 'opengen job recover --idempotency-key \"\$(cat edit-submission.key)\"' before creating a new submission." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="edit-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > edit-submission.key)
opengen generate --input edit-request.json --idempotency-key "$IDEMPOTENCY_KEY" --wait 20 > edit-receipt.json
```

### Adding an optional inpainting mask

On mask-capable variants (such as `openai/gpt-image-2.5-*` and `openai/gpt-image-2.6-*`), upload a second workspace-private PNG mask and attach it under `input.mask` alongside at least one `image` entry in `input.references`:

```json
{
  "modelId": "openai/gpt-image-2.5-flare",
  "operation": "image-edit",
  "input": {
    "prompt": "Replace only the masked mug handle with fluted matte brass.",
    "references": [
      {
        "type": "image",
        "asset": {
          "assetKey": "inputs/YOUR_WORKSPACE/RETURNED_IMAGE_UUID.png"
        }
      }
    ],
    "mask": {
      "assetKey": "inputs/YOUR_WORKSPACE/RETURNED_MASK_UUID.png"
    },
    "resolution": "1K",
    "quality": "medium",
    "outputFormat": "png"
  },
  "routeId": "openai-undisclosed/openai-gpt-image-2.5-flare",
  "billing": "managed"
}
```

## 4. Retrieve outputs and clean up unused inputs

Poll `GET /v1/generations/{id}/status?waitMs=25000` (or MCP `job_get`) until `deliveryStatus` is `available`, then download from the returned first-party `/media/...` capability URL. If a submission disconnects before returning a job ID, recover with `GET /v1/generations/lookup?idempotencyKey=$IDEMPOTENCY_KEY`.

When you no longer need the uploaded source image for future jobs, tombstone it with `DELETE /v1/assets?key=<URL-encoded assetKey>` (or MCP `delete_asset`). Accepted jobs keep their private input pins until finished.

## Next steps

- Need higher resolution without re-composing the scene? See [Image Upscaling](/docs/guides/image-upscale).
- Need a transparent subject cutout? See [Background Removal](/docs/guides/background-remove).
- Ready to animate the edited still into video? See [Image to Video](/docs/guides/image-to-video).
