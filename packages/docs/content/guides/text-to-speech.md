---
slug: text-to-speech
path: /docs/guides/text-to-speech
section: guides
order: 10
title: Text-to-Speech API — Voice & Audio Schemas | OpenGen
h1: Synthesize speech from text prompts
description: Route and compare 17 TTS & multimodal audio models (Seed Audio 1.5, CosyVoice v3, Qwen3-TTS, ElevenLabs, MiniMax) with reference-vocal cloning.
summary: OpenGen models speech synthesis and zero-shot reference-vocal cloning under the text-to-speech operation with typed voice, speed, audio outputFormat, optional style systemPrompt, and references.audio controls across 17 audio models (ByteDance Seed Audio 1.5 & Seed TTS 3.0, Alibaba CosyVoice v3, Qwen3-TTS, xAI Grok TTS, MiniMax Speech 2.8 & 02, ElevenLabs v4/v3/v2/Flash v2.5, and OpenAI GPT-4o mini TTS). Inspect exact character limits, reference-audio support, and published pricing via GET /v1/models/{provider}/{model}?operation=text-to-speech, run POST /v1/pricing/estimate to compare routes and verify eligibility, and submit once with a persisted Idempotency-Key when an executable route is configured.
agentPrompt: |
  Walk me through a text-to-speech synthesis request on OpenGen ({{ORIGIN}}):
  1. Discover speech models via GET {{ORIGIN}}/v1/models?operation=text-to-speech (or add inputRole=references.audio to find models supporting zero-shot reference-vocal voice cloning).
  2. Inspect any TTS model via GET {{ORIGIN}}/v1/models/{provider}/{model}?operation=text-to-speech (or MCP get_model with detail="full") to verify prompt length limits, speed range, outputFormat, voice, references, and optional systemPrompt support.
  3. Run POST {{ORIGIN}}/v1/pricing/estimate (or MCP estimate_cost) to compare published regional and multi-provider rates and inspect workspaceEligibility. Stop and report if routes are documented/comparison-only on the current gateway.
  4. Only when an executable route is eligible and I confirm the spend cap, submit once with a persisted Idempotency-Key via POST {{ORIGIN}}/v1/generations or MCP generate, then retrieve the private audio output via job_get.
keywords:
  - text-to-speech API
  - voice cloning
  - Seed Audio 1.5
  - CosyVoice v3
  - Qwen3-TTS
  - Eleven v4
  - read aloud
  - read out loud
  - voiceover
schemaType: HowTo
supportedOperation: text-to-speech
reviewedAt: 2026-12-17
mcpTopic: generation
---

OpenGen `text-to-speech` uses the shared `{ modelId, operation: "text-to-speech", input }` request envelope and workspace-private `/media/...` delivery pipeline while enforcing each model's own `generationProfiles` schema (prompt length caps, `speed` bounds, `voice` options, optional style `systemPrompt`, and `references.audio` voice cloning on supported models). Inspect `GET /v1/models/{provider}/{model}?operation=text-to-speech` (or MCP `get_model` with `detail: "full"`) before sending requests.

> [!NOTE]
> Verify route executability before promising live speech synthesis. All 51 `text-to-speech` routes covering 17 audio models carry official and aggregator execution adapters (`elevenlabs`, `openai`, `byteplus`, `alibaba`, `minimax`, `xai`, `fal`, `pika`, `runway`, `replicate`, and `atlascloud`) supporting both `"billing": "managed"` and `"billing": "byok"` with zero comparison-only gaps: 8 routes are `live-verified` (the 6 official `elevenlabs-undisclosed` routes `eleven-v4`, `eleven-v4-turbo`, `eleven-v3`, `multilingual-v2`, `turbo-v2.5`, and `flash-v2.5` for MP3 synthesis, plus Atlas Cloud `atlascloud-undisclosed/xai-grok-tts` for MP3 and `atlascloud-undisclosed/bytedance-seed-audio-1.5` for WAV), while the remaining 43 routes (40 `character-1k` TTS routes, 2 `output-second` routes for `bytedance/seed-audio-1.5` on official BytePlus ModelArk and fal, and 1 token-billed route for `openai/gpt-4o-mini-tts` via OpenAI `/v1/audio/speech`) have `status: "documented"` (live execution remains unverified until configured and smoke-tested on your target gateway). Always check `workspaceEligibility` in `POST /v1/pricing/estimate`.

For Seed Audio 1.5 music, ambience, sound effects and dialogue, see [Text to audio](/docs/guides/text-to-audio). Existing speech requests remain supported.

