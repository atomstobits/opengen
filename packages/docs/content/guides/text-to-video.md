---
slug: text-to-video
path: /docs/guides/text-to-video
section: guides
order: 5
title: Text-to-Video API — Model Schemas & Pricing | OpenGen
h1: Generate video from text prompts
description: Compare model-specific text-to-video schemas across Seedance 2.5, Kling 4.0, Wan 3.0, and MiniMax H3 with regional routing, spend caps, and safe polling.
summary: OpenGen exposes per-model text-to-video schemas across supported video variants inside a shared request envelope—resolution tiers, duration rules, audio policies, and model-specific fields (Seedance & Kling 4.5 Preview draft/draftJobId controls, Kling 4.0 multi-shot shots, Wan promptExpansion/thinking, MiniMax targetAudio) differ by model and provider. Inspect each model's exact generationProfiles, regional endpoints, and published per-second or token pricing via GET /v1/models/{provider}/{model} (or MCP get_model), verify spend with POST /v1/pricing/estimate, submit once with a persisted Idempotency-Key, and stream or poll private delivery progress without risking duplicate charges.
agentPrompt: |
  Walk me through a text-to-video generation on OpenGen ({{ORIGIN}}):
  1. Discover video models via GET {{ORIGIN}}/v1/models?operation=text-to-video (or MCP find_models with operation="text-to-video").
  2. Inspect the exact model's resolutions, integer duration bounds, native audio policy, regional endpoints, privacy disclosures, and published pricing via GET {{ORIGIN}}/v1/models/{provider}/{model}?operation=text-to-video (or MCP get_model with detail="full", e.g. id="alibaba/wan-3.0", operation="text-to-video", detail="full").
  3. Run a stateless dry-run estimate with POST {{ORIGIN}}/v1/pricing/estimate (or MCP estimate_cost) and present the selected regional route, estimatedCostMicros, recommendedMaxCostMicros, and workspaceEligibility.
  4. Wait for my confirmation of the route and maxCostMicros spend ceiling before submitting.
  5. Persist a unique Idempotency-Key and submit once via POST {{ORIGIN}}/v1/generations or MCP generate, then follow progress via GET {{ORIGIN}}/v1/generations/{id}/status (or /events SSE) or MCP job_get(id, afterRevision, waitMs=40000) without ever creating a second Idempotency-Key.
keywords: [text-to-video API, AI video API, Wan 3.0, Kling 4.0, FLUX 3 Video, OpenGen]
schemaType: HowTo
supportedOperation: text-to-video
reviewedAt: 2026-12-18
mcpTopic: generation
---

OpenGen `text-to-video` turns a text prompt into a private MP4 clip across supported video variants while keeping each model's **distinct generation schema**, regional endpoints, native audio policy, and per-second or token pricing explicit before you spend.

While every job uses the same top-level `{ modelId, operation: "text-to-video", input }` envelope, **there is no single fixed `input` schema across video models**. Accepted resolutions, integer vs. fractional duration bounds, `"auto"` duration support, audio toggles, and model-specific controls vary by model and serving provider. Always inspect the target variant's live `generationProfiles` via `GET /v1/models/{provider}/{model}?operation=text-to-video` (or MCP `get_model` with `detail: "full"`, or `GET /v1/models/schema?modelId=...&operation=text-to-video`) before constructing a payload—OpenGen rejects unsupported fields upfront instead of silently ignoring them.

## 1. Compare per-model `text-to-video` schemas and regional routes

Compare how flagship `text-to-video` schemas differ across models:

