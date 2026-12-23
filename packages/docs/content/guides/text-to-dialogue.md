---
slug: text-to-dialogue
path: /docs/guides/text-to-dialogue
section: guides
order: 18
title: Multi-speaker dialogue with MCP & API | OpenGen
h1: Write a script for multiple speakers
description: Write a script for multiple speakers using the OpenGen API or MCP. Check supported inputs, regional routes and the spend limit before submitting.
summary: Write a script for multiple speakers with the text-to-dialogue operation. Discover compatible models, estimate your cost and retrieve the private result.
agentPrompt: |
  Help me write a script for multiple speakers on OpenGen ({{ORIGIN}}). Use find_models with operation="text-to-dialogue", inspect the selected model with get_model and detail="full", and run estimate_cost. Show me the provider route, the price and the required hold. Check balance only if the price is above $0. Confirm rights and spending approval before using generate. Save the idempotency key and resume with job_get.
keywords:
  - text-to-dialogue
  - Multi-speaker dialogue
  - elevenlabs/eleven-v3
  - MCP
  - API
  - podcast
  - conversation
schemaType: HowTo
supportedOperation: text-to-dialogue
reviewedAt: 2026-12-22
mcpTopic: generation
---

Write one turn per line. Begin each line with a supported standard ElevenLabs voice, then a colon and the words to speak. Use at least two turns and up to ten voices. Keep the complete prompt within 3,000 characters and the spoken text within 2,000. Only the spoken text is used for per-character pricing. This operation returns one MP3 from the direct ElevenLabs dialogue endpoint.

## 1. Check the model

Use `GET /v1/models?operation=text-to-dialogue` or MCP `find_models`. Check the exact model, route and media restrictions with `get_model` and `detail="full"`. See the [provider documentation](https://elevenlabs.io/docs/api-reference/text-to-dialogue/convert) for the underlying model.

## 2. Estimate cost

Send this request to `POST /v1/pricing/estimate` or use the equivalent MCP tool.

```bash tab="cURL"
curl -sS "{{ORIGIN}}/v1/pricing/estimate" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"modelId":"elevenlabs/eleven-v3","operation":"text-to-dialogue","input":{"prompt":"George: What time is the train?\nSarah: It leaves at dawn."},"billing":"managed"}'
```

```json tab="MCP"
{
  "tool": "estimate_cost",
  "arguments": {
    "modelId": "elevenlabs/eleven-v3",
    "operation": "text-to-dialogue",
    "input": {
      "prompt": "George: What time is the train?\nSarah: It leaves at dawn."
    },
    "billing": "managed"
  }
}
```

```bash tab="CLI"
opengen catalog search --operation text-to-dialogue
opengen pricing --model elevenlabs/eleven-v3 --operation text-to-dialogue
```

## 3. Submit and retrieve

Verify workspace eligibility, select a route and approve the spending cap. Pass the same inputs, selected `routeId` and approved `maxCostMicros` to `POST /v1/generations` or MCP `generate`. Save a unique idempotency key before submission. Use `job_get` to follow the original request and check delivery. Keep expiring media links private. See [generation lifecycle](/docs/generations).