> OpenAI lists [GPT-4o mini TTS for shutdown on January 6, 2027](https://developers.openai.com/api/docs/deprecations). Its suggested replacement uses a different API. [ElevenLabs recommends Flash v2.5 over the deprecated Turbo v2.5](https://elevenlabs.io/docs/overview/models). For direct Eleven v4 and v4 Turbo requests, the [provider limit](https://elevenlabs.io/docs/changelog) is 100,000 characters. Check each aggregator’s limit separately.

Use [voice design](/docs/guides/voice-design) for a new speaker, [voice cloning](/docs/guides/voice-cloning) for an explicitly authorized sample, or [dialogue](/docs/guides/text-to-dialogue) for speaker turns.

## 1. Compare the catalog speech models

| Model                                                                                                                | Prompt limit    | Speed bounds | Extra controls                                                                                                                    | Published tariff (per `1,000` chars unless noted)                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------- | --------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Seed Audio 1.5](/bytedance/seed-audio-1.5) (`bytedance/seed-audio-1.5`)                                             | `10,000` chars  | `0.5`–`2`    | `references` (`1–6` audio refs for voice cloning or `1` image ref), `speed`, `outputFormat` (`mp3`/`wav`), `watermark` (BytePlus) | BytePlus ModelArk Singapore & fal: `$0.15 / output minute` (`$0.0025 / output-second`, max `6` min = `$0.90` hold); Atlas Cloud: `$0.192 / output minute` (`$0.0032 / output-second`, max `6` min = `$1.152` hold). |
| [Qwen3-TTS Flash](/qwen/qwen3-tts) (`qwen/qwen3-tts-flash`)                                                          | `600` chars     | —            | `voice` (WAV output)                                                                                                              | Alibaba Model Studio: `$0.01` (Singapore) vs `$0.011469` (Beijing, rounded up from `$0.0114682`; Chinese/Han chars count as 2).                                                                                     |
| [Qwen3-TTS](/qwen/qwen3-tts?variant=qwen%2Fqwen3-tts) (`qwen/qwen3-tts`, open-weights)                               | `10,000` chars  | —            | `voice` or `references.audio` (`1` clip, `voice_clone`), `systemPrompt` (style instruction)                                       | Replicate: `$0.02` (`$20 / 1M` input characters; Apache-2.0 open weights; zero extra voice-clone fee).                                                                                                              |
| [Alibaba CosyVoice v3 Flash](/alibaba/cosyvoice-v3) (`alibaba/cosyvoice-v3-flash`)                                   | `10,000` chars  | `0.5`–`2`    | `voice` or `references.audio` (`1` clip, free ephemeral enrollment), `speed`, `seed`, `outputFormat` (`mp3`/`wav`)                | Alibaba Model Studio: `$0.013` (Singapore) vs `$0.014335` (Beijing; Chinese/Han chars count as 2).                                                                                                                  |
| [Alibaba CosyVoice v3 Plus](/alibaba/cosyvoice-v3?variant=alibaba%2Fcosyvoice-v3-plus) (`alibaba/cosyvoice-v3-plus`) | `10,000` chars  | `0.5`–`2`    | `voice` or `references.audio` (`1` clip, free ephemeral enrollment), `speed`, `seed`, `outputFormat` (`mp3`/`wav`)                | Alibaba Model Studio: `$0.026` (Singapore) vs `$0.028671` (Beijing, rounded up from `$0.0286706`; Chinese/Han chars count as 2).                                                                                    |
| [Grok TTS](/xai/grok-tts) (`xai/grok-tts`)                                                                           | `60,000` chars  | `0.7`–`1.5`  | `voice`, `speed`, `outputFormat` (`mp3`/`wav`)                                                                                    | xAI (`/v1/tts`, up to `60k` chars) & fal (`xai/tts/v1`, up to `15k` chars): `$0.015` (`$15 / 1M`); Atlas Cloud (`xai/tts-v1`, up to `15k` chars): `$0.0165` (`$16.50 / 1M`).                                        |
| [Seed TTS 3.0](/bytedance/seed-tts-3.0) (`bytedance/seed-tts-3.0`)                                                   | `10,000` chars  | `0.5`–`2`    | `voice`, `speed`, `systemPrompt`, `outputFormat` (`mp3`)                                                                          | BytePlus Voice (Singapore & Europe) & fal: `$0.02` (`$20 / 1M`; Chinese chars count as 2 on BytePlus).                                                                                                              |
| [Eleven v4 Turbo](/elevenlabs/eleven-v4?variant=elevenlabs%2Feleven-v4-turbo) (`elevenlabs/eleven-v4-turbo`)         | `100,000` chars | —            | `voice`, `outputFormat` (`mp3`)                                                                                                   | Runway `$0.03` (max `2.5k` Unicode chars, rounded up to whole `$0.01` credits), ElevenLabs `$0.04` (max `100k`), fal `$0.04` (max `5k`), Atlas Cloud `$0.04` (max `10k`), Pika `$0.042` (max `10k`).                |
| [Eleven v4](/elevenlabs/eleven-v4) (`elevenlabs/eleven-v4`)                                                          | `100,000` chars | —            | `voice`, `outputFormat` (`mp3`)                                                                                                   | Runway `$0.05` (max `2.5k` Unicode chars, rounded up to whole `$0.01` credits), ElevenLabs `$0.08` (max `100k`), fal `$0.08` (max `5k`), Atlas Cloud `$0.08` (max `10k`), Pika `$0.084` (max `10k`).                |
| [Eleven Flash v2.5](/elevenlabs/flash-v2.5) (`elevenlabs/flash-v2.5`)                                                | `40,000` chars  | `0.7`–`1.2`  | `voice`, `speed`, `outputFormat` (`mp3`)                                                                                          | ElevenLabs `$0.04` (`0.5` credits/char; ultra-low-latency `~75–100ms`, max `40k` chars).                                                                                                                            |
| [Eleven Turbo v2.5](/elevenlabs/turbo-v2.5) (`elevenlabs/turbo-v2.5`)                                                | `40,000` chars  | `0.7`–`1.2`  | `voice`, `speed`, `outputFormat` (`mp3`)                                                                                          | ElevenLabs `$0.04` (max `40k`), fal `$0.05` (max `5k`), Pika `$0.053` (max `40k`).                                                                                                                                  |
| [MiniMax Speech 2.8 Turbo](/minimax/speech-2.8?variant=minimax%2Fspeech-2.8-turbo) (`minimax/speech-2.8-turbo`)      | `10,000` chars  | `0.5`–`2`    | `voice`, `speed`, `outputFormat` (`mp3`/`wav`)                                                                                    | Atlas Cloud `$0.042`; Pika `$0.051`; MiniMax, fal & Replicate `$0.06` (Chinese/Han chars count as 2 on MiniMax & Replicate).                                                                                        |
| [MiniMax Speech 2.8 HD](/minimax/speech-2.8) (`minimax/speech-2.8-hd`)                                               | `10,000` chars  | `0.5`–`2`    | `voice`, `speed`, `outputFormat` (`mp3`/`wav`)                                                                                    | Atlas Cloud `$0.070`; Pika `$0.085`; MiniMax, fal & Replicate `$0.10` (Chinese/Han chars count as 2 on MiniMax & Replicate).                                                                                        |
| [MiniMax Speech-02 HD](/minimax/speech-02-hd) (`minimax/speech-02-hd`)                                               | `10,000` chars  | `0.5`–`2`    | `voice`, `speed`, `outputFormat` (`mp3`/`wav`)                                                                                    | MiniMax & fal: `$0.10` (`$100 / 1M` characters; Chinese/Han chars count as 2 on MiniMax).                                                                                                                           |
| [Eleven v3](/elevenlabs/eleven-v3) (`elevenlabs/eleven-v3`)                                                          | `5,000` chars   | —            | `voice`, `outputFormat` (`mp3`)                                                                                                   | ElevenLabs `$0.08`, fal `$0.10`, Atlas Cloud `$0.10`, Runway `$0.20` (`1` credit / `50` chars).                                                                                                                     |
| [Eleven Multilingual v2](/elevenlabs/multilingual-v2) (`elevenlabs/multilingual-v2`)                                 | `10,000` chars  | `0.7`–`1.2`  | `voice`, `speed`, `outputFormat` (`mp3`)                                                                                          | ElevenLabs `$0.08` (max `10k`), fal `$0.10` (max `5k`), Pika `$0.105` (max `10k`), Runway `$0.20` (`1` credit / `50` chars, max `1k` chars).                                                                        |
| [GPT-4o mini TTS](/openai/gpt-4o-mini-tts) (`openai/gpt-4o-mini-tts`)                                                | `4,096` chars   | `0.25`–`4`   | `voice`, `speed`, `systemPrompt` (tone/pacing instructions), `outputFormat` (`mp3`/`wav`)                                         | `$0.60 / 1M` text input tokens + `$12.00 / 1M` audio output tokens (estimated `~$0.015 / minute`).                                                                                                                  |