| Model                                                                                   | Resolutions                                                      | Duration bounds                                                                | Native audio                     | Model-specific `input` fields                                                                       |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------ | -------------------------------- | --------------------------------------------------------------------------------------------------- |
| [Seedance 2.6](/bytedance/seedance-2.6) (`bytedance/seedance-2.6`)                      | `720p`, `1080p`, `4K`                                            | `4`–`30`s integer or `"auto"`                                                  | Switchable (`audio: true/false`) | `codec`, `bitrateMode`, `watermark` (plus `seed`; no `480p` or `draft`/`draftJobId`)                |
| [Seedance 2.5](/bytedance/seedance-2.5) (`bytedance/seedance-2.5`)                      | `480p`, `720p`, `1080p`                                          | `4`–`30`s integer or `"auto"`                                                  | Switchable (`audio: true/false`) | `draft`, `draftJobId`, `codec`, `bitrateMode`, `watermark` (plus `seed`)                            |
| [Kling 4.5](/kling/kling-4.5) (`kling/kling-4.5-preview`)                               | `480p`, `1080p`                                                  | `3`–`45`s integer or `"auto"`                                                  | Always on                        | `draft`, `draftJobId`, `watermark` (Kling AI & Pika; no `seed`)                                     |
| [Muse Video 2](/meta/muse-video-2) (`meta/muse-video-2`)                                | `720p`                                                           | `4`–`30`s integer (no `"auto"`)                                                | Always on                        | Common fields only (`prompt`, `duration`, `resolution`, `aspectRatio`, `audio`, `count`; no `seed`) |
| [Kling 4.0](/kling/kling-4.0) (`kling/kling-4.0`)                                       | `720p`, `1080p`, `4K`                                            | `3`–`30`s integer (no `"auto"`)                                                | Always on                        | `shots` multi-shot array, `watermark` (Kling AI only, no `seed`)                                    |
| [Wan 3.0](/alibaba/wan-3.0) (`alibaba/wan-3.0`)                                         | `480p`, `720p`, `1080p`                                          | `2`–`30`s integer or `"auto"`                                                  | Switchable (`audio: true/false`) | `watermark`, `promptExpansion`, `thinking` (plus `seed`)                                            |
| [MiniMax H3](/minimax/h3) (`minimax/h3`, `minimax/h3-max`)                              | `480p`/`768p`/`2K`/`4K` (`h3`); `480p`/`768p`/`1080p` (`h3-max`) | `4`–`15`s integer (`h3`; `5`–`15`s on fal); `0.92`–`15`s fractional (`h3-max`) | Always on                        | `promptExpansion`, `targetAudio`, `watermark` (Pika H3 only), `seed`                                |
| [FLUX 3 Video](/bfl/flux-3-video) (`bfl/flux-3-video`)                                  | `720p`, `1080p`, `1440p`, `2160p`                                | `5`–`20`s integer or `"auto"`                                                  | Switchable (`audio: true/false`) | Common fields only (`prompt`, `duration`, `resolution`, `aspectRatio`, `audio`, `count`)            |
| [Gemini Omni 1.2 Flash](/google/gemini-omni-1.2-flash) (`google/gemini-omni-1.2-flash`) | `360p`, `720p`, `1080p`, `4K`                                    | `3`–`15`s integer (no `"auto"`)                                                | Always on                        | Common fields only (`prompt`, `duration`, `resolution`, `aspectRatio`, `audio`, `count`)            |

Verification scope and route highlights:

