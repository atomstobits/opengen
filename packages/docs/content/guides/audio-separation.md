---
slug: audio-separation
path: /docs/guides/audio-separation
section: guides
order: 17
title: Stem separation with MCP & API | OpenGen
h1: Separate music, speech and effects
description: Separate music, speech and effects using the OpenGen API or MCP. Check supported inputs, regional routes and the spend limit before submitting.
summary: Separate music, speech and effects with the audio-separation operation. Discover compatible models, estimate your cost and retrieve the private result.
agentPrompt: |
  Help me separate music, speech and effects on OpenGen ({{ORIGIN}}). Use find_models with operation="audio-separation", inspect the selected model with get_model and detail="full", and run estimate_cost. Show me the provider route, the price and the required hold. Check balance only if the price is above $0. Confirm rights and spending approval before using generate. Save the idempotency key and resume with job_get.
keywords:
  - audio-separation
  - Stem separation
  - bytedance/seed-audio-1.5
  - MCP
  - API
  - remove vocals
  - isolate vocals
schemaType: HowTo
supportedOperation: audio-separation
reviewedAt: 2026-12-22
mcpTopic: generation
---

Supply one MP3 or WAV lasting 2–360 seconds and no larger than 90 MB. The prompt is optional. Each returned stem is a separate output. Check the stem label, listen to it, and use its stable `outputIndex` before mixing. The fal price is $0.05 per input minute per returned stem. The OpenGen reservation allows for up to 15 tracks. Source stems are reused material. Obtain permission before using them.

## 1. Check the model

Use `GET /v1/models?operation=audio-separation` or MCP `find_models`. Check the exact model, route and media restrictions with `get_model` and `detail="full"`. See the [provider documentation](https://fal.ai/models/bytedance/seed-audio-1.5/stem-separation/api) for the underlying model.

## 2. Estimate cost

Register the authorized input with `upload_asset` and replace the placeholder with the returned private key. Send this request to `POST /v1/pricing/estimate` or use the equivalent MCP tool.

```bash tab="cURL"
curl -sS "{{ORIGIN}}/v1/pricing/estimate" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"modelId":"bytedance/seed-audio-1.5","operation":"audio-separation","input":{"prompt":"Separate speech, music and sound effects.","references":[{"type":"audio","asset":{"assetKey":"REPLACE_WITH_OWNED_ASSET_KEY"}}]},"billing":"managed"}'
```

```json tab="MCP"
{
  "tool": "estimate_cost",
  "arguments": {
    "modelId": "bytedance/seed-audio-1.5",
    "operation": "audio-separation",
    "input": {
      "prompt": "Separate speech, music and sound effects.",
      "references": [
        {
          "type": "audio",
          "asset": {
            "assetKey": "REPLACE_WITH_OWNED_ASSET_KEY"
          }
        }
      ]
    },
    "billing": "managed"
  }
}
```

```bash tab="CLI"
opengen catalog search --operation audio-separation
opengen pricing --model bytedance/seed-audio-1.5 --operation audio-separation
```

## 3. Submit and retrieve

Verify workspace eligibility, select a route and approve the spending cap. Pass the same inputs, selected `routeId` and approved `maxCostMicros` to `POST /v1/generations` or MCP `generate`. Save a unique idempotency key before submission. Use `job_get` to follow the original request and check delivery. Keep expiring media links private. See [generation lifecycle](/docs/generations).
