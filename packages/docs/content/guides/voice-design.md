---
slug: voice-design
path: /docs/guides/voice-design
section: guides
order: 13
title: Voice design with MCP & API | OpenGen
h1: Design a new voice from a description
description: Design a new voice from a description using the OpenGen API or MCP. Check supported inputs, regional routes and the spend limit before submitting.
summary: Design a new voice from a description with the voice-design operation. Discover compatible models, estimate your cost and retrieve the private result.
agentPrompt: |
  Help me design a new voice from a description on OpenGen ({{ORIGIN}}). Use find_models with operation="voice-design", inspect the selected model with get_model and detail="full", and run estimate_cost. Show me the provider route, the price and the required hold. Check balance only if the price is above $0. Confirm rights and spending approval before using generate. Save the idempotency key and resume with job_get.
keywords: [voice-design, Voice design, qwen/qwen3-tts, MCP, API]
schemaType: HowTo
supportedOperation: voice-design
reviewedAt: 2026-12-22
mcpTopic: generation
---

Describe timbre, age, pace and accent in `systemPrompt`. Put just the words to speak in `prompt`. Replicate selects the `voice_design` mode. It returns a recording, not a saved speaker. No reference audio or preset is needed.

## 1. Check the model

Use `GET /v1/models?operation=voice-design` or MCP `find_models`. Check the exact model, route and media restrictions with `get_model` and `detail="full"`. See the [provider documentation](https://replicate.com/qwen/qwen3-tts/api/schema) for the underlying model.

## 2. Estimate cost

Send this request to `POST /v1/pricing/estimate` or use the equivalent MCP tool.

```bash tab="cURL"
curl -sS "{{ORIGIN}}/v1/pricing/estimate" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"modelId":"qwen/qwen3-tts","operation":"voice-design","input":{"prompt":"The morning train leaves in five minutes.","systemPrompt":"Warm adult storyteller, rounded vowels and a slow pace."},"billing":"managed"}'
```

```json tab="MCP"
{
  "tool": "estimate_cost",
  "arguments": {
    "modelId": "qwen/qwen3-tts",
    "operation": "voice-design",
    "input": {
      "prompt": "The morning train leaves in five minutes.",
      "systemPrompt": "Warm adult storyteller, rounded vowels and a slow pace."
    },
    "billing": "managed"
  }
}
```

```bash tab="CLI"
opengen catalog search --operation voice-design
opengen pricing --model qwen/qwen3-tts --operation voice-design
```

## 3. Submit and retrieve

Verify workspace eligibility, select a route and approve the spending cap. Pass the same inputs, selected `routeId` and approved `maxCostMicros` to `POST /v1/generations` or MCP `generate`. Save a unique idempotency key before submission. Use `job_get` to follow the original request and check delivery. Keep expiring media links private. See [generation lifecycle](/docs/generations).
