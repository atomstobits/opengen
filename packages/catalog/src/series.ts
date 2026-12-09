import {
  canonicalModelId,
  type Model,
  type ModelProvider,
  type ModelSeries,
} from '@media-router/contracts';
import { catalog } from './data';
import { selectModelRoutes } from './route-order';

export const modelProviders: ModelProvider[] = [
  {
    id: 'bytedance',
    name: 'ByteDance',
    website: 'https://www.bytedance.com/',
    description: 'The original provider of the Seedance video and Seedream image model series.',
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
      'Wan, HappyWan and HappyHorse video models and the Qwen image model brand, with separately documented regional offerings.',
  },
  {
    id: 'minimax',
    name: 'MiniMax',
    website: 'https://www.minimax.io/',
    description:
      'The original provider of H3. Its model series also includes separately attributed derivatives from other teams.',
  },
  {
    id: 'google',
    name: 'Google',
    website: 'https://ai.google.dev/',
    description: 'Gemini Omni video and Nano Banana image models.',
  },
  {
    id: 'xai',
    name: 'xAI',
    website: 'https://x.ai/',
    description: 'Grok Imagine image and video model series.',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    website: 'https://openai.com/',
    description: 'GPT Image generation and editing model series.',
  },
  {
    id: 'qwen',
    name: 'Qwen',
    website: 'https://qwen.ai/',
    parentProviderId: 'alibaba',
    parentCompanyId: 'alibaba',
    description:
      'Alibaba’s Qwen model brand, including published image checkpoints and distinct hosted offerings.',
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
];

/** @deprecated Use modelProviders. */
export const companies = modelProviders;

const rawModelSeries: Array<Omit<ModelSeries, 'companyId'>> = [
  {
    id: 'bytedance/seedance-2.5',
    providerId: 'bytedance',
    name: 'Seedance 2.5',
    description:
      'Seedance 2.5 and Seedance 2.5 Flash are separate variants in ByteDance’s Seedance 2.5 series.',
    modelIds: ['bytedance/seedance-2.5', 'bytedance/seedance-2.5-flash'],
  },
  {
    id: 'bytedance/seedance-2.0',
    providerId: 'bytedance',
    name: 'Seedance 2.0',
    description: 'Standard, Fast and Mini are separate variants in the Seedance 2.0 series.',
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
      'Seedance 1.0 Pro and Pro Fast silent video generation variants across BytePlus and fal.',
    modelIds: ['bytedance/seedance-1.0-pro', 'bytedance/seedance-1.0-pro-fast'],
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
    id: 'alibaba/wan-3.0',
    providerId: 'alibaba',
    name: 'Wan 3.0',
    description:
      'Standard and Prime variants, each with independently listed regional provider routes.',
    modelIds: ['alibaba/wan-3.0', 'alibaba/wan-3.0-prime'],
  },
  {
    id: 'alibaba/happy-horse-1.1',
    providerId: 'alibaba',
    name: 'HappyHorse 1.1',
    description:
      'Alibaba’s HappyHorse 1.1 synchronized audio-video generation and multi-image reference series.',
    modelIds: ['alibaba/happy-horse-1.1'],
  },
  {
    id: 'alibaba/happy-wan',
    providerId: 'alibaba',
    name: 'HappyWan',
    description:
      'Alibaba’s HappyWan and HappyWan Prime all-in-one video generation, editing, and extension series across Singapore, Tokyo, and Virginia Model Studio deployments and documented third-party routes.',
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
      'Black Forest Labs’ FLUX 3 Video alongside fal Research’s post-trained FLUX 3 Max Video derivative.',
    modelIds: ['bfl/flux-3-video', 'fal/flux-3-max-video'],
  },
  {
    id: 'bfl/flux-3-image',
    providerId: 'bfl',
    name: 'FLUX 3 Image',
    description:
      'Black Forest Labs’ flagship FLUX 3 Image and distinct 5.6B open-weights FLUX 3 Klein variants.',
    modelIds: ['bfl/flux-3-image', 'bfl/flux-3-klein'],
  },
  {
    id: 'xai/grok-imagine-video',
    providerId: 'xai',
    name: 'Grok Imagine Video',
    description:
      'Video 1.5, Lite and the distinct editing/extension model retain their own execution identities.',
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
      'OpenAI’s latest GPT Image 2.6 Sunburst and Flare variants with explicit reasoning complexity controls.',
    modelIds: ['openai/gpt-image-2.6-sunburst', 'openai/gpt-image-2.6-flare'],
  },
  {
    id: 'openai/gpt-image-2.5',
    providerId: 'openai',
    name: 'GPT Image 2.5',
    description: 'Sunburst and Flare are separate image generation and editing variants.',
    modelIds: ['openai/gpt-image-2.5-sunburst', 'openai/gpt-image-2.5-flare'],
  },
  {
    id: 'openai/gpt-image-2',
    providerId: 'openai',
    name: 'GPT Image 2',
    description: 'GPT Image 2, also discoverable as GPT Image 2.0, with its serving providers.',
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
    description: 'Google’s Nano Banana 2.1 image generation and editing release.',
    modelIds: ['google/nano-banana-2.1'],
  },
  {
    id: 'google/nano-banana-pro',
    providerId: 'google',
    name: 'Nano Banana Pro',
    description: 'Google’s Gemini 3 Pro Image reasoning tier across Google AI Studio and fal.',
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
    description: 'Grok Imagine Image 2.0 generation and editing routes.',
    modelIds: ['xai/grok-imagine-image-2.0'],
  },
  {
    id: 'bytedance/seedream-5.5',
    providerId: 'bytedance',
    name: 'Seedream 5.5',
    description:
      'ByteDance’s Seedream 5.5 image generation and editing release across BytePlus and fal.',
    modelIds: ['bytedance/seedream-5.5'],
  },
  {
    id: 'bytedance/seedream-5.0-pro',
    providerId: 'bytedance',
    name: 'Seedream 5.0 Pro',
    description:
      'ByteDance’s Pro image generation and editing release, with separate serving-provider routes.',
    modelIds: ['bytedance/seedream-5.0-pro'],
  },
  {
    id: 'bytedance/seedream-5.0-flash',
    providerId: 'bytedance',
    name: 'Seedream 5.0 Flash',
    description:
      'Fast Seedream 5.0 image generation and multi-reference editing across BytePlus and fal.',
    modelIds: ['bytedance/seedream-5.0-flash'],
  },
  {
    id: 'bytedance/seedream-5.0-lite',
    providerId: 'bytedance',
    name: 'Seedream 5.0 Lite',
    description:
      'High-resolution 2K–4K Seedream 5.0 Lite image generation and editing across BytePlus and fal.',
    modelIds: ['bytedance/seedream-5.0-lite'],
  },
  {
    id: 'bytedance/seedream-4.5',
    providerId: 'bytedance',
    name: 'Seedream 4.5',
    description: 'Seedream 4.5 2K and 4K image generation and editing across BytePlus and fal.',
    modelIds: ['bytedance/seedream-4.5'],
  },
  {
    id: 'bytedance/seedream-4.0',
    providerId: 'bytedance',
    name: 'Seedream 4.0',
    description: 'Seedream 4.0 1K–4K image generation and editing across BytePlus and fal.',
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
      'Open-weights detail-preserving image upscaler documented on fal with megapixel-based list pricing.',
    modelIds: ['clarity/clarity-upscaler'],
  },
  {
    id: 'bria/remove-background',
    providerId: 'bria',
    name: 'BRIA RMBG 2.0',
    description:
      'Foreground segmentation and transparent background removal documented across fal and Replicate.',
    modelIds: ['bria/remove-background'],
  },
  {
    id: 'openai/gpt-4o-mini-tts',
    providerId: 'openai',
    name: 'GPT-4o mini TTS',
    description:
      'OpenAI’s steerable text-to-speech synthesis model with token-based audio billing.',
    modelIds: ['openai/gpt-4o-mini-tts'],
  },
  {
    id: 'minimax/speech-02-hd',
    providerId: 'minimax',
    name: 'MiniMax Speech-02 HD',
    description:
      'MiniMax’s high-definition multilingual text-to-speech synthesis model across MiniMax and fal.',
    modelIds: ['minimax/speech-02-hd'],
  },
];

export const modelSeries: ModelSeries[] = rawModelSeries.map((series) => ({
  id: series.id,
  providerId: series.providerId,
  companyId: series.providerId,
  name: series.name,
  description: series.description,
  modelIds: series.modelIds,
}));

export function getModelProvider(id: string): ModelProvider | undefined {
  return modelProviders.find((provider) => provider.id === id);
}
/** @deprecated Use getModelProvider. */
export const getCompany = getModelProvider;

export function getSeries(id: string): ModelSeries | undefined {
  return modelSeries.find((series) => series.id === id);
}

export function getSeriesForModel(modelId: string): ModelSeries | undefined {
  modelId = canonicalModelId(modelId);
  return modelSeries.find((series) => series.modelIds.includes(modelId));
}

/** Parent provider pages include their explicitly registered creator brands. */
export function getModelProviderSeries(providerId: string): ModelSeries[] {
  if (!getModelProvider(providerId)) return [];
  return modelSeries.filter((series) => {
    let provider = getModelProvider(series.providerId);
    const visited = new Set<string>();
    while (provider && !visited.has(provider.id)) {
      if (provider.id === providerId) return true;
      visited.add(provider.id);
      provider = provider.parentProviderId
        ? getModelProvider(provider.parentProviderId)
        : undefined;
    }
    return false;
  });
}
/** @deprecated Use getModelProviderSeries. */
export const getCompanySeries = getModelProviderSeries;

export function getModelProviderModels(providerId: string): Model[] {
  const ids = new Set(getModelProviderSeries(providerId).flatMap((series) => series.modelIds));
  return catalog.models.filter((model) => ids.has(model.id));
}
/** @deprecated Use getModelProviderModels. */
export const getCompanyModels = getModelProviderModels;

/** One public series projection, shared by REST and MCP discovery. */
export function getSeriesDetail(id: string) {
  const series = getSeries(id);
  if (!series) return undefined;
  const modelIds = new Set(series.modelIds);
  const models = catalog.models.filter((model) => modelIds.has(model.id));
  const routes = models.flatMap((model) => selectModelRoutes(model.id, catalog));
  const deploymentIds = [...new Set(routes.map((route) => route.deploymentId))];
  const deployments = deploymentIds.flatMap((deploymentId) => {
    const deployment = catalog.deployments.find((item) => item.id === deploymentId);
    return deployment ? [deployment] : [];
  });
  const providerIds = [...new Set(deployments.map((deployment) => deployment.providerId))];
  const modelProvider = getModelProvider(series.providerId)!;
  return {
    series,
    modelProvider,
    /** @deprecated Use modelProvider. */
    company: modelProvider,
    models,
    routes,
    deployments,
    providers: providerIds.flatMap((providerId) => {
      const provider = catalog.providers.find((item) => item.id === providerId);
      return provider ? [provider] : [];
    }),
  };
}

export function getModelProviderDetail(id: string) {
  const provider = getModelProvider(id);
  return provider
    ? {
        provider,
        /** @deprecated Use provider. */
        company: provider,
        series: getModelProviderSeries(id),
        models: getModelProviderModels(id),
      }
    : undefined;
}
/** @deprecated Use getModelProviderDetail. */
export const getCompanyDetail = getModelProviderDetail;

export function seriesHref(modelId: string): string | undefined {
  modelId = canonicalModelId(modelId);
  const series = getSeriesForModel(modelId);
  if (!series) return undefined;
  return `/${series.id}${series.modelIds[0] === modelId ? '' : `?variant=${encodeURIComponent(modelId)}`}`;
}

export function validateSeriesCatalog(): string[] {
  const errors: string[] = [];
  const providerIds = new Set<string>();
  for (const provider of modelProviders) {
    if (providerIds.has(provider.id)) errors.push(`Duplicate provider ID ${provider.id}`);
    providerIds.add(provider.id);
    if (!/^[a-z0-9-]+$/.test(provider.id)) errors.push(`Invalid provider slug ${provider.id}`);
    if (!provider.website.startsWith('https://'))
      errors.push(`Missing provider website for ${provider.id}`);
    if (provider.parentCompanyId !== provider.parentProviderId)
      errors.push(`Mismatched deprecated parentCompanyId for ${provider.id}`);
  }
  for (const provider of modelProviders) {
    let current: ModelProvider | undefined = provider;
    const visited = new Set<string>();
    while (current) {
      if (visited.has(current.id)) {
        errors.push(`Provider parent cycle at ${provider.id}`);
        break;
      }
      visited.add(current.id);
      if (!current.parentProviderId) break;
      const parent = getModelProvider(current.parentProviderId);
      if (!parent) {
        errors.push(`Unknown parent provider for ${current.id}`);
        break;
      }
      current = parent;
    }
  }
  const seriesIds = new Set<string>();
  const membership = new Map<string, string>();
  for (const series of modelSeries) {
    if (seriesIds.has(series.id)) errors.push(`Duplicate series ID ${series.id}`);
    seriesIds.add(series.id);
    if (!getModelProvider(series.providerId)) errors.push(`Unknown provider for ${series.id}`);
    if (series.companyId !== series.providerId)
      errors.push(`Mismatched deprecated companyId for ${series.id}`);
    if (!series.id.startsWith(`${series.providerId}/`) || series.id.split('/').length !== 2)
      errors.push(`Series slug does not match its provider: ${series.id}`);
    if (!series.modelIds.length) errors.push(`Empty series ${series.id}`);
    for (const modelId of series.modelIds) {
      if (!catalog.models.some((model) => model.id === modelId))
        errors.push(`Unknown model ${modelId} in ${series.id}`);
      if (membership.has(modelId)) errors.push(`Model ${modelId} belongs to multiple series`);
      membership.set(modelId, series.id);
    }
  }
  for (const model of catalog.models) {
    if (!membership.has(model.id)) errors.push(`Model ${model.id} has no public series`);
  }
  return errors;
}