- [HappyWan](/alibaba/happy-wan) (`alibaba/happy-wan` and `alibaba/happy-wan-prime`): hosted live-verified for `text-to-video` at `480p` / `2s` across 7 routes — Alibaba Singapore & Virginia (standard and Prime), fal (standard), and Pika (standard and Prime) — plus documented Atlas Cloud standard and Prime routes, while higher resolutions and longer durations remain `documented`; supports `480p`/`720p`/`1080p`, `2`–`45` seconds (or `"auto"`), switchable native audio, and published per-second tariffs (`$0.05`/`$0.10`/`$0.20` per second standard in Singapore, fal, and Pika; `$0.068`/`$0.14`/`$0.28` per second Prime in Singapore and Pika).
- [Wan 3.0](/alibaba/wan-3.0) (`alibaba/wan-3.0`): official Singapore route `alibaba/ap-southeast-1/wan-3.0` is live-verified for `text-to-video` and `image-to-video` at `480p` / `2s` (higher resolutions and longer durations remain documented), supporting `480p`/`720p`/`1080p`, `2`–`30` seconds (or `"auto"`), switchable audio, and published per-second tariffs of `$0.05/s` at `480p`, `$0.10/s` at `720p`, and `$0.20/s` at `1080p`.
- [Kling 4.5](/kling/kling-4.5) (`kling/kling-4.5-preview`): hosted live-verified for `text-to-video` at `480p` / `3s` across all 5 routes — official Kling AI Singapore (`kling-ap-southeast-1/kling-kling-4.5-preview`), fal, Pika, Runway (`kling_4_5`), and Replicate (`kwaivgi/kling-v4.5-preview`) — plus `480p` → `1080p` `draftJobId` finalization on Kling AI Singapore (`image-to-video`, direct `1080p`, `"auto"`, and longer durations remain `documented`); supports `480p` and `1080p` (`3`–`45`s, plus `"auto"` on Kling AI/fal/Runway), always-on native audio, and `480p` Draft Mode with 14-day `draftJobId` 1080p finalization on Kling AI, fal, Pika, and Runway (Replicate supports direct `480p`/`1080p` generation without `draft: true` or `draftJobId`).
- [Kling 4.0](/kling/kling-4.0) (`kling/kling-4.0`): live-verified for `text-to-video` at `720p` / `3s` on `kling-ap-southeast-1/kling-kling-4.0` and `runway-undisclosed/kling-kling-4.0` (other resolutions and durations remain documented), supporting `720p`/`1080p`/`4K`, `3`–`30` seconds, always-on native audio, and multi-shot `shots` arrays.
- [FLUX 3 Video](/bfl/flux-3-video) (`bfl/flux-3-video`): live-verified for `text-to-video` at `720p` / `5s` on `bfl-undisclosed/bfl-flux-3-video` (higher resolutions and other durations remain documented), supporting `720p`–`2160p`, `5`–`20` seconds (or `"auto"`), and switchable audio.
- [Seedance 2.6](/bytedance/seedance-2.6) (`bytedance/seedance-2.6`): live-verified for `text-to-video` at `720p` / `4s` on official BytePlus ModelArk Singapore (`byteplus-modelark-ap-southeast-1/bytedance-seedance-2.6`, `dreamina-seedance-2-6-261215`), with `1080p`/`4K`, other operations/durations, and fal, Pika, and Runway (`seedance2_6`) routes documented (`720p`, `1080p`, and `4K`; `4`–`30` seconds or `"auto"`; switchable synchronized audio; no `480p` or `draft`/`draftJobId` mode), with route-specific controls (`watermark`/`seed` on BytePlus and Pika; `codec`/`bitrateMode` on fal, with `seed` restricted to `reference-to-video`/`video-edit`/`video-extend`; `bitrateMode` on Pika; `seed` and explicit `aspectRatio` `21:9`/`16:9`/`4:3`/`1:1`/`3:4`/`9:16` on Runway).
- [Seedance 2.5](/bytedance/seedance-2.5) (`bytedance/seedance-2.5`, `bytedance/seedance-2.5-flash`): executable across BytePlus ModelArk, fal, Pika, Runway, Replicate, and Atlas Cloud (global & US) routes (`480p`–`1080p` on 2.5; `480p`/`720p` on Flash; `4`–`30` seconds or `"auto"`), with `draft` preview + `draftJobId` finalization on fal, Pika, Runway, and Atlas Cloud (global), plus route-specific `codec`/`bitrateMode`/`watermark` controls.
- [Muse Video 2](/meta/muse-video-2) (`meta/muse-video-2`): live-verified for `text-to-video` at `720p` / `4s` on official Meta Model API (`meta-undisclosed/meta-muse-video-2`, `muse-video-2.0`, `$0.08/s`) and fal (`fal-undisclosed/meta-muse-video-2`, `$0.08/s`), plus documented across all five endpoints on Pika (`pika-undisclosed/meta-muse-video-2`, `$0.088/s`); `image-to-video`, `reference-to-video`, `video-edit`, `video-extend`, Pika routes, and longer durations remain `documented`; supports `720p` (`24` fps H.264/AAC MP4), `4`–`30` integer seconds, always-on native synchronized audio, and published per-second output (+ input video on edits, continuations, or video references) tariffs.

