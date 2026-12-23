---
slug: text-to-audio
path: /docs/guides/text-to-audio
section: guides
order: 11
title: Seed Audio 1.5 API & MCP for Music and Effects | OpenGen
h1: Generate music, sound effects and dialogue
description: Use Seed Audio 1.5 through OpenGen MCP or REST to generate music, sound effects, ambience and dialogue as MP3 or WAV. Compare prices before you generate.
summary: Describe a sound scene in a prompt. Seed Audio 1.5 generates a mixed audio track. Use separate requests for layers that need independent editing.
agentPrompt: |
  Help me generate audio through OpenGen ({{ORIGIN}}). Discover text-to-audio with find_models, inspect bytedance/seed-audio-1.5 with get_model and detail="full", then run estimate_cost for my prompt. Show the selected route, estimated price and recommendedMaxCostMicros. Check balance only if the price is above $0. Ask for approval before using generate. Save one idempotencyKey and resume with job_get.
keywords:
  - text-to-audio API
  - Seed Audio 1.5
  - music
  - sound effects
  - dialogue
  - ambience
  - song
schemaType: HowTo
supportedOperation: text-to-audio
reviewedAt: 2026-12-21
mcpTopic: generation
---

Use [Seed Audio 1.5](/bytedance/seed-audio-1.5) for a sound scene, score, spoken line or isolated sound effect. Existing `text-to-speech` requests still work. For a video with synchronized action, use a video model with native audio and generate a separate soundtrack only when needed.

## 1. Choose what to generate

Describe the setting, timing and instruments in brackets. Put dialogue in quotation marks. One request returns one mix. For independent control over speech, music and effects, generate each separately and combine the tracks with [render_composition](/docs/media-processing).

- **Music** — [Slow instrumental piano. Strings swell, then fade to silence. No vocals.]
- **Sound effects** — [A metal latch clicks twice. A heavy door opens. No music or speech.]
- **Ambience** — [Rain on a glass roof with distant thunder. No voices.]
- **Dialogue** — [A woman whispers] “The train is here.” [Footsteps approach.]

Find models with `GET /v1/models?operation=text-to-audio` or MCP `find_models`. Inspect the operation schema and provider restrictions before adding a reference. Seed Audio accepts up to six authorized audio references or one image. Leave references out to create a new track from text alone.

## 2. Estimate the request

```bash tab="cURL"
curl -sS "{{ORIGIN}}/v1/pricing/estimate" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"modelId":"bytedance/seed-audio-1.5","operation":"text-to-audio","billing":"managed","input":{"prompt":"[Instrumental piano over gentle rain. No speech.]","outputFormat":"wav"}}'
```

```json tab="MCP"
{
  "tool": "estimate_cost",
  "arguments": {
    "modelId": "bytedance/seed-audio-1.5",
    "operation": "text-to-audio",
    "billing": "managed",
    "input": {
      "prompt": "[Instrumental piano over gentle rain. No speech.]",
      "outputFormat": "wav"
    }
  }
}
```

```bash tab="CLI"
opengen catalog search --operation text-to-audio
opengen pricing --model bytedance/seed-audio-1.5 --operation text-to-audio
```

## 3. Generate and retrieve the track

With workspace access, verify eligibility and approve the selected regional route and spending limit. The hold can cover up to six minutes even for short prompts. The final charge depends on provider usage. Choose MP3 for a compact file or WAV for editing.

Submit the same request to `POST /v1/generations` or MCP `generate` with the selected `routeId` and approved `maxCostMicros`. Persist an `Idempotency-Key` header or MCP `idempotencyKey` before sending. Use `GET /v1/generations/{id}` or `job_get` to follow the original job. Keep output links private. See [generation lifecycle](/docs/generations) for recovery and delivery.

For a dedicated narrator or a specific voice preset, see [Text to speech](/docs/guides/text-to-speech).
