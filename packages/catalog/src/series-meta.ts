import type { ModelProvider, ModelSeries } from '@media-router/contracts';

/** Code to video is not offered yet. This file loads no other code, so it reads the switch itself. */
const showsCodeVideo = process.env.NEXT_PUBLIC_OPENGEN_UNRELEASED === '1';

export const modelProviders: ModelProvider[] = [
  {
    id: 'bytedance',
    name: 'ByteDance',
    website: 'https://www.bytedance.com/',
    description:
      'The original provider of the Seedance video, Seedream image, Seed3D 3D, and Seed TTS speech model series.',
  },
  {
    id: 'kling',
    name: 'Kling AI',
    website: 'https://kling.ai/',
    description: 'Video generation and editing models from Kling AI.',
  },
  {
    id: 'alibaba',
    name: 'Alibaba',
    website: 'https://www.alibabacloud.com/',
    description:
      'Wan, HappyWan and HappyHorse video models, ABot-World interactive world models, CosyVoice speech models, and the Qwen image and speech model brand, with separately documented regional offerings.',
  },
  {
    id: 'minimax',
    name: 'MiniMax',
    website: 'https://www.minimax.io/',
    description:
      'The original provider of H3 video/image, H3 Max Director interactive world, and Speech text-to-speech models. Its H3 series also includes separately attributed derivatives from other teams.',
  },
  {
    id: 'google',
    name: 'Google',
    website: 'https://ai.google.dev/',
    description:
      'Gemini Omni video, Nano Banana image, and DeepMind Genie interactive world models.',
  },
  {
    id: 'xai',
    name: 'xAI',
    website: 'https://x.ai/',
    description: 'Grok Imagine image/video and Grok TTS speech model series.',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    website: 'https://openai.com/',
    description: 'GPT Image generation/editing and GPT-4o mini TTS speech model series.',
  },
  {
    id: 'qwen',
    name: 'Qwen',
    website: 'https://qwen.ai/',
    parentProviderId: 'alibaba',
    parentCompanyId: 'alibaba',
    description:
      'Alibaba’s Qwen model brand, including published image and speech checkpoints and distinct hosted offerings.',
  },
  {
    id: 'bfl',
    name: 'Black Forest Labs',
    website: 'https://bfl.ai/',
    description:
      'The original provider of the FLUX 3 image, Klein open-weights and video model series.',
  },
  {
    id: 'clarity',
    name: 'Clarity AI',
    website: 'https://github.com/philz1337x/clarity-upscaler',
    description: 'Open-weights Clarity Upscaler image enhancement release.',
  },
  {
    id: 'bria',
    name: 'BRIA AI',
    website: 'https://bria.ai/',
    description: 'Licensed-dataset visual editing models including RMBG 2.0 background removal.',
  },
  {
    id: 'elevenlabs',
    name: 'ElevenLabs',
    website: 'https://elevenlabs.io/',
    description:
      'Expressive multilingual text-to-speech synthesis models served directly via ElevenLabs API and through documented partner APIs.',
  },
  {
    id: 'meta',
    name: 'Meta',
    website: 'https://dev.meta.ai/',
    description:
      'Muse Video generative media models served directly via Meta Model API and documented partner APIs.',
  },
  {
    id: 'tripo',
    name: 'Tripo',
    website: 'https://www.tripo3d.ai/',
    description: 'High-detail 3D mesh generation models from Tripo (VAST) across partner APIs.',
  },
  {
    id: 'meshy',
    name: 'Meshy',
    website: 'https://www.meshy.ai/',
    description:
      'Production 3D mesh generation, retexturing, and character rigging models from Meshy.',
  },
  {
    id: 'tencent',
    name: 'Tencent',
    website: 'https://3d.hunyuan.tencent.com/',
    description: 'Hunyuan 3D text-to-3D and multi-view image-to-3D generation model series.',
  },
  {
    id: 'hyper3d',
    name: 'Hyper3D',
    website: 'https://hyper3d.ai/',
    description: 'Rodin 3D mesh generation and multi-species rigging models from Hyper3D (Deemos).',
  },
  {
    id: 'microsoft',
    name: 'Microsoft',
    website: 'https://github.com/microsoft/TRELLIS.2',
    description: 'Open-weights MIT-licensed TRELLIS 2 image-to-3D and retexturing models.',
  },
  {
    id: 'speridlabs',
    name: 'Sperid Labs',
    website: 'https://fal.ai/models/speridlabs/idol',
    description: 'Idol Gaussian-splat and game-ready 3D asset generation models from Sperid Labs.',
  },
  {
    id: 'vast',
    name: 'VAST',
    website: 'https://huggingface.co/VAST-AI/EdenLive',
    description: 'Real-time interactive Eden Live playable world models from VAST.',
  },
  {
    id: 'robbyant',
    name: 'Robbyant',
    website: 'https://github.com/robbyant/lingbot-world-v2',
    description:
      'LingBot World interactive world simulator series (non-commercial research license on v2).',
  },
];