```bash tab="cURL"
# List text-to-video models (filter by region or collection if needed)
curl --fail-with-body \
  "{{ORIGIN}}/v1/models?operation=text-to-video&region=ap-southeast-1"

# Inspect Wan 3.0 schema, regional deployments, privacy disclosures, and pricing
curl --fail-with-body \
  "{{ORIGIN}}/v1/models/alibaba/wan-3.0?operation=text-to-video"
```

```ts tab="TypeScript"
const origin = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const detail = await fetch(`${origin}/v1/models/alibaba/wan-3.0?operation=text-to-video`).then(
  (r) => r.json(),
);
console.log(
  detail.routes.map((r: { id: string; status: string }) => ({ id: r.id, status: r.status })),
);
```

```python tab="Python"
import os
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
with httpx.Client(timeout=30.0) as client:
    detail = client.get(
        f"{origin}/v1/models/alibaba/wan-3.0",
        params={"operation": "text-to-video"},
    ).raise_for_status().json()
    print([(r["id"], r["status"]) for r in detail["routes"]])
```

```json tab="MCP"
{
  "tool": "get_model",
  "arguments": {
    "id": "alibaba/wan-3.0",
    "operation": "text-to-video",
    "detail": "full"
  }
}
```

```bash tab="CLI"
opengen catalog search --operation text-to-video --region ap-southeast-1
opengen catalog get alibaba/wan-3.0
opengen pricing --model alibaba/wan-3.0 --operation text-to-video
```

> [!NOTE]
> Endpoint location (`ap-southeast-1`, `us-east-1`, `eu-central-1`) is distinct from inference scope and storage residency. Always inspect each route's `privacyDisclosure` object from `GET /v1/models/{provider}/{model}` and see [Regional Routing](/docs/regional-routing).

## 2. Estimate cost and pin your regional route

Validate your exact payload with `POST /v1/pricing/estimate` before submitting. Pin a specific `routeId` (or narrow allowed providers and regions via `routing`) so OpenGen never routes outside your residency or cost policy.

```bash tab="cURL"
set -eu
umask 077
if [ -e t2v-submission.key ]; then
  echo "Existing t2v-submission.key found; recover read-only via GET /v1/generations/lookup before replacing t2v-request.json." >&2
  exit 1
fi
rm -f t2v-request.json
cat <<'JSON' > t2v-request.json
{
  "modelId": "alibaba/wan-3.0",
  "operation": "text-to-video",
  "input": {
    "prompt": "A wooden ferry crossing a misty fjord at dawn, slow aerial tracking shot, crisp ripples on dark blue water.",
    "resolution": "720p",
    "duration": 5,
    "aspectRatio": "16:9",
    "audio": true
  },
  "routeId": "alibaba/ap-southeast-1/wan-3.0",
  "billing": "managed",
  "maxCostMicros": 600000
}
JSON
chmod 600 t2v-request.json

curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/pricing/estimate" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  --data @t2v-request.json
```

```ts tab="TypeScript"
const origin = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const t2vPayload = {
  modelId: 'alibaba/wan-3.0',
  operation: 'text-to-video',
  input: {
    prompt:
      'A wooden ferry crossing a misty fjord at dawn, slow aerial tracking shot, crisp ripples on dark blue water.',
    resolution: '720p',
    duration: 5,
    aspectRatio: '16:9',
    audio: true,
  },
  routeId: 'alibaba/ap-southeast-1/wan-3.0',
  billing: 'managed',
  maxCostMicros: 600000,
} as const;

const estimate = await fetch(`${origin}/v1/pricing/estimate`, {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${process.env.OPENGEN_API_KEY}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify(t2vPayload),
}).then((r) => r.json());
console.log(estimate);
```

