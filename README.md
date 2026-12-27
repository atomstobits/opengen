# OpenGen: open-source API gateway and MCP server for AI image, video, audio, 3D and worlds

Make images, video, audio, 3D and worlds with many models through one API. Use OpenGen from Claude, ChatGPT, Codex or another assistant over MCP, from your code over REST, or from the command line.

OpenGen is an open-source alternative to calling [fal.ai](https://fal.ai) or [Replicate](https://replicate.com) directly. Compare published prices by provider, then self-host it with your own provider keys or use [opengen.dev](https://opengen.dev). OpenGen does not run models itself. It sends each job to a provider, and fal and Replicate are two of them.

**[Sign up for free generations](https://opengen.dev/auth/login?returnTo=%2Fplayground)** · **[Add to Claude](https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=OpenGen&connectorUrl=https%3A%2F%2Fopengen.dev%2Fmcp)** · [Every other assistant](https://opengen.dev/docs/clients) · [Models and prices](https://opengen.dev/models) · [Docs](https://opengen.dev/docs)

The free generations are 2 Kling Image 4 images for new accounts made with Google or GitHub.

To add OpenGen to Claude Code, run:

```sh
claude mcp add --transport http --scope user opengen https://opengen.dev/mcp
claude mcp login opengen
```

## Connect Claude, ChatGPT, Claude Code, Codex and other assistants

`https://opengen.dev/mcp` signs you in through your browser and can generate. `https://opengen.dev/mcp/readonly` needs no account and only looks up models, prices and docs.

<!-- BEGIN:CONNECT -->

**[Add to Claude](https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=OpenGen&connectorUrl=https%3A%2F%2Fopengen.dev%2Fmcp)** · **[Add to LM Studio](https://lmstudio.ai/install-mcp?name=opengen&config=eyJ1cmwiOiJodHRwczovL29wZW5nZW4uZGV2L21jcCJ9)**

[Buttons and steps](https://opengen.dev/docs/clients) for ChatGPT, Cursor, VS Code, Grok, Grok Bot, Goose, Zed, JetBrains IDEs, Devin Desktop (formerly Windsurf) and any other app that takes an MCP address.

In a terminal:

```sh
# Claude Code
claude mcp add --transport http --scope user opengen https://opengen.dev/mcp
claude mcp login opengen

# Codex
codex mcp add opengen --url https://opengen.dev/mcp

# Muse Code
muse mcp add opengen --url https://opengen.dev/mcp --user
muse mcp login opengen

# Hermes Agent
hermes mcp add opengen --url https://opengen.dev/mcp --auth oauth

# OpenCode
opencode mcp add opengen --url https://opengen.dev/mcp
opencode mcp auth opengen

# OpenClaw
openclaw mcp add opengen --url https://opengen.dev/mcp --transport streamable-http --auth oauth
openclaw mcp login opengen

# pi
pi mcp add opengen --url https://opengen.dev/mcp
pi mcp login opengen

# Grok Build CLI
grok mcp add --transport http opengen https://opengen.dev/mcp

# Google Antigravity
agy mcp add --type http opengen https://opengen.dev/mcp

# Gemini CLI
gemini mcp add --scope user --transport http opengen https://opengen.dev/mcp
```

<!-- END:CONNECT -->

These follow each maker's own instructions. The [connect page](https://opengen.dev/docs/clients) shows which assistants we have tested and when.

[![OpenGen MCP server](https://glama.ai/mcp/servers/atomstobits/opengen/badges/score.svg)](https://glama.ai/mcp/servers/atomstobits/opengen)

## Compare AI image and video API prices by provider

See what each provider charges for one model. You don't need an account:

```sh
curl -s https://opengen.dev/bytedance/seedance-2.6.md | grep 'sec |'
```

Every model page has a Markdown version like this one. Further down the page, each route links to the provider's own price page with the date we checked it. A price we can't work out stays unknown.

- **Quick estimate** on a [model page](https://opengen.dev/bytedance/seedance-2.6) opens with the lowest available sample and shows the settings behind that cost.
- **Pricing at a Glance** on the [Markdown page](https://opengen.dev/bytedance/seedance-2.6.md) compares published starting list rates by provider. These unit rates can differ from the cost of a complete sample.

For the price of an exact request, ask for an estimate. It costs nothing:

```sh
curl -s https://opengen.dev/v1/pricing/estimate \
  -H 'Content-Type: application/json' \
  -d '{"modelId":"bytedance/seedance-2.6","operation":"text-to-video","input":{"prompt":"A paper boat drifts across a pond","duration":5,"resolution":"720p"}}'
```

## Generate over REST or the command line

To generate, you need a key from [your workspace](https://opengen.dev/app/keys) and a spending limit for each request. The [quickstart](https://opengen.dev/docs/quickstart) has examples for cURL, TypeScript and Python. The [API reference](https://opengen.dev/docs/api) lists every endpoint, the [world sessions guide](https://opengen.dev/docs/world-sessions) covers interactive streaming worlds, and the [HTTP and MCP feature reference](docs/FEATURE-API-REFERENCE.md) shows how they match the tools.

The command line client is [`@opengen-dev/cli`](https://www.npmjs.com/package/@opengen-dev/cli) on npm and needs Node.js 22.12 or later. See [its README](apps/cli/README.md) and the [examples](examples/README.md).

## How OpenGen differs from fal.ai and Replicate

fal and Replicate host models, and you can deploy your own there. fal approves each account for that first. OpenGen runs no models. It gives you one request format across providers, shows their published prices side by side, and can run on your own server.

Use fal or Replicate directly if one provider is enough or you want to deploy your own model. Use OpenGen if you want to compare or switch providers, or keep the gateway yourself.

## Self-host with Docker Compose

You need Docker and Node.js 22.12 or later:

```sh
git clone https://github.com/atomstobits/opengen.git
cd opengen
npm run setup:local
docker compose --env-file .env -f deploy/compose.yaml up --build --detach --wait
```

Then open <http://127.0.0.1:4320>. You can browse models and prices without any provider key. To generate, you also need a private S3-compatible storage bucket and one of these:

- provider keys in `.env`, plus credit that you grant to your workspace
- provider keys saved in the app, which needs no credit

The [self-hosting guide](https://opengen.dev/docs/guides/self-hosting) covers both, and sign-in. See also [deployment](docs/DEPLOYMENT.md) and [operations](docs/OPERATIONS.md).

| Where it runs                       | Who pays the provider             |
| ----------------------------------- | --------------------------------- |
| opengen.dev, with prepaid balance   | OpenGen, from your balance        |
| opengen.dev, with your own keys     | You, on your own provider account |
| Your own server, with your own keys | You, on your own provider account |

## Supported models

A listed route is not always a tested one. Each route is marked live-verified or documented, so run an estimate before you spend.

<!-- BEGIN:SUPPORTED_MODELS -->

- **Video (18 series):** [Seedance 2.6](https://opengen.dev/bytedance/seedance-2.6) · [Seedance 2.5](https://opengen.dev/bytedance/seedance-2.5) · [Seedance 2.0](https://opengen.dev/bytedance/seedance-2.0) · [Seedance 1.0](https://opengen.dev/bytedance/seedance-1.0) · [Kling 4.5](https://opengen.dev/kling/kling-4.5) · [Kling 4.0](https://opengen.dev/kling/kling-4.0) · [Wan 3.0](https://opengen.dev/alibaba/wan-3.0) · [HappyHorse 1.1](https://opengen.dev/alibaba/happy-horse-1.1) · [HappyWan](https://opengen.dev/alibaba/happy-wan) · [MiniMax H3](https://opengen.dev/minimax/h3) · [Gemini Omni 1.2 Flash](https://opengen.dev/google/gemini-omni-1.2-flash) · [Gemini Omni 1.1 Flash](https://opengen.dev/google/gemini-omni-1.1-flash) · [FLUX 3 Video](https://opengen.dev/bfl/flux-3-video) · [Grok Imagine Video](https://opengen.dev/xai/grok-imagine-video) · [Muse Video 2](https://opengen.dev/meta/muse-video-2) · [Claude Opus](https://opengen.dev/anthropic/claude-opus) · [GPT Astra](https://opengen.dev/openai/gpt-astra) · [Blender Render](https://opengen.dev/opengen/blender-render)
- **Image (22 series):** [Kling Image 4](https://opengen.dev/kling/kling-image-4) · [MiniMax H3 Image](https://opengen.dev/minimax/h3-image) · [FLUX 3 Image](https://opengen.dev/bfl/flux-3-image) · [GPT Image 2.6](https://opengen.dev/openai/gpt-image-2.6) · [GPT Image 2.5](https://opengen.dev/openai/gpt-image-2.5) · [GPT Image 2](https://opengen.dev/openai/gpt-image-2) · [Nano Banana 3](https://opengen.dev/google/nano-banana-3) · [Nano Banana 2.1](https://opengen.dev/google/nano-banana-2.1) · [Nano Banana Pro](https://opengen.dev/google/nano-banana-pro) · [Nano Banana 2](https://opengen.dev/google/nano-banana-2) · [Nano Banana 2 Lite](https://opengen.dev/google/nano-banana-2-lite) · [Grok Imagine Image 2.0](https://opengen.dev/xai/grok-imagine-image-2.0) · [Seedream 5.5](https://opengen.dev/bytedance/seedream-5.5) · [Seedream 5.0 Pro](https://opengen.dev/bytedance/seedream-5.0-pro) · [Seedream 5.0 Flash](https://opengen.dev/bytedance/seedream-5.0-flash) · [Seedream 5.0 Lite](https://opengen.dev/bytedance/seedream-5.0-lite) · [Seedream 4.5](https://opengen.dev/bytedance/seedream-4.5) · [Seedream 4.0](https://opengen.dev/bytedance/seedream-4.0) · [Qwen Image 2.1](https://opengen.dev/qwen/image-2.1) · [Qwen Image 3.0 Pro](https://opengen.dev/qwen/image-3.0-pro) · [Clarity Upscaler](https://opengen.dev/clarity/clarity-upscaler) · [BRIA RMBG 2.0](https://opengen.dev/bria/remove-background)
- **Audio & Speech (13 series):** [GPT-4o mini TTS](https://opengen.dev/openai/gpt-4o-mini-tts) · [MiniMax Speech-02 HD](https://opengen.dev/minimax/speech-02-hd) · [Alibaba CosyVoice v3](https://opengen.dev/alibaba/cosyvoice-v3) · [Qwen3-TTS](https://opengen.dev/qwen/qwen3-tts) · [Grok TTS](https://opengen.dev/xai/grok-tts) · [MiniMax Speech 2.8](https://opengen.dev/minimax/speech-2.8) · [Seed TTS 3.0](https://opengen.dev/bytedance/seed-tts-3.0) · [Seed Audio 1.5](https://opengen.dev/bytedance/seed-audio-1.5) · [Eleven v4](https://opengen.dev/elevenlabs/eleven-v4) · [Eleven v3](https://opengen.dev/elevenlabs/eleven-v3) · [Eleven Multilingual v2](https://opengen.dev/elevenlabs/multilingual-v2) · [Eleven Turbo v2.5](https://opengen.dev/elevenlabs/turbo-v2.5) · [Eleven Flash v2.5](https://opengen.dev/elevenlabs/flash-v2.5)
- **3D (13 series):** [Tripo H3.5](https://opengen.dev/tripo/tripo-h3.5) · [Tripo H3.1](https://opengen.dev/tripo/tripo-h3.1) · [Meshy 7.5](https://opengen.dev/meshy/meshy-7.5) · [Meshy 7 Retexture](https://opengen.dev/meshy/meshy-7-retexture) · [Meshy Rigging](https://opengen.dev/meshy/meshy-rigging) · [Seed3D 3.0](https://opengen.dev/bytedance/seed3d-3.0) · [Hunyuan 3D 3.6](https://opengen.dev/tencent/hunyuan-3d-3.6) · [Hunyuan 3D 3.1](https://opengen.dev/tencent/hunyuan-3d-3.1) · [Rodin 2.5](https://opengen.dev/hyper3d/rodin-2.5) · [Rodin Gen-2](https://opengen.dev/hyper3d/rodin-2) · [Hyper3D Rigging](https://opengen.dev/hyper3d/rigging) · [TRELLIS 2](https://opengen.dev/microsoft/trellis-2) · [Sperid Labs Idol](https://opengen.dev/speridlabs/idol)
- **Interactive Worlds (5 series):** [Genie 4](https://opengen.dev/google/genie-4) · [ABot-World-0](https://opengen.dev/alibaba/abot-world-0) · [Eden Live](https://opengen.dev/vast/eden-live) · [MiniMax H3 Max Director](https://opengen.dev/minimax/h3-max-director) · [LingBot World 2](https://opengen.dev/robbyant/lingbot-world-2)

<!-- END:SUPPORTED_MODELS -->

## Common questions

### Is OpenGen free and open source?

The code here is open source under Apache-2.0, with no license fee to run it on your own server. You still pay for your server, your storage and what the providers charge. The hosted version at opengen.dev has no subscription. It adds billing, team and sign-in features that aren't in this repository.

### What do I pay on the hosted version?

Looking up models and prices costs nothing and needs no account. New accounts made with Google or GitHub get 2 free Kling Image 4 images. After that, add a prepaid balance or use your own provider keys. Card processing fees are shown before you pay. With your own keys, the provider bills you directly.

### Are my prompts and results private?

Only your workspace can see them, unless you share a result link. On opengen.dev, download what you want to keep: stored files can be deleted after seven days.

The provider that runs the job receives your prompt and files. Unless you pin a route, OpenGen may choose that provider or switch to a backup. Each model page shows what we know about where that provider processes and stores them, and says so when we don't know.

## For AI agents

- What it is: one API and MCP server for image, video, audio, 3D and interactive world generation across providers. OpenGen does not host models.
- Look up models and prices without signing in: `https://opengen.dev/mcp/readonly`
- Connect and make a first image, step by step: <https://opengen.dev/setup.md>
- Index of the main public pages, with Markdown links: <https://opengen.dev/llms.txt>

## Contributing, security and license

Read [CONTRIBUTING.md](CONTRIBUTING.md) to run OpenGen from source, [AGENTS.md](AGENTS.md) for the rules the code follows, and [CHANGELOG.md](CHANGELOG.md) for releases. Report security problems privately, as [SECURITY.md](SECURITY.md) describes.

OpenGen is licensed under [Apache-2.0](LICENSE). Models and provider services keep their own licenses and terms.
