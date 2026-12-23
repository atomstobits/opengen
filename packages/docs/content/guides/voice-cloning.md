---
slug: voice-cloning
path: /docs/guides/voice-cloning
section: guides
order: 12
title: Voice cloning with MCP & API | OpenGen
h1: Clone an authorized voice
description: Clone an authorized voice using the OpenGen API or MCP. Check supported inputs, regional routes and the spend limit before submitting.
summary: Clone an authorized voice with the voice-cloning operation. Discover compatible models, estimate your cost and retrieve the private result.
agentPrompt: |
  Help me clone an authorized voice on OpenGen ({{ORIGIN}}). Use find_models with operation="voice-cloning", inspect the selected model with get_model and detail="full", and run estimate_cost. Show me the provider route, the price and the required hold. Check balance only if the price is above $0. Confirm rights and spending approval before using generate. Save the idempotency key and resume with job_get.
keywords: [voice-cloning, Voice cloning, qwen/qwen3-tts, MCP, API]
schemaType: HowTo
supportedOperation: voice-cloning
reviewedAt: 2026-12-22
mcpTopic: generation
---

Use one authorized audio sample with Qwen3-TTS on Replicate or CosyVoice v3. Seed Audio accepts one to six samples. Do not combine the sample with a preset voice. The output is new speech, not a reusable voice ID.

## 1. Check the model

Use `GET /v1/models?operation=voice-cloning` or MCP `find_models`. Check the exact model, route and media restrictions with `get_model` and `detail="full"`. See the [provider documentation](https://replicate.com/qwen/qwen3-tts) for the underlying model.

## 2. Estimate cost

Register the authorized input with `upload_asset` and replace the placeholder with the returned private key. Send this request to `POST /v1/pricing/estimate` or use the equivalent MCP tool.

```bash tab="cURL"
curl -sS "{{ORIGIN}}/v1/pricing/estimate" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"modelId":"qwen/qwen3-tts","operation":"voice-cloning","input":{"prompt":"[Use a clean voice sample.] The morning train leaves in five minutes.","references":[{"type":"audio","asset":{"assetKey":"REPLACE_WITH_OWNED_ASSET_KEY"}}]},"billing":"managed"}'
```

```json tab="MCP"
{
  "tool": "estimate_cost",
  "arguments": {
    "modelId": "qwen/qwen3-tts",
    "operation": "voice-cloning",
    "input": {
      "prompt": "[Use a clean voice sample.] The morning train leaves in five minutes.",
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
opengen catalog search --operation voice-cloning
opengen pricing --model qwen/qwen3-tts --operation voice-cloning
```

## 3. Submit and retrieve

Verify workspace eligibility, select a route and approve the spending cap. Pass the same inputs, selected `routeId` and approved `maxCostMicros` to `POST /v1/generations` or MCP `generate`. Save a unique idempotency key before submission. Use `job_get` to follow the original request and check delivery. Keep expiring media links private. See [generation lifecycle](/docs/generations).
