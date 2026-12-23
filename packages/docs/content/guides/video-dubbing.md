---
slug: video-dubbing
path: /docs/guides/video-dubbing
section: guides
order: 15
title: Video dubbing with MCP & API | OpenGen
h1: Generate synchronized speech for a video
description: Generate synchronized speech for a video using the OpenGen API or MCP. Check supported inputs, regional routes and the spend limit before submitting.
summary: Generate synchronized speech for a video with the video-dubbing operation. Discover compatible models, estimate your cost and retrieve the private result.
agentPrompt: |
  Help me generate synchronized speech for a video on OpenGen ({{ORIGIN}}). Use find_models with operation="video-dubbing", inspect the selected model with get_model and detail="full", and run estimate_cost. Show me the provider route, the price and the required hold. Check balance only if the price is above $0. Confirm rights and spending approval before using generate. Save the idempotency key and resume with job_get.
keywords: [video-dubbing, Video dubbing, bytedance/seed-audio-1.5, MCP, API]
schemaType: HowTo
supportedOperation: video-dubbing
reviewedAt: 2026-12-22
mcpTopic: generation
---

Supply a 4–360 second MP4 or MOV and the complete spoken script. Optional voice references require permission. The result is an audio track. Mute the video and add the dub via `render_composition`. The fal rate is $0.60 per minute of the longer of the source and generated audio. The maximum reservation covers 12 minutes at half speed.

## 1. Check the model

Use `GET /v1/models?operation=video-dubbing` or MCP `find_models`. Check the exact model, route and media restrictions with `get_model` and `detail="full"`. See the [provider documentation](https://fal.ai/models/bytedance/seed-audio-1.5/video-dubbing/api) for the underlying model.

## 2. Estimate cost

Register the authorized input with `upload_asset` and replace the placeholder with the returned private key. Send this request to `POST /v1/pricing/estimate` or use the equivalent MCP tool.

```bash tab="cURL"
curl -sS "{{ORIGIN}}/v1/pricing/estimate" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"modelId":"bytedance/seed-audio-1.5","operation":"video-dubbing","input":{"prompt":"[Measured, clear delivery] The morning train leaves in five minutes.","sourceVideo":{"assetKey":"REPLACE_WITH_OWNED_ASSET_KEY"}},"billing":"managed"}'
```

```json tab="MCP"
{
  "tool": "estimate_cost",
  "arguments": {
    "modelId": "bytedance/seed-audio-1.5",
    "operation": "video-dubbing",
    "input": {
      "prompt": "[Measured, clear delivery] The morning train leaves in five minutes.",
      "sourceVideo": {
        "assetKey": "REPLACE_WITH_OWNED_ASSET_KEY"
      }
    },
    "billing": "managed"
  }
}
```

```bash tab="CLI"
opengen catalog search --operation video-dubbing
opengen pricing --model bytedance/seed-audio-1.5 --operation video-dubbing
```

## 3. Submit and retrieve

Verify workspace eligibility, select a route and approve the spending cap. Pass the same inputs, selected `routeId` and approved `maxCostMicros` to `POST /v1/generations` or MCP `generate`. Save a unique idempotency key before submission. Use `job_get` to follow the original request and check delivery. Keep expiring media links private. See [generation lifecycle](/docs/generations).