```python tab="Python"
import os
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
t2v_payload = {
    "modelId": "alibaba/wan-3.0",
    "operation": "text-to-video",
    "input": {
        "prompt": "A wooden ferry crossing a misty fjord at dawn, slow aerial tracking shot, crisp ripples on dark blue water.",
        "resolution": "720p",
        "duration": 5,
        "aspectRatio": "16:9",
        "audio": True,
    },
    "routeId": "alibaba/ap-southeast-1/wan-3.0",
    "billing": "managed",
    "maxCostMicros": 600000,
}

with httpx.Client(timeout=30.0) as client:
    estimate = client.post(
        f"{origin}/v1/pricing/estimate",
        headers={"Authorization": f"Bearer {os.environ['OPENGEN_API_KEY']}"},
        json=t2v_payload,
    ).raise_for_status().json()
    print(estimate)
```

```json tab="MCP"
{
  "tool": "estimate_cost",
  "arguments": {
    "modelId": "alibaba/wan-3.0",
    "operation": "text-to-video",
    "input": {
      "prompt": "A wooden ferry crossing a misty fjord at dawn, slow aerial tracking shot, crisp ripples on dark blue water.",
      "resolution": "720p",
      "duration": 5,
      "aspectRatio": "16:9",
      "audio": true
    },
    "routeId": "alibaba/ap-southeast-1/wan-3.0",
    "billing": "managed",
    "maxCostMicros": 600000
  }
}
```

```bash tab="CLI"
opengen pricing estimate --input t2v-request.json
```

## 3. Submit once and follow asynchronous progress

Video jobs run asynchronously on OpenGen's durable worker pool. Persist your `Idempotency-Key` and request body before calling `POST /v1/generations`. Save the returned `job.id` immediately, then follow progress via long-polling (`GET /v1/generations/{id}/status?waitMs=25000`), Server-Sent Events (`GET /v1/generations/{id}/events`), or a per-request [Ed25519 webhook](/docs/guides/webhooks-nextjs).

```bash tab="cURL"
set -eu
umask 077
if [ -e t2v-submission.key ]; then
  echo "Existing t2v-submission.key found; recover read-only via GET /v1/generations/lookup before creating a new submission." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="t2v-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > t2v-submission.key)

curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/generations" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $IDEMPOTENCY_KEY" \
  --data @t2v-request.json > t2v-receipt.json

# Stream real-time job lifecycle updates over SSE
JOB_ID="$(jq -r '.id' t2v-receipt.json)"
curl -N \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Accept: text/event-stream" \
  "{{ORIGIN}}/v1/generations/$JOB_ID/events"
```

```ts tab="TypeScript"
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const idempotencyKey = `t2v-${randomUUID()}`;
// flag: 'wx' refuses to overwrite an existing unresolved submission record.
await writeFile(
  't2v-submission.json',
  JSON.stringify({ idempotencyKey, payload: t2vPayload }, null, 2),
  { mode: 0o600, flag: 'wx' },
);
const auth = { Authorization: `Bearer ${process.env.OPENGEN_API_KEY}` };

const acceptRes = await fetch(`${origin}/v1/generations`, {
  method: 'POST',
  headers: { ...auth, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
  body: JSON.stringify(t2vPayload),
});
if (!acceptRes.ok)
  throw new Error(`Generation failed (${acceptRes.status}): ${await acceptRes.text()}`);
const accepted = await acceptRes.json();

let current = accepted;
while (
  ['queued', 'submitting', 'running'].includes(current.status) ||
  (current.status === 'succeeded' && current.deliveryStatus === 'pending')
) {
  const qs = new URLSearchParams({ waitMs: '25000' });
  if (current.revision) qs.set('afterRevision', current.revision);
  const pollRes = await fetch(`${origin}/v1/generations/${accepted.id}/status?${qs}`, {
    headers: auth,
  });
  if (!pollRes.ok)
    throw new Error(`Status poll failed (${pollRes.status}): ${await pollRes.text()}`);
  const poll = await pollRes.json();
  current = poll.job ?? poll;
}

const completedRes = await fetch(`${origin}/v1/generations/${accepted.id}`, {
  headers: auth,
});
if (!completedRes.ok) {
  throw new Error(`Job detail failed (${completedRes.status}): ${await completedRes.text()}`);
}
const completed = await completedRes.json();
console.log(completed.status, completed.outputs, completed.settledMicros);
```

