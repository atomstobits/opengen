# OpenGen CLI

After installing the published portable [@opengen-dev/cli](https://www.npmjs.com/package/@opengen-dev/cli) package (from npm into an isolated prefix or from a checksum-verified offline release bundle), run `opengen <command>` without a checkout. Source developers may use `npm run cli -- <command>`. The CLI uses the shared SDK and fixed native operation registry; it contains no separate routing, pricing, account or settlement rules. All command responses (other than `--help` and `--version`) print JSON natively.

`OPENGEN_API_URL` selects the gateway, defaulting to `https://opengen.dev` (legacy `MEDIA_ROUTER_URL` alias supported; set `OPENGEN_API_URL=http://127.0.0.1:4310` for a local dev server). Run browser login or supply your workspace key through `OPENGEN_API_KEY` (legacy `OPENGEN_TOKEN` / `MEDIA_ROUTER_TOKEN` aliases supported) in an ignored local environment file or secret manager. An explicit environment token takes precedence over saved browser login. Credentials have no command-line option. Keep provider-connection input in a private file or stdin rather than shell history. Do not share the installation operator token as a customer key.

## Browser login

```sh
npm run cli -- login
npm run cli -- status
npm run cli -- logout
```

`login` opens the gateway's browser consent flow to select a paying workspace. It saves the scoped session in a private local profile; `status`, `doctor` and bare `opengen` perform read-only gateway diagnosis without refreshing or changing credentials. They distinguish credentials present from authenticated access and generation scope, then report account, paying workspace, scopes, balance, configured routes, policy and the next blocker. A configured token alone never means connected. Other authenticated commands refresh the session when needed. `logout` revokes and removes the saved authorization. An independently configured `OPENGEN_API_KEY` (or legacy `OPENGEN_TOKEN` / `MEDIA_ROUTER_TOKEN`) remains active until you remove it from your environment.

### Without a browser on this machine

Your browser can be on another device. The tool then prints a link and a code. Open the link on your phone or another computer, check that the page shows the same code, and approve:

```sh
npm run cli -- login --device
```

Over SSH and on Linux without a display, `login` does this by itself. The code works for 15 minutes and for one sign-in. Only continue on the page if you ran the command yourself.

If there is also no terminal, for example because an agent runs the command, `login` does not wait. It prints the link and the code and ends. Finish with `login --resume`. An agent can also ask for this:

```sh
npm run cli -- login --no-wait
npm run cli -- login --resume
```

The first prints the link and the code as JSON and ends. The second waits for the approval. Without a terminal it returns `"status": "waiting"` after about two minutes; run it again until the code ends. Ctrl-C only stops the wait, so `login --resume` can still finish. Between the two, the unfinished sign-in is in `login-pending.json` next to the login profile, readable only by you.

While nobody has approved, `login` and `login --resume` end with exit code 1, so a script does not go on without a login. `login --no-wait` ends with 0 once it has printed the link and the code.

For scripts and CI, create an API key at [/app/keys](https://opengen.dev/app/keys) and set `OPENGEN_API_KEY`. Then no sign-in is needed.

Login itself does not submit a generation or grant managed credit. Check `/docs/clients` for dated client and route verification boundaries.

## Discover models, routes and published pricing

```sh
npm run cli -- catalog search "gpt-image-2.5"
npm run cli -- catalog get openai/gpt-image-2.5-flare
npm run cli -- collections
npm run cli -- routes --model openai/gpt-image-2.5-flare
npm run cli -- pricing --model openai/gpt-image-2.5-flare
npm run cli -- pricing --modality video --provider byteplus --region ap-southeast-1
npm run cli -- pricing estimate --input /absolute/private/request.json
```

`pricing` queries the public, unauthenticated `GET /v1/pricing` endpoint and prints per-unit `rates`, `publishedPricing`, and `pricingSource` JSON for matching routes. Optional filters: `--model`, `--route`, `--provider`, `--region`, `--modality` (`image|video|audio`), and `--operation`. `pricing estimate` calls the stateless `POST /v1/pricing/estimate` dry-run estimator without reserving credits or calling upstream providers. `catalog search` calls compact `GET /v1/models` (supporting `--modality image|video|audio`, `--provider`, `--region`, `--family`, `--operation`, `--input-role`, and `--collection`; pass `?expand=schemas` on REST if you need embedded `generationProfiles` across list results), while `catalog get <id>` inspects full schemas, regional routes, privacy disclosures, and published pricing for one exact model via `GET /v1/models/{provider}/{model}`.

`request.json` contains the native `GenerateInput`: `{modelId, operation, input: {common and model-specific generation arguments}, routing?, routeId?, billing?, maxCostMicros?}`. Inspect `models.schema` (or `catalog get`) with the exact `{modelId, operation}` to discover supported fields and limits. Review published route pricing and route status before submitting; a documented catalog entry is not live account verification. Inline canonical JSON is also accepted for `generate`; private files avoid putting prompts in shell history.

## Supported models

<!-- BEGIN:SUPPORTED_MODELS -->

- **Video (18 series):** [Seedance 2.6](https://opengen.dev/bytedance/seedance-2.6) · [Seedance 2.5](https://opengen.dev/bytedance/seedance-2.5) · [Seedance 2.0](https://opengen.dev/bytedance/seedance-2.0) · [Seedance 1.0](https://opengen.dev/bytedance/seedance-1.0) · [Kling 4.5](https://opengen.dev/kling/kling-4.5) · [Kling 4.0](https://opengen.dev/kling/kling-4.0) · [Wan 3.0](https://opengen.dev/alibaba/wan-3.0) · [HappyHorse 1.1](https://opengen.dev/alibaba/happy-horse-1.1) · [HappyWan](https://opengen.dev/alibaba/happy-wan) · [MiniMax H3](https://opengen.dev/minimax/h3) · [Gemini Omni 1.2 Flash](https://opengen.dev/google/gemini-omni-1.2-flash) · [Gemini Omni 1.1 Flash](https://opengen.dev/google/gemini-omni-1.1-flash) · [FLUX 3 Video](https://opengen.dev/bfl/flux-3-video) · [Grok Imagine Video](https://opengen.dev/xai/grok-imagine-video) · [Muse Video 2](https://opengen.dev/meta/muse-video-2) · [Claude Opus](https://opengen.dev/anthropic/claude-opus) · [GPT Astra](https://opengen.dev/openai/gpt-astra) · [Blender Render](https://opengen.dev/opengen/blender-render)
- **Image (22 series):** [Kling Image 4](https://opengen.dev/kling/kling-image-4) · [MiniMax H3 Image](https://opengen.dev/minimax/h3-image) · [FLUX 3 Image](https://opengen.dev/bfl/flux-3-image) · [GPT Image 2.6](https://opengen.dev/openai/gpt-image-2.6) · [GPT Image 2.5](https://opengen.dev/openai/gpt-image-2.5) · [GPT Image 2](https://opengen.dev/openai/gpt-image-2) · [Nano Banana 3](https://opengen.dev/google/nano-banana-3) · [Nano Banana 2.1](https://opengen.dev/google/nano-banana-2.1) · [Nano Banana Pro](https://opengen.dev/google/nano-banana-pro) · [Nano Banana 2](https://opengen.dev/google/nano-banana-2) · [Nano Banana 2 Lite](https://opengen.dev/google/nano-banana-2-lite) · [Grok Imagine Image 2.0](https://opengen.dev/xai/grok-imagine-image-2.0) · [Seedream 5.5](https://opengen.dev/bytedance/seedream-5.5) · [Seedream 5.0 Pro](https://opengen.dev/bytedance/seedream-5.0-pro) · [Seedream 5.0 Flash](https://opengen.dev/bytedance/seedream-5.0-flash) · [Seedream 5.0 Lite](https://opengen.dev/bytedance/seedream-5.0-lite) · [Seedream 4.5](https://opengen.dev/bytedance/seedream-4.5) · [Seedream 4.0](https://opengen.dev/bytedance/seedream-4.0) · [Qwen Image 2.1](https://opengen.dev/qwen/image-2.1) · [Qwen Image 3.0 Pro](https://opengen.dev/qwen/image-3.0-pro) · [Clarity Upscaler](https://opengen.dev/clarity/clarity-upscaler) · [BRIA RMBG 2.0](https://opengen.dev/bria/remove-background)
- **Audio & Speech (13 series):** [GPT-4o mini TTS](https://opengen.dev/openai/gpt-4o-mini-tts) · [MiniMax Speech-02 HD](https://opengen.dev/minimax/speech-02-hd) · [Alibaba CosyVoice v3](https://opengen.dev/alibaba/cosyvoice-v3) · [Qwen3-TTS](https://opengen.dev/qwen/qwen3-tts) · [Grok TTS](https://opengen.dev/xai/grok-tts) · [MiniMax Speech 2.8](https://opengen.dev/minimax/speech-2.8) · [Seed TTS 3.0](https://opengen.dev/bytedance/seed-tts-3.0) · [Seed Audio 1.5](https://opengen.dev/bytedance/seed-audio-1.5) · [Eleven v4](https://opengen.dev/elevenlabs/eleven-v4) · [Eleven v3](https://opengen.dev/elevenlabs/eleven-v3) · [Eleven Multilingual v2](https://opengen.dev/elevenlabs/multilingual-v2) · [Eleven Turbo v2.5](https://opengen.dev/elevenlabs/turbo-v2.5) · [Eleven Flash v2.5](https://opengen.dev/elevenlabs/flash-v2.5)
- **3D (13 series):** [Tripo H3.5](https://opengen.dev/tripo/tripo-h3.5) · [Tripo H3.1](https://opengen.dev/tripo/tripo-h3.1) · [Meshy 7.5](https://opengen.dev/meshy/meshy-7.5) · [Meshy 7 Retexture](https://opengen.dev/meshy/meshy-7-retexture) · [Meshy Rigging](https://opengen.dev/meshy/meshy-rigging) · [Seed3D 3.0](https://opengen.dev/bytedance/seed3d-3.0) · [Hunyuan 3D 3.6](https://opengen.dev/tencent/hunyuan-3d-3.6) · [Hunyuan 3D 3.1](https://opengen.dev/tencent/hunyuan-3d-3.1) · [Rodin 2.5](https://opengen.dev/hyper3d/rodin-2.5) · [Rodin Gen-2](https://opengen.dev/hyper3d/rodin-2) · [Hyper3D Rigging](https://opengen.dev/hyper3d/rigging) · [TRELLIS 2](https://opengen.dev/microsoft/trellis-2) · [Sperid Labs Idol](https://opengen.dev/speridlabs/idol)
- **Interactive Worlds (5 series):** [Genie 4](https://opengen.dev/google/genie-4) · [ABot-World-0](https://opengen.dev/alibaba/abot-world-0) · [Eden Live](https://opengen.dev/vast/eden-live) · [MiniMax H3 Max Director](https://opengen.dev/minimax/h3-max-director) · [LingBot World 2](https://opengen.dev/robbyant/lingbot-world-2)

<!-- END:SUPPORTED_MODELS -->

## Upload and list references

```sh
npm run cli -- upload /absolute/private/source.png
npm run cli -- assets list
```

The CLI accepts PNG, JPEG, WebP images, MP4/WebM video, MPEG/WAV/Ogg/FLAC/MP4/WebM audio, and PDF documents up to 100 MiB. Use `--media-type` with one of those exact MIME types when the filename does not identify its format. The gateway validates the uploaded object and the selected generation operation/provider remains authoritative about allowed references.

Upload runs prepare → one storage PUT → complete and prints `asset: {assetKey}`, media type and size. It never forwards your gateway Authorization header to storage or prints signed storage URLs. Put the returned asset in a named role such as `input.firstFrame`, `input.lastFrame`, `input.sourceVideo` or `input.mask`, or in an ordered `input.references` entry `{type: 'image', asset: {assetKey}}`. Select a role/type supported by the inspected model; do not persist a temporary preview URL. A failed upload attempts to remove its newly prepared object and never starts generation or repeats the PUT automatically.

## Submit once, then resume

```sh
npm run cli -- generate --input /absolute/private/request.json --idempotency-key my-persisted-request-key --wait 25
npm run cli -- job recover --idempotency-key my-persisted-request-key
npm run cli -- job get RETURNED_JOB_ID
npm run cli -- job wait RETURNED_JOB_ID --timeout-ms 900000
npm run cli -- job resume RETURNED_JOB_ID --timeout-ms 900000
npm run cli -- job purge-outputs RETURNED_JOB_ID
```

Persist the **exact input and key before** generation. Persist the returned job ID before waiting. The CLI never retries paid submission automatically. After a disconnect, retain that input/key and use `opengen job recover --idempotency-key KEY`, which performs read-only lookup and returns the existing ID when visible. If it finds no job, run the same generate command again with the same input and key: one key never makes two jobs. Never replace an uncertain submission with a new key. The receipt-based [generation example](../../examples/README.md) automates local persistence if desired.

`job wait` and `job resume` default to 15 minutes and only read the existing ID. Results and structured JSON errors include the known job ID, independent acceptance/delivery/billing states and an exact origin-pinned safe resume command. Generic errors preserve server codes and canonical argument issues when available. Timeout or Ctrl-C stops the client wait; it does not cancel provider work. `submission-unknown` returns for reconciliation rather than starting another job. `job get` returns the full route, attempt, delivery, provenance and cost state. Media success, delivery availability and `settledMicros` are independent; a null settlement is not a refund. Refreshed output URLs can be obtained through a later authenticated job read.

Cancellation is separate and explicit:

```sh
npm run cli -- job cancel RETURNED_JOB_ID
```

Running provider tasks may reject cancellation. A cancellation request does not establish refundability.

## Registered operations

```sh
npm run cli -- call analytics.get
printf '{"key":"inputs/workspace/file.png"}' | npm run cli -- call assets.delete --input -
npm run cli -- call keys.list
npm run cli -- call policies.create --input /absolute/private/profile.json
npm run cli -- call connections.put --input /absolute/private/connection.json
npm run cli -- call ledger.export --input /absolute/private/page.json
```

`call` accepts only IDs in the shared fixed allowlist. It cannot select arbitrary methods, origins, URLs or headers. Use `--input -` to read JSON from stdin. The SDK forwards every operation to the native handler, so key scopes, regional policies, membership and installation-operator boundaries remain unchanged. Paid `media.generate` and `comparisons.create` operations also require `--idempotency-key`.

API key creation responses contain the secret once. Save that output privately in your secret manager and never publish the complete response. JSON ledger export is available through the SDK/CLI operation; the HTTP endpoint also supports CSV. The browser-session APIs and workspace management remain available through the HTTP service. CLI browser login selects its authorized workspace through OAuth consent.