`text-to-speech` rejects video-frame/mask fields (`firstFrame`, `lastFrame`, `sourceVideo`, `mask`, `resolution`, `aspectRatio`), rejects `references` on models that do not advertise reference capabilities, and rejects non-audio `outputFormat` values (`png`, `jpeg`, `webp`, `mp4`) with `400 invalid_generation`. Filter `GET /v1/models?operation=text-to-speech&inputRole=references.audio` (or MCP `find_models`) to discover voice-cloning models (`bytedance/seed-audio-1.5`, `alibaba/cosyvoice-v3-flash`, `alibaba/cosyvoice-v3-plus`, and `qwen/qwen3-tts`).

```bash tab="cURL"
curl --fail-with-body \
  "{{ORIGIN}}/v1/models?operation=text-to-speech"

curl --fail-with-body \
  "{{ORIGIN}}/v1/models/minimax/speech-02-hd?operation=text-to-speech"

curl --fail-with-body \
  "{{ORIGIN}}/v1/models/openai/gpt-4o-mini-tts?operation=text-to-speech"
```

```ts tab="TypeScript"
const origin = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const detail = await fetch(
  `${origin}/v1/models/minimax/speech-02-hd?operation=text-to-speech`,
).then((r) => r.json());
console.log(detail.model.generationProfiles[0], detail.pricing);
```