```python tab="Python"
import json
import os
import uuid
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
auth = {"Authorization": f"Bearer {os.environ['OPENGEN_API_KEY']}"}
idempotency_key = f"t2v-{uuid.uuid4()}"
# O_EXCL refuses to overwrite an existing unresolved submission record.
fd = os.open("t2v-submission.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
with os.fdopen(fd, "w", encoding="utf-8") as handle:
    json.dump({"idempotencyKey": idempotency_key, "payload": t2v_payload}, handle, indent=2)

with httpx.Client(timeout=45.0) as client:
    job = client.post(
        f"{origin}/v1/generations",
        headers={**auth, "Idempotency-Key": idempotency_key},
        json=t2v_payload,
    ).raise_for_status().json()

    current = job
    while current.get("status") in {"queued", "submitting", "running"} or (
        current.get("status") == "succeeded" and current.get("deliveryStatus") == "pending"
    ):
        params = {"waitMs": 25000}
        if current.get("revision"):
            params["afterRevision"] = current["revision"]
        snap = client.get(
            f"{origin}/v1/generations/{job['id']}/status",
            headers=auth,
            params=params,
        ).raise_for_status().json()
        current = snap.get("job", snap)

    completed = client.get(f"{origin}/v1/generations/{job['id']}", headers=auth).raise_for_status().json()
    print(completed["status"], completed["outputs"], completed.get("settledMicros"))
```

```json tab="MCP"
{
  "tool": "generate",
  "arguments": {
    "idempotencyKey": "t2v-example-001",
    "modelId": "alibaba/wan-3.0",
    "operation": "text-to-video",
    "input": {
      "prompt": "A wooden ferry crossing a misty fjord at dawn, slow aerial tracking shot, crisp ripples on dark blue water.",
      "resolution": "720p",
      "duration": 5,
      "aspectRatio": "16:9",
      "audio": true
    },
    "routeId": "alibaba/ap-southeast-1/wan-3.0",
    "billing": "managed",
    "maxCostMicros": 600000
  }
}
```

```bash tab="CLI"
set -eu
umask 077
if [ -e t2v-submission.key ]; then
  echo "Existing t2v-submission.key found; run 'opengen job recover --idempotency-key \"\$(cat t2v-submission.key)\"' before creating a new submission." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="t2v-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > t2v-submission.key)
opengen generate --input t2v-request.json --idempotency-key "$IDEMPOTENCY_KEY" > t2v-receipt.json
JOB_ID="$(jq -r '.id' t2v-receipt.json)"
opengen job wait "$JOB_ID" --timeout-ms 900000
opengen job get "$JOB_ID"
```

## 4. Handle timeouts, cancellation, and delivery safely

- **Separate observations:** upstream `status: "succeeded"`, private archive `deliveryStatus: "available"`, and billing `settledMicros` are independent states. Wait for `deliveryStatus: "available"` before downloading, and never assume `settledMicros: null` means free.
- **No blind retries:** if `POST /v1/generations` times out, look up the original key with `GET /v1/generations/lookup?idempotencyKey=$IDEMPOTENCY_KEY` (CLI `opengen job recover --idempotency-key "$IDEMPOTENCY_KEY"`). If the job enters `submission-unknown`, keep the receipt and reconcile through your installation operator.
- **Explicit cancellation:** `POST /v1/generations/{id}/cancel` requests cancellation, but running upstream video tasks may reject cancellation and cancellation does not establish refundability.

## Next steps

- Start from an owned still frame instead of text alone in [Image to Video](/docs/guides/image-to-video).
- Reuse your generated video clip directly in [Video Editing](/docs/guides/video-edit) or [Video Extension](/docs/guides/video-extend).
- Receive completion callbacks without polling in [Next.js Webhook Verification](/docs/guides/webhooks-nextjs).