if (showsCodeVideo)
  modelProviders.push(
    {
      id: 'anthropic',
      name: 'Anthropic',
      website: 'https://www.anthropic.com/',
      description: 'Claude models that write Blender scenes for code to video.',
    },
    {
      id: 'opengen',
      name: 'OpenGen',
      website: 'https://opengen.dev/',
      description: 'Rendering of Blender scripts on GPUs, billed by the second.',
    },
  );

/** @deprecated Use modelProviders. */
export const companies = modelProviders;

const rawModelSeries: Array<Omit<ModelSeries, 'companyId'>> = [
  {
    id: 'bytedance/seedance-2.6',
    providerId: 'bytedance',
    name: 'Seedance 2.6',
    description:
      'ByteDance’s flagship Seedance 2.6 video generation, editing, and extension model (720p, 1080p, and native 4K up to 30 seconds with synchronized stereo audio and up to 50 multimodal references) across official BytePlus ModelArk Singapore, Pika, Runway, and fal.',
    modelIds: ['bytedance/seedance-2.6'],
  },
  {
    id: 'bytedance/seedance-2.5',
    providerId: 'bytedance',
    name: 'Seedance 2.5',
    description:
      'ByteDance’s Seedance 2.5 (480p–1080p with draft mode and up to 50 multimodal references) and lower-cost 480p–720p Seedance 2.5 Flash 4–30s native-audio video generation, editing, and extension variants across BytePlus, Runway, Replicate, fal, Pika, and Atlas Cloud.',
    modelIds: ['bytedance/seedance-2.5', 'bytedance/seedance-2.5-flash'],
  },
  {
    id: 'bytedance/seedance-2.0',
    providerId: 'bytedance',
    name: 'Seedance 2.0',
    description:
      'ByteDance’s Seedance 2.0 Standard (480p–4K) plus 480p–720p Fast and Mini 4–15s video generation and multimodal reference-to-video variants across video-token-billed (BytePlus, fal, Pika, Atlas Cloud) and per-second (Replicate, Runway) routes.',
    modelIds: [
      'bytedance/seedance-2.0',
      'bytedance/seedance-2.0-fast',
      'bytedance/seedance-2.0-mini',
    ],
  },
  {
    id: 'bytedance/seedance-1.0',
    providerId: 'bytedance',
    name: 'Seedance 1.0',
    description:
      'ByteDance’s Seedance 1.0 Pro and Pro Fast silent 480p–1080p 2–12s text-to-video and first/last-frame image-to-video variants across video-token-billed (BytePlus, fal) and per-second (Atlas Cloud) routes.',
    modelIds: ['bytedance/seedance-1.0-pro', 'bytedance/seedance-1.0-pro-fast'],
  },
  {
    id: 'kling/kling-4.5',
    providerId: 'kling',
    name: 'Kling 4.5',
    description:
      'Kling AI’s Kling 4.5 Preview 3–45s native-audio video release across official Kling AI Singapore, fal, Pika, Runway, and Replicate, with 480p Draft Mode and 1080p draft-to-video finalization on Kling AI Singapore, fal, Pika, and Runway.',
    modelIds: ['kling/kling-4.5-preview'],
  },
  {
    id: 'kling/kling-4.0',
    providerId: 'kling',
    name: 'Kling 4.0',
    description:
      'Kling 4.0 and Kling 4.0 Flash video generation and editing variants across documented serving routes.',
    modelIds: ['kling/kling-4.0', 'kling/kling-4.0-flash'],
  },
  {
    id: 'kling/kling-image-4',
    providerId: 'kling',
    name: 'Kling Image 4',
    description:
      'Kling AI’s Kling Image 4.0 2K–8K image generation and multi-reference editing release across official Kling AI Singapore and fal.',
    modelIds: ['kling/kling-image-4.0'],
  },
  {
    id: 'alibaba/wan-3.0',
    providerId: 'alibaba',
    name: 'Wan 3.0',
    description:
      'Alibaba’s Wan 3.0 Standard and accelerated Prime 2–30s 480p–1080p video generation and multimodal reference variants (image, video, audio, and document inputs) across six Alibaba Cloud regional deployments and documented third-party routes.',
    modelIds: ['alibaba/wan-3.0', 'alibaba/wan-3.0-prime'],
  },
  {
    id: 'alibaba/happy-horse-1.1',
    providerId: 'alibaba',
    name: 'HappyHorse 1.1',
    description:
      'Alibaba’s HappyHorse 1.1 3–15s 480p–1080p synchronized audio-video generation and multi-image reference-to-video model (up to 9 image references) across Alibaba Cloud, fal, and Atlas Cloud.',
    modelIds: ['alibaba/happy-horse-1.1'],
  },
  {
    id: 'alibaba/happy-wan',
    providerId: 'alibaba',
    name: 'HappyWan',
    description:
      'Alibaba’s HappyWan and HappyWan Prime all-in-one video generation, editing, and extension series across Singapore and Virginia Model Studio deployments and documented third-party routes.',
    modelIds: ['alibaba/happy-wan', 'alibaba/happy-wan-prime'],
  },
  {
    id: 'minimax/h3',
    providerId: 'minimax',
    name: 'MiniMax H3',
    description:
      'MiniMax’s H3 series, with H3 Max served by MiniMax and fal, plus separately attributed Turbo and Pika Flex variants.',
    modelIds: [
      'minimax/h3',
      'minimax/h3-highspeed',
      'minimax/h3-lite',
      'minimax/h3-max',
      'fal/h3-max-turbo',
      'pika/h3-flex',
    ],
  },
  {
    id: 'minimax/h3-image',
    providerId: 'minimax',
    name: 'MiniMax H3 Image',
    description:
      'MiniMax’s H3 Image and H3 Image Highspeed generation and multi-reference editing variants across MiniMax and fal.',
    modelIds: ['minimax/h3-image', 'minimax/h3-image-highspeed'],
  },
  {
    id: 'google/gemini-omni-1.2-flash',
    providerId: 'google',
    name: 'Gemini Omni 1.2 Flash',
    description:
      'Google’s flagship 15-second conversational video generation and editing release across Google AI Studio, fal and Runway.',
    modelIds: ['google/gemini-omni-1.2-flash'],
  },
  {
    id: 'google/gemini-omni-1.1-flash',
    providerId: 'google',
    name: 'Gemini Omni 1.1 Flash',
    description:
      'Previous Gemini Omni Flash release; Google auto-routes 1.1 requests to 1.2 effective December 3, 2026.',
    modelIds: ['google/gemini-omni-1.1-flash'],
  },
  {
    id: 'bfl/flux-3-video',
    providerId: 'bfl',
    name: 'FLUX 3 Video',
    description:
      'Black Forest Labs’ FLUX 3 Video (5–20s 720p–4K generation, editing, and extension with switchable audio) alongside fal Research’s post-trained FLUX 3 Max Video derivative with reasoning complexity controls.',
    modelIds: ['bfl/flux-3-video', 'fal/flux-3-max-video'],
  },
  {
    id: 'bfl/flux-3-image',
    providerId: 'bfl',
    name: 'FLUX 3 Image',
    description:
      'Black Forest Labs’ flagship FLUX 3 Image and distinct 5.6B open-weights FLUX 3 Klein 768sq–4K image generation and up to 10-reference editing variants across Black Forest Labs, fal, and Atlas Cloud.',
    modelIds: ['bfl/flux-3-image', 'bfl/flux-3-klein'],
  },
  {
    id: 'xai/grok-imagine-video',
    providerId: 'xai',
    name: 'Grok Imagine Video',
    description:
      'xAI’s Grok Imagine Video 1.5 (1–15s 480p–1080p text, image, and reference video with generated audio), lower-cost 1.5 Lite, and the distinct editing and extension model across xAI, fal, Pika, Replicate, Runway, and Atlas Cloud.',
    modelIds: [
      'xai/grok-imagine-video-1.5',
      'xai/grok-imagine-video-1.5-lite',
      'xai/grok-imagine-video',
    ],
  },
  {
    id: 'openai/gpt-image-2.6',
    providerId: 'openai',
    name: 'GPT Image 2.6',
    description:
      'OpenAI’s GPT Image 2.6 Sunburst (highest-detail flagship) and lower-latency Flare 1K–4K image generation and editing variants with explicit reasoning complexity controls, background options, and up to 16 reference images across OpenAI, fal, and Atlas Cloud.',
    modelIds: ['openai/gpt-image-2.6-sunburst', 'openai/gpt-image-2.6-flare'],
  },
  {
    id: 'openai/gpt-image-2.5',
    providerId: 'openai',
    name: 'GPT Image 2.5',
    description:
      'OpenAI’s GPT Image 2.5 Sunburst and Flare 1K–4K image generation and multi-reference editing variants (low through max quality tiers, background controls, up to 16 references) across token-metered (OpenAI, fal, Pika, Atlas Cloud) and per-image (Replicate, Runway, Atlas Cloud Developer) routes.',
    modelIds: ['openai/gpt-image-2.5-sunburst', 'openai/gpt-image-2.5-flare'],
  },
  {
    id: 'openai/gpt-image-2',
    providerId: 'openai',
    name: 'GPT Image 2',
    description:
      'OpenAI’s GPT Image 2 (also discoverable as GPT Image 2.0) 1K–4K image generation and editing model with low–high quality tiers, background controls, and up to 16 reference images across OpenAI, fal, Pika, Replicate, Runway, and Atlas Cloud.',
    modelIds: ['openai/gpt-image-2'],
  },
  {
    id: 'google/nano-banana-3',
    providerId: 'google',
    name: 'Nano Banana 3',
    description:
      'Google’s Gemini Nano Banana 3 1K–8K image generation, masked editing, native alpha transparency, and 2K–8K direct upsampling release across Google AI Studio, fal, Pika, and Replicate.',
    modelIds: ['google/nano-banana-3'],
  },
  {
    id: 'google/nano-banana-2.1',
    providerId: 'google',
    name: 'Nano Banana 2.1',
    description:
      'Google’s Nano Banana 2.1 native Gemini 1K–4K image generation and up to 14-reference editing release with configurable thinking level and grounding across Google AI Studio, fal, Pika, Replicate, Runway, and Atlas Cloud.',
    modelIds: ['google/nano-banana-2.1'],
  },
  {
    id: 'google/nano-banana-pro',
    providerId: 'google',
    name: 'Nano Banana Pro',
    description:
      'Google’s Gemini 3 Pro Image high-reasoning 1K–4K image generation and up to 14-reference editing tier with configurable thinking level and grounding across Google AI Studio, fal, and Atlas Cloud.',
    modelIds: ['google/nano-banana-pro'],
  },
  {
    id: 'google/nano-banana-2',
    providerId: 'google',
    name: 'Nano Banana 2',
    description:
      'Google’s Gemini 3.1 Flash Image 0.5K–4K generation and editing release across Google AI Studio and fal.',
    modelIds: ['google/nano-banana-2'],
  },
  {
    id: 'google/nano-banana-2-lite',
    providerId: 'google',
    name: 'Nano Banana 2 Lite',
    description:
      'Google’s ultra-low-latency Gemini 3.1 Flash Lite Image 1K specialist across Google AI Studio and fal.',
    modelIds: ['google/nano-banana-2-lite'],
  },
  {
    id: 'xai/grok-imagine-image-2.0',
    providerId: 'xai',
    name: 'Grok Imagine Image 2.0',
    description:
      'xAI’s Grok Imagine Image 2.0 1K–2K text-to-image and multi-reference image editing model (up to 5 image references, per-image billing) across xAI, fal, Pika, Replicate, Runway, and Atlas Cloud.',
    modelIds: ['xai/grok-imagine-image-2.0'],
  },
  {
    id: 'bytedance/seedream-5.5',
    providerId: 'bytedance',
    name: 'Seedream 5.5',
    description:
      'ByteDance’s Seedream 5.5 1K–2K image generation and multi-reference editing release (up to 10 image references, up to 6 outputs per request, background controls) across BytePlus, fal, and Atlas Cloud.',
    modelIds: ['bytedance/seedream-5.5'],
  },
  {
    id: 'bytedance/seedream-5.0-pro',
    providerId: 'bytedance',
    name: 'Seedream 5.0 Pro',
    description:
      'ByteDance’s Seedream 5.0 Pro 1K–2K image generation, multi-reference editing (up to 10 references), interactive edits, and layer decomposition release across BytePlus, Replicate, fal, Pika, Runway, and Atlas Cloud.',
    modelIds: ['bytedance/seedream-5.0-pro'],
  },
  {
    id: 'bytedance/seedream-5.0-flash',
    providerId: 'bytedance',
    name: 'Seedream 5.0 Flash',
    description:
      'ByteDance’s fast Seedream 5.0 Flash 1K–2K image generation and multi-reference editing model (up to 10 image references, up to 6 outputs per request, background controls) across BytePlus, fal, and Atlas Cloud.',
    modelIds: ['bytedance/seedream-5.0-flash'],
  },
  {
    id: 'bytedance/seedream-5.0-lite',
    providerId: 'bytedance',
    name: 'Seedream 5.0 Lite',
    description:
      'ByteDance’s high-resolution 2K–4K Seedream 5.0 Lite image generation and multi-reference editing model (up to 14 image references, per-image billing) across BytePlus, fal, and Atlas Cloud.',
    modelIds: ['bytedance/seedream-5.0-lite'],
  },
  {
    id: 'bytedance/seedream-4.5',
    providerId: 'bytedance',
    name: 'Seedream 4.5',
    description:
      'ByteDance’s Seedream 4.5 native 2K and 4K image generation and multi-reference editing model (up to 14 image references, per-image billing) across BytePlus, fal, and Atlas Cloud.',
    modelIds: ['bytedance/seedream-4.5'],
  },
  {
    id: 'bytedance/seedream-4.0',
    providerId: 'bytedance',
    name: 'Seedream 4.0',
    description:
      'ByteDance’s Seedream 4.0 1K–4K image generation and multi-reference editing model (up to 14 image references, per-image billing) across BytePlus, fal, and Atlas Cloud.',
    modelIds: ['bytedance/seedream-4.0'],
  },
  {
    id: 'qwen/image-2.1',
    providerId: 'qwen',
    name: 'Qwen Image 2.1',
    description:
      'Base and Turbo checkpoints alongside the distinct hosted Pro offering; licenses remain variant-specific.',
    modelIds: ['qwen/image-2.1', 'qwen/image-2.1-turbo', 'alibaba/qwen-image-2.1-pro'],
  },
  {
    id: 'qwen/image-3.0-pro',
    providerId: 'qwen',
    name: 'Qwen Image 3.0 Pro',
    description:
      'Hosted Qwen Image 3.0 Pro across Alibaba Model Studio regions, plus the separately attributed fal Qwen Image 3 offering.',
    modelIds: ['alibaba/qwen-image-3.0-pro', 'fal/qwen-image-3'],
  },
  {
    id: 'clarity/clarity-upscaler',
    providerId: 'clarity',
    name: 'Clarity Upscaler',
    description:
      'Clarity AI’s AGPL-3.0 open-weights detail-preserving image upscaler with configurable scale factor and strength, documented on fal with per-megapixel list pricing.',
    modelIds: ['clarity/clarity-upscaler'],
  },
  {
    id: 'bria/remove-background',
    providerId: 'bria',
    name: 'BRIA RMBG 2.0',
    description:
      'BRIA AI’s RMBG 2.0 licensed-dataset foreground segmentation and transparent background removal model (per-image billing) across fal, Replicate, and Atlas Cloud.',
    modelIds: ['bria/remove-background'],
  },
  {
    id: 'openai/gpt-4o-mini-tts',
    providerId: 'openai',
    name: 'GPT-4o mini TTS',
    description:
      'OpenAI’s steerable GPT-4o mini TTS speech synthesis model with prompt-guided delivery instructions, voice and speed controls, and token-based audio billing on OpenAI.',
    modelIds: ['openai/gpt-4o-mini-tts'],
  },
  {
    id: 'minimax/speech-02-hd',
    providerId: 'minimax',
    name: 'MiniMax Speech-02 HD',
    description:
      'MiniMax’s Speech-02 HD high-definition multilingual text-to-speech synthesis model with voice and speed controls and per-1,000-character billing across MiniMax and fal.',
    modelIds: ['minimax/speech-02-hd'],
  },
  {
    id: 'alibaba/cosyvoice-v3',
    providerId: 'alibaba',
    name: 'Alibaba CosyVoice v3',
    description:
      'Alibaba Tongyi Lab’s CosyVoice v3 Flash and Plus speech synthesis variants across Singapore International and China (Beijing) Model Studio deployments.',
    modelIds: ['alibaba/cosyvoice-v3-flash', 'alibaba/cosyvoice-v3-plus'],
  },
  {
    id: 'qwen/qwen3-tts',
    providerId: 'qwen',
    name: 'Qwen3-TTS',
    description:
      'Alibaba Model Studio hosted Qwen3-TTS Flash across Singapore and Beijing alongside the distinct Apache-2.0 open-weights Qwen3-TTS deployment on Replicate.',
    modelIds: ['qwen/qwen3-tts-flash', 'qwen/qwen3-tts'],
  },
  {
    id: 'xai/grok-tts',
    providerId: 'xai',
    name: 'Grok TTS',
    description:
      'xAI’s expressive multilingual Grok TTS text-to-speech model with inline speech tags, voice and speed controls, and per-1,000-character billing across xAI, fal, and Atlas Cloud.',
    modelIds: ['xai/grok-tts'],
  },
  {
    id: 'minimax/speech-2.8',
    providerId: 'minimax',
    name: 'MiniMax Speech 2.8',
    description:
      'MiniMax’s Speech 2.8 HD and Turbo multilingual text-to-speech variants with native interjection tags across MiniMax, fal, Pika, Replicate and Atlas Cloud.',
    modelIds: ['minimax/speech-2.8-hd', 'minimax/speech-2.8-turbo'],
  },
  {
    id: 'bytedance/seed-tts-3.0',
    providerId: 'bytedance',
    name: 'Seed TTS 3.0',
    description:
      'ByteDance’s expressive Seed TTS 3.0 model with 80+ inline audio tags across BytePlus Voice (Singapore and Europe) and fal.',
    modelIds: ['bytedance/seed-tts-3.0'],
  },
  {
    id: 'bytedance/seed-audio-1.5',
    providerId: 'bytedance',
    name: 'Seed Audio 1.5',
    description:
      'Generate dialogue, music, ambience and sound effects with ByteDance’s Seed Audio 1.5. Supports reference vocal synthesis (up to 6 reference clips or 1 image) up to 6 minutes across BytePlus ModelArk Singapore, fal and Atlas Cloud. Additional tools on fal support dubbing, translation and stem separation.',
    modelIds: ['bytedance/seed-audio-1.5'],
  },
  {
    id: 'elevenlabs/eleven-v4',
    providerId: 'elevenlabs',
    name: 'Eleven v4',
    description:
      'ElevenLabs’ Eleven v4 and Eleven v4 Turbo expressive speech synthesis variants across official ElevenLabs API, Runway, fal, Pika and Atlas Cloud.',
    modelIds: ['elevenlabs/eleven-v4', 'elevenlabs/eleven-v4-turbo'],
  },
  {
    id: 'elevenlabs/eleven-v3',
    providerId: 'elevenlabs',
    name: 'Eleven v3',
    description:
      'ElevenLabs’ Eleven v3 expressive speech synthesis model with inline audio tags across official ElevenLabs API, fal, Runway and Atlas Cloud.',
    modelIds: ['elevenlabs/eleven-v3'],
  },
  {
    id: 'elevenlabs/multilingual-v2',
    providerId: 'elevenlabs',
    name: 'Eleven Multilingual v2',
    description:
      'ElevenLabs’ Eleven Multilingual v2 lifelike multilingual text-to-speech model across official ElevenLabs API, fal, Pika, and Runway.',
    modelIds: ['elevenlabs/multilingual-v2'],
  },
  {
    id: 'elevenlabs/turbo-v2.5',
    providerId: 'elevenlabs',
    name: 'Eleven Turbo v2.5',
    description:
      'ElevenLabs’ Turbo v2.5 low-latency multilingual text-to-speech model across official ElevenLabs API, fal, and Pika.',
    modelIds: ['elevenlabs/turbo-v2.5'],
  },
  {
    id: 'elevenlabs/flash-v2.5',
    providerId: 'elevenlabs',
    name: 'Eleven Flash v2.5',
    description:
      'ElevenLabs’ Flash v2.5 ultra-low-latency (~75–100ms) multilingual text-to-speech model on official ElevenLabs API.',
    modelIds: ['elevenlabs/flash-v2.5'],
  },
  {
    id: 'meta/muse-video-2',
    providerId: 'meta',
    name: 'Muse Video 2',
    description:
      'Meta’s 720p 4–30s native-audio video generation, multimodal referencing, editing, and continuation model across official Meta Model API and fal.',
    modelIds: ['meta/muse-video-2'],
  },
  // === 3D Generation & Post-Processing Series ===
  {
    id: 'tripo/tripo-h3.5',
    providerId: 'tripo',
    name: 'Tripo H3.5',
    description:
      'Tripo H3.5 flagship 3D mesh generator (text-to-3d and 1–4 view image-to-3d, up to 5M faces and 8K textures) on fal.',
    modelIds: ['tripo/tripo-h3.5'],
  },
  {
    id: 'tripo/tripo-h3.1',
    providerId: 'tripo',
    name: 'Tripo H3.1',
    description:
      'Tripo H3.1 text-to-3D and multi-view image-to-3D mesh generator across fal and Runway.',
    modelIds: ['tripo/tripo-h3.1'],
  },
  {
    id: 'meshy/meshy-7.5',
    providerId: 'meshy',
    name: 'Meshy 7.5',
    description:
      'Meshy 7.5 flagship text-to-3D and multi-view image-to-3D mesh generator with 2K–8K PBR textures on fal.',
    modelIds: ['meshy/meshy-7.5'],
  },
  {
    id: 'meshy/meshy-7-retexture',
    providerId: 'meshy',
    name: 'Meshy 7 Retexture',
    description:
      'Meshy 7 dedicated 3D-to-3D mesh retexturing via text style prompt or reference image on fal.',
    modelIds: ['meshy/meshy-7-retexture'],
  },
  {
    id: 'meshy/meshy-rigging',
    providerId: 'meshy',
    name: 'Meshy Rigging',
    description: 'Meshy dedicated automated humanoid 3D mesh rigging producing rigged .glb on fal.',
    modelIds: ['meshy/meshy-rigging'],
  },
  {
    id: 'bytedance/seed3d-3.0',
    providerId: 'bytedance',
    name: 'Seed3D 3.0',
    description:
      'ByteDance’s Seed3D 3.0 multi-view image-to-3D (1–6 views) and 3D retexturing release on fal.',
    modelIds: ['bytedance/seed3d-3.0'],
  },
  {
    id: 'tencent/hunyuan-3d-3.6',
    providerId: 'tencent',
    name: 'Hunyuan 3D 3.6',
    description:
      'Tencent’s Hunyuan 3D 3.6 text-to-3D and image-to-3D generator across fal (up to 8 views / 2M faces) and Replicate.',
    modelIds: ['tencent/hunyuan-3d-3.6'],
  },
  {
    id: 'tencent/hunyuan-3d-3.1',
    providerId: 'tencent',
    name: 'Hunyuan 3D 3.1',
    description:
      'Tencent’s Hunyuan 3D 3.1 Pro (fal, Runway, Replicate) and Rapid (fal) variants retain separate execution identities.',
    modelIds: ['tencent/hunyuan-3d-3.1-pro', 'tencent/hunyuan-3d-3.1-rapid'],
  },
  {
    id: 'hyper3d/rodin-2.5',
    providerId: 'hyper3d',
    name: 'Rodin 2.5',
    description:
      'Hyper3D’s Rodin V2.5 and V2.5 Fast text-to-3D and multi-view image-to-3D generation variants on fal.',
    modelIds: ['hyper3d/rodin-2.5', 'hyper3d/rodin-2.5-fast'],
  },
  {
    id: 'hyper3d/rodin-2',
    providerId: 'hyper3d',
    name: 'Rodin Gen-2',
    description:
      'Hyper3D’s Rodin Gen-2 text-to-3D and multi-view image-to-3D across fal, Replicate, and BytePlus ModelArk Singapore.',
    modelIds: ['hyper3d/rodin-2'],
  },
  {
    id: 'hyper3d/rigging',
    providerId: 'hyper3d',
    name: 'Hyper3D Rigging',
    description:
      'Hyper3D multi-species automated 3D mesh rigging (humanoid, quadruped, bird, dragon, kaiju) on fal.',
    modelIds: ['hyper3d/rigging'],
  },
  {
    id: 'microsoft/trellis-2',
    providerId: 'microsoft',
    name: 'TRELLIS 2',
    description:
      'Microsoft’s MIT-licensed open-weights TRELLIS 2 image-to-3D and retexturing release across fal and Runway.',
    modelIds: ['microsoft/trellis-2'],
  },
  {
    id: 'speridlabs/idol',
    providerId: 'speridlabs',
    name: 'Sperid Labs Idol',
    description:
      'Sperid Labs’ Apache-2.0 Idol Gaussian-splat .glb and Idol Max game-ready 3D asset variants on fal.',
    modelIds: ['speridlabs/idol', 'speridlabs/idol-max'],
  },
  // === Real-Time Interactive World Series ===
  {
    id: 'google/genie-4',
    providerId: 'google',
    name: 'Genie 4',
    description:
      'Google DeepMind’s Genie 4 real-time interactive 720p@24fps world simulator with native 48 kHz stereo audio via Gemini Interactions API.',
    modelIds: ['google/genie-4'],
  },
  {
    id: 'alibaba/abot-world-0',
    providerId: 'alibaba',
    name: 'ABot-World-0',
    description:
      'Alibaba AMAP CV Lab’s Apache-2.0 open-weights walkable interactive world simulator served via fal Worlds WMA.',
    modelIds: ['alibaba/abot-world-0'],
  },
  {
    id: 'vast/eden-live',
    providerId: 'vast',
    name: 'Eden Live',
    description:
      'VAST’s Eden Live 14B and 5B real-time playable game world simulators served via fal Worlds WMA.',
    modelIds: ['vast/eden-live-14b-game', 'vast/eden-live-5b-game'],
  },
  {
    id: 'minimax/h3-max-director',
    providerId: 'minimax',
    name: 'MiniMax H3 Max Director',
    description:
      'MiniMax H3 Max Director and Reference Director real-time continuous interactive video+audio world sessions served via fal Worlds WMA.',
    modelIds: ['minimax/h3-max-director', 'minimax/h3-max-reference-director'],
  },
  {
    id: 'robbyant/lingbot-world-2',
    providerId: 'robbyant',
    name: 'LingBot World 2',
    description:
      'Robbyant’s 48fps interactive world simulator served via fal Worlds WMA under a CC BY-NC-SA 4.0 non-commercial research license.',
    modelIds: ['robbyant/lingbot-world-2'],
  },
];

if (showsCodeVideo)
  rawModelSeries.push(
    {
      id: 'anthropic/claude-opus',
      providerId: 'anthropic',
      name: 'Claude Opus',
      description:
        'Describe a 3D scene or a chart. Claude writes it in Blender and OpenGen renders the video on a GPU.',
      modelIds: ['anthropic/claude-opus-5.6'],
    },
    {
      id: 'openai/gpt-astra',
      providerId: 'openai',
      name: 'GPT Astra',
      description:
        'Describe a 3D scene or a chart. GPT Astra writes it in Blender and OpenGen renders the video on a GPU.',
      modelIds: ['openai/gpt-6.3-astra', 'openai/gpt-6.2-astra'],
    },
    {
      id: 'opengen/blender-render',
      providerId: 'opengen',
      name: 'Blender Render',
      description:
        'Send a Blender Python script that you or your assistant wrote and get the video. You pay for GPU time only.',
      modelIds: ['opengen/blender-render'],
    },
  );

export const modelSeries: ModelSeries[] = rawModelSeries.map((series) => ({
  id: series.id,
  providerId: series.providerId,
  companyId: series.providerId,
  name: series.name,
  description: series.description,
  modelIds: series.modelIds,
}));