```python tab="Python"
import os
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
with httpx.Client(timeout=30.0) as client:
    detail = client.get(
        f"{origin}/v1/models/minimax/speech-02-hd",
        params={"operation": "text-to-speech"},
    ).raise_for_status().json()
    print(detail["model"]["generationProfiles"][0], detail["pricing"])
```

```json tab="MCP"
{
  "tool": "get_model",
  "arguments": {
    "id": "minimax/speech-02-hd",
    "operation": "text-to-speech",
    "detail": "full"
  }
}
```

```bash tab="CLI"
opengen catalog search --operation text-to-speech
opengen catalog get minimax/speech-02-hd
opengen pricing --model minimax/speech-02-hd --operation text-to-speech
```

## 2. Estimate cost and route eligibility with MiniMax Speech-02 HD

Use `POST /v1/pricing/estimate` first to check route eligibility and character-based pricing (`$0.10 / 1,000` characters).

```bash tab="cURL"
set -eu
umask 077
if [ -e tts-submission.key ]; then
  echo "Existing tts-submission.key found; recover read-only via GET /v1/generations/lookup before replacing tts-request.json." >&2
  exit 1
fi
rm -f tts-request.json
cat <<'JSON' > tts-request.json
{
  "modelId": "minimax/speech-02-hd",
  "operation": "text-to-speech",
  "input": {
    "prompt": "Welcome to OpenGen. Your private media generation job has finished and is ready to download.",
    "voice": "English_CalmWoman",
    "speed": 1,
    "outputFormat": "mp3"
  },
  "routeId": "minimax-undisclosed/minimax-speech-02-hd",
  "billing": "managed",
  "maxCostMicros": 150000
}
JSON
chmod 600 tts-request.json

# Dry-run estimate only (review selectedRouteId, recommendedMaxCostMicros, and workspaceEligibility)
curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/pricing/estimate" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  --data @tts-request.json
```

```json tab="MCP"
{
  "tool": "estimate_cost",
  "arguments": {
    "modelId": "minimax/speech-02-hd",
    "operation": "text-to-speech",
    "input": {
      "prompt": "Welcome to OpenGen. Your private media generation job has finished and is ready to download.",
      "voice": "English_CalmWoman",
      "speed": 1,
      "outputFormat": "mp3"
    },
    "routeId": "minimax-undisclosed/minimax-speech-02-hd",
    "billing": "managed",
    "maxCostMicros": 150000
  }
}
```

```bash tab="CLI"
opengen pricing estimate --input tts-request.json
```

### Submit once after reviewing the estimate

Run this step only after reviewing the estimate output above and confirming an executable route is eligible (`selectedRouteId != null`, `executableCandidateCount > 0`, `blockers: []`) and confirming `maxCostMicros`.

