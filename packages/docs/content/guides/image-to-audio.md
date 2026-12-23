---
slug: image-to-audio
path: /docs/guides/image-to-audio
section: guides
order: 14
title: Image to audio with MCP & API | OpenGen
h1: Create a soundtrack for an image
description: Create a soundtrack for an image using the OpenGen API or MCP. Check supported inputs, regional routes and the spend limit before submitting.
summary: Create a soundtrack for an image with the image-to-audio operation. Discover compatible models, estimate your cost and retrieve the private result.
agentPrompt: |
  Help me create a soundtrack for an image on OpenGen ({{ORIGIN}}). Use find_models with operation="image-to-audio", inspect the selected model with get_model and detail="full", and run estimate_cost. Show me the provider route, the price and the required hold. Check balance only if the price is above $0. Confirm rights and spending approval before using generate. Save the idempotency key and resume with job_get.
keywords:
  - image-to-audio
  - Image to audio
  - bytedance/seed-audio-1.5
  - MCP
  - API
  - background music
  - soundtrack
schemaType: HowTo
supportedOperation: image-to-audio
reviewedAt: 2026-12-22
mcpTopic: generation
---

Provide one image and describe the soundtrack. The image guides the setting. For a visual that you generated in Reverse Video, use its registered output. Generate separate layers in separate requests if you need independent control.

## 1. Check the model

Use `GET /v1/models?operation=image-to-audio` or MCP `find_models`. Check the exact model, route and media restrictions with `get_model` and `detail="full"`. See the [provider documentation](https://fal.ai/seed-audio-1.5) for the underlying model.

## 2. Estimate cost

Register the authorized input with `upload_asset` and replace the placeholder with the returned private key. Send this request to `POST /v1/pricing/estimate` or use the equivalent MCP tool.

```bash tab="cURL"
curl -sS "{{ORIGIN}}/v1/pricing/estimate" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"modelId":"bytedance/seed-audio-1.5","operation":"image-to-audio","input":{"prompt":"[Rain falling against glass with a distant train. No voices.]","references":[{"type":"image","asset":{"assetKey":"REPLACE_WITH_OWNED_ASSET_KEY"}}]},"billing":"managed"}'
```

```json tab="MCP"
{
  "tool": "estimate_cost",
  "arguments": {
    "modelId": "bytedance/seed-audio-1.5",
    "operation": "image-to-audio",
    "input": {
      "prompt": "[Rain falling against glass with a distant train. No voices.]",
      "references": [
        {
          "type": "image",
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
opengen catalog search --operation image-to-audio
opengen pricing --model bytedance/seed-audio-1.5 --operation image-to-audio
```

## 3. Submit and retrieve

Verify workspace eligibility, select a route and approve the spending cap. Pass the same inputs, selected `routeId` and approved `maxCostMicros` to `POST /v1/generations` or MCP `generate`. Save a unique idempotency key before submission. Use `job_get` to follow the original request and check delivery. Keep expiring media links private. See [generation lifecycle](/docs/generations).