```bash tab="cURL"
set -eu
umask 077
if [ -e tts-submission.key ]; then
  echo "Existing tts-submission.key found; recover read-only via GET /v1/generations/lookup before creating a new submission." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="tts-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > tts-submission.key)

curl --fail-with-body \
  -X POST "{{ORIGIN}}/v1/generations" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $IDEMPOTENCY_KEY" \
  -H "Prefer: wait=20" \
  --data @tts-request.json > tts-receipt.json
```

```ts tab="TypeScript"
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const origin = process.env.OPENGEN_API_URL ?? '{{ORIGIN}}';
const headers = {
  Authorization: `Bearer ${process.env.OPENGEN_API_KEY}`,
  'Content-Type': 'application/json',
};

const ttsPayload = {
  modelId: 'minimax/speech-02-hd',
  operation: 'text-to-speech',
  input: {
    prompt:
      'Welcome to OpenGen. Your private media generation job has finished and is ready to download.',
    voice: 'English_CalmWoman',
    speed: 1,
    outputFormat: 'mp3',
  },
  routeId: 'minimax-undisclosed/minimax-speech-02-hd',
  billing: 'managed',
  maxCostMicros: 150000,
} as const;

const estRes = await fetch(`${origin}/v1/pricing/estimate`, {
  method: 'POST',
  headers,
  body: JSON.stringify(ttsPayload),
});
if (!estRes.ok) throw new Error(`Estimate failed (${estRes.status}): ${await estRes.text()}`);
const estimate = await estRes.json();
console.log('Review estimate before submitting:', estimate);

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
  const idempotencyKey = `tts-${randomUUID()}`;
  await writeFile(
    'tts-submission.json',
    JSON.stringify({ idempotencyKey, payload: ttsPayload }, null, 2),
    { mode: 0o600, flag: 'wx' },
  );
  const genRes = await fetch(`${origin}/v1/generations`, {
    method: 'POST',
    headers: { ...headers, 'Idempotency-Key': idempotencyKey, Prefer: 'wait=20' },
    body: JSON.stringify(ttsPayload),
  });
  if (!genRes.ok) throw new Error(`Generation failed (${genRes.status}): ${await genRes.text()}`);
  const job = await genRes.json();
  console.log(job.id, job.status, job.outputs);
}
```

```python tab="Python"
import json
import os
import uuid
import httpx

origin = os.environ.get("OPENGEN_API_URL", "{{ORIGIN}}")
auth = {"Authorization": f"Bearer {os.environ['OPENGEN_API_KEY']}"}
tts_payload = {
    "modelId": "minimax/speech-02-hd",
    "operation": "text-to-speech",
    "input": {
        "prompt": "Welcome to OpenGen. Your private media generation job has finished and is ready to download.",
        "voice": "English_CalmWoman",
        "speed": 1,
        "outputFormat": "mp3",
    },
    "routeId": "minimax-undisclosed/minimax-speech-02-hd",
    "billing": "managed",
    "maxCostMicros": 150000,
}

with httpx.Client(timeout=45.0) as client:
    estimate = client.post(f"{origin}/v1/pricing/estimate", headers=auth, json=tts_payload).raise_for_status().json()
    print("Review estimate before submitting:", estimate)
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
        idempotency_key = f"tts-{uuid.uuid4()}"
        fd = os.open("tts-submission.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump({"idempotencyKey": idempotency_key, "payload": tts_payload}, handle, indent=2)
        job = client.post(
            f"{origin}/v1/generations",
            headers={**auth, "Idempotency-Key": idempotency_key, "Prefer": "wait=20"},
            json=tts_payload,
        ).raise_for_status().json()
        print(job["id"], job["status"], job.get("outputs"))
```

```json tab="MCP"
{
  "tool": "generate",
  "arguments": {
    "idempotencyKey": "tts-example-001",
    "modelId": "minimax/speech-02-hd",
    "operation": "text-to-speech",
    "input": {
      "prompt": "Welcome to OpenGen. Your private media generation job has finished and is ready to download.",
      "voice": "English_CalmWoman",
      "speed": 1,
      "outputFormat": "mp3"
    },
    "routeId": "minimax-undisclosed/minimax-speech-02-hd",
    "billing": "managed",
    "maxCostMicros": 150000,
    "waitMs": 20000
  }
}
```

```bash tab="CLI"
set -eu
umask 077
if [ -e tts-submission.key ]; then
  echo "Existing tts-submission.key found; run 'opengen job recover --idempotency-key \"\$(cat tts-submission.key)\"' before creating a new submission." >&2
  exit 1
fi
RAW_UUID="$(uuidgen)"
[ -n "$RAW_UUID" ] || { echo "uuidgen failed" >&2; exit 1; }
IDEMPOTENCY_KEY="tts-$(printf '%s' "$RAW_UUID" | tr '[:upper:]' '[:lower:]')"
(set -C; printf '%s\n' "$IDEMPOTENCY_KEY" > tts-submission.key)
opengen generate --input tts-request.json --idempotency-key "$IDEMPOTENCY_KEY" --wait 20 > tts-receipt.json
```

## 3. Zero-shot reference-vocal cloning (`references.audio`)

Four `text-to-speech` models accept private uploaded audio clips in `input.references` (`type: "audio"`) for zero-shot vocal cloning without separate voice-slot charges:

- **[Seed Audio 1.5](/bytedance/seed-audio-1.5)** (`bytedance/seed-audio-1.5`) across official **BytePlus ModelArk Singapore** (`dola-seed-audio-1-5-261128`) and **fal** (`bytedance/seed-audio-1.5/text-to-audio`): accepts `1–6` reference audio clips (`2–30s` WAV/MP3 each, `<= 15 MB`) or `1` reference image (mutually exclusive with audio refs) at `$0.15 / output minute` (`$0.0025 / output-second`, `$0.90` conservative 6-minute hold, settled against actual generated duration).
- **[Alibaba CosyVoice v3 Flash / Plus](/alibaba/cosyvoice-v3)** (`alibaba/cosyvoice-v3-flash`, `alibaba/cosyvoice-v3-plus`): accepts `1` reference audio clip (`10–20s` clean speech recommended, mutually exclusive with `voice`), enrolling an ephemeral voice on Alibaba Model Studio (`voice-enrollment`, `$0`) and deleting it automatically after synthesis.
- **[Qwen3-TTS](/qwen/qwen3-tts?variant=qwen%2Fqwen3-tts)** (`qwen/qwen3-tts` on Replicate): accepts `1` reference audio clip (`mode: "voice_clone"`, mutually exclusive with `voice`) at the standard `$0.02 / 1,000` character rate.

```json
{
  "modelId": "bytedance/seed-audio-1.5",
  "operation": "text-to-speech",
  "input": {
    "prompt": "Speaking in the exact voice of @Audio 1 with a warm studio cadence: \"Welcome back to the launch update.\"",
    "references": [
      { "type": "audio", "asset": { "assetKey": "inputs/<workspace>/<voice-sample>.mp3" } }
    ],
    "outputFormat": "mp3",
    "speed": 1
  },
  "routeId": "byteplus-modelark-ap-southeast-1/bytedance-seed-audio-1.5",
  "billing": "managed",
  "maxCostMicros": 900000
}
```

## 4. Steerable delivery instructions with GPT-4o mini TTS

[GPT-4o mini TTS](/openai/gpt-4o-mini-tts) (`openai/gpt-4o-mini-tts`) adds `input.systemPrompt` to steer speaking tone, pacing, and emphasis (up to `4,096` prompt characters and `speed` `0.25`–`4`) via OpenAI `/v1/audio/speech` (`stream_format: "sse"`). Managed billing reserves a conservative upper-bound token ceiling (UTF-8 byte text bound + `16,384` audio output tokens) and settles against authoritative OpenAI SSE `speech.audio.done` token usage (releasing any unused hold), or pass `"billing": "byok"` (omitting `maxCostMicros`) to use your own OpenAI key:

```json
{
  "modelId": "openai/gpt-4o-mini-tts",
  "operation": "text-to-speech",
  "input": {
    "prompt": "Your build pipeline succeeded with zero warnings.",
    "voice": "coral",
    "speed": 1,
    "systemPrompt": "Speak in a calm, clear technical narration style with brief pauses between clauses.",
    "outputFormat": "mp3"
  },
  "routeId": "openai-undisclosed/openai-gpt-4o-mini-tts",
  "billing": "byok"
}
```

## 5. Download audio privately or feed it into video

Delivered MP3 (`audio/mpeg`) and WAV (`audio/wav`) outputs download over short-lived first-party `/media/...` URLs and can also be promoted into private workspace inputs with `POST /v1/assets` (`{ "source": "job_output", "sourceJobId": "<audio-job-uuid>", "outputIndex": 0 }`) for audio-conditioned [Reference to Video](/docs/guides/reference-to-video) workflows.

## Next steps

- Pair generated narration with synchronized visual clips in [Reference to Video](/docs/guides/reference-to-video).
- Compare per-unit pricing disclosures across all modalities in [Pricing and Analytics](/docs/pricing-and-analytics).
