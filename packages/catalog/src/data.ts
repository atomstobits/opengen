import { audioModelInfo, modelLifecycle, routeRetirements } from '@media-router/contracts';
import { addAudioOperations } from './audio-routes';
import { codeVideoCatalog } from './code-video';
import type {
  Catalog,
  Deployment,
  Model,
  Operation,
  Provider,
  Rate,
  Route,
  Source,
} from '@media-router/contracts';
import { applyScheduledPrices, publishedPricingFor } from './published-pricing';
import { atlasCloudDeployments, atlasCloudRoutes } from './atlascloud-routes';
import { groupRoutesByProvider } from './route-order';
import { unifyRoutes } from './unify-routes';

const checkedAt = '2026-11-02';
const recheckedAt = '2026-11-14';
const officialCheckedAt = '2026-11-26';
const flashCheckedAt = '2026-11-27';
const phase4CheckedAt = '2026-12-01';
const happyWanCheckedAt = '2026-12-07';
const nanoBanana3CheckedAt = '2026-12-09';
const ttsCatalogCheckedAt = '2026-12-09';
const klingImage4VerifiedAt = '2026-12-10';
const seedAudioCheckedAt = '2026-12-11';
const elevenLabsCheckedAt = '2026-12-14';
const pricingAuditDate = '2026-12-22';
const kling45CheckedAt = '2026-12-15';
const kling45VerifiedAt = '2026-12-16';
const museVideoCheckedAt = '2026-12-16';
const threeDWorldCheckedAt = '2026-12-16';
const falHunyuan3dCheckedAt = '2026-12-27';
const threeDWorldVerifiedAt = '2026-12-25';
const source = (url: string, note?: string, checkedOn = checkedAt): Source => ({
  url,
  checkedAt: checkedOn,
  ...(note ? { note } : {}),
});
const unknownPrice = (url: string, checkedOn = checkedAt) =>
  source(
    url,
    'No request-price formula has been qualified for this route. A catalog listing is not a live verification.',
    checkedOn,
  );

const providers: Provider[] = [
  { id: 'alibaba', name: 'Alibaba Cloud', website: 'https://www.alibabacloud.com/' },
  { id: 'byteplus', name: 'BytePlus', website: 'https://www.byteplus.com/' },
  { id: 'kling', name: 'Kling AI', website: 'https://kling.ai/dev' },
  { id: 'minimax', name: 'MiniMax', website: 'https://platform.minimax.io/' },
  { id: 'fal', name: 'fal', website: 'https://fal.ai/' },
  { id: 'pika', name: 'Pika', website: 'https://dev.pika.art/' },
  { id: 'runway', name: 'Runway', website: 'https://dev.runwayml.com/' },
  { id: 'replicate', name: 'Replicate', website: 'https://replicate.com/' },
  { id: 'google', name: 'Google', website: 'https://ai.google.dev/' },
  { id: 'openai', name: 'OpenAI', website: 'https://developers.openai.com/' },
  { id: 'xai', name: 'xAI', website: 'https://docs.x.ai/' },
  { id: 'bfl', name: 'Black Forest Labs', website: 'https://docs.bfl.ai/' },
  { id: 'elevenlabs', name: 'ElevenLabs', website: 'https://elevenlabs.io/' },
  { id: 'atlascloud', name: 'Atlas Cloud', website: 'https://www.atlascloud.ai/' },
  { id: 'meta', name: 'Meta', website: 'https://dev.meta.ai/' },
];

// Explicit author/service relationships, including BytePlus and the Qwen parent brand.
const modelAuthors = {
  ByteDance: ['byteplus'],
  'Kling AI': ['kling'],
  Alibaba: ['alibaba'],
  Qwen: ['alibaba'],
  MiniMax: ['minimax'],
  fal: ['fal'],
  Pika: ['pika'],
  Google: ['google'],
  xAI: ['xai'],
  OpenAI: ['openai'],
  'Black Forest Labs': ['bfl'],
  'Clarity AI': [],
  'BRIA AI': [],
  ElevenLabs: ['elevenlabs'],
  Meta: ['meta'],
  Tripo: [],
  Meshy: [],
  Tencent: [],
  Hyper3D: [],
  Microsoft: [],
  'Sperid Labs': [],
  VAST: [],
  Robbyant: [],
} as const;

const wanGuide = 'https://help.aliyun.com/en/model-studio/wan3-video-generation-api-reference';
const wanStandard = 'https://www.alibabacloud.com/help/en/model-studio/wan3-0-video';
const wanPrime = 'https://www.alibabacloud.com/help/en/model-studio/wan3-0-video-prime';
const happyWanGuide =
  'https://www.alibabacloud.com/help/en/model-studio/happywan-video-generation-api-reference';
const happyWanStandard = 'https://www.alibabacloud.com/help/en/model-studio/happywan';
const happyWanPrime = 'https://www.alibabacloud.com/help/en/model-studio/happywan-prime';
const regionalDefinitions: Array<{ code: string; name: string; scope: Deployment['scope'] }> = [
  { code: 'cn-beijing', name: 'Beijing', scope: 'mainland-china' },
  { code: 'ap-southeast-1', name: 'Singapore', scope: 'international' },
  { code: 'ap-northeast-1', name: 'Tokyo', scope: 'global' },
  { code: 'eu-central-1', name: 'Frankfurt', scope: 'global' },
  { code: 'us-east-1', name: 'Virginia', scope: 'global' },
  { code: 'cn-hongkong', name: 'Hong Kong', scope: 'global' },
];

const deployments: Deployment[] = regionalDefinitions.map(({ code, name, scope }) => ({
  id: `alibaba-model-studio-${code}`,
  providerId: 'alibaba',
  name: `Model Studio · ${name}`,
  endpointRegion: code,
  scope,
  processingRegions: null,
  storageRegions: null,
  endpointTemplate: null,
  credentialEnv: `ALIBABA_${code.toUpperCase().replaceAll('-', '_')}_API_KEY`,
  endpointEnv: `ALIBABA_${code.toUpperCase().replaceAll('-', '_')}_ENDPOINT`,
  source: source(
    wanGuide,
    'Endpoint region and deployment scope are documented. Neither establishes a per-request inference location. API key, workspace endpoint and model access must match this region.',
  ),
}));

deployments.push({
  id: 'byteplus-modelark-ap-southeast-1',
  providerId: 'byteplus',
  name: 'ModelArk · Singapore',
  endpointRegion: 'ap-southeast-1',
  scope: 'undisclosed',
  processingRegions: null,
  storageRegions: null,
  endpointTemplate: 'https://ark.ap-southeast.bytepluses.com/api/v3',
  credentialEnv: 'BYTEPLUS_API_KEY',
  source: source(
    'https://console.byteplus.com/ark/region%3Aap-southeast-1/docs/model-pricing',
    'Singapore API offering. Processing and storage commitments have not been qualified; the API region is not a residency assertion.',
  ),
});
deployments.push(
  {
    id: 'byteplus-voice-ap-southeast-1',
    providerId: 'byteplus',
    name: 'Voice · Singapore',
    endpointRegion: 'ap-southeast-1',
    scope: 'undisclosed',
    processingRegions: null,
    storageRegions: null,
    endpointTemplate: 'https://voice.ap-southeast-1.bytepluses.com',
    credentialEnv: 'BYTEPLUS_VOICE_AP_SOUTHEAST_1_API_KEY',
    source: source(
      'https://docs.byteplus.com/en/docs/byteplusvoice/seed-tts-3-0-http-streaming',
      'Official Asia Pacific BytePlus Voice API endpoint (voice.ap-southeast-1.bytepluses.com) for Seed TTS 3.0. API key and service activation must match this region. Processing and storage commitments have not been qualified; the API region is not a residency assertion.',
      ttsCatalogCheckedAt,
    ),
  },
  {
    id: 'byteplus-voice-eu-west',
    providerId: 'byteplus',
    name: 'Voice · Europe',
    endpointRegion: 'eu-west',
    scope: 'undisclosed',
    processingRegions: null,
    storageRegions: null,
    endpointTemplate: 'https://voice.eu-west.bytepluses.com',
    credentialEnv: 'BYTEPLUS_VOICE_EU_WEST_API_KEY',
    source: source(
      'https://docs.byteplus.com/en/docs/byteplusvoice/seed-tts-3-0-http-streaming',
      'Official Europe (EU) BytePlus Voice API endpoint (voice.eu-west.bytepluses.com) for Seed TTS 3.0; subtitle timestamps are unsupported in EU. API key and service activation must match this region. Processing and storage commitments have not been qualified; the API region is not a residency assertion.',
      ttsCatalogCheckedAt,
    ),
  },
);
deployments.push({
  id: 'kling-ap-southeast-1',
  providerId: 'kling',
  name: 'Kling AI · Singapore',
  endpointRegion: 'ap-southeast-1',
  scope: 'undisclosed',
  processingRegions: null,
  storageRegions: null,
  endpointTemplate: 'https://api-singapore.klingai.com',
  credentialEnv: 'KLING_API_KEY',
  source: source(
    'https://kling.ai/document-api/api/get-started/authentication',
    'Official Singapore API endpoint (api-singapore.klingai.com) documented for callers outside China. Processing and storage commitments have not been qualified; the API region is not a residency assertion.',
    officialCheckedAt,
  ),
});

const providerEndpoints: Record<string, { endpoint: string; credential: string }> = {
  fal: { endpoint: 'https://queue.fal.run', credential: 'FAL_KEY' },
  runway: { endpoint: 'https://api.dev.runwayml.com/v1', credential: 'RUNWAYML_API_SECRET' },
  pika: { endpoint: 'https://api.dev.pika.art/v1/media', credential: 'PIKA_API_KEY' },
  replicate: { endpoint: 'https://api.replicate.com/v1', credential: 'REPLICATE_API_TOKEN' },
  minimax: { endpoint: 'https://api.minimax.io/v2', credential: 'MINIMAX_API_KEY' },
  openai: { endpoint: 'https://api.openai.com/v1', credential: 'OPENAI_API_KEY' },
  xai: { endpoint: 'https://api.x.ai/v1', credential: 'XAI_API_KEY' },
  bfl: { endpoint: 'https://api.bfl.ai/v1', credential: 'BFL_API_KEY' },
  elevenlabs: { endpoint: 'https://api.elevenlabs.io/v1', credential: 'ELEVENLABS_API_KEY' },
  atlascloud: { endpoint: 'https://api.atlascloud.ai/api/v1', credential: 'ATLASCLOUD_API_KEY' },
  meta: { endpoint: 'https://api.meta.ai/v1', credential: 'META_API_KEY' },
  google: {
    endpoint: 'https://generativelanguage.googleapis.com/v1beta',
    credential: 'GEMINI_API_KEY',
  },
};

// A fixed API host does not establish inference or storage residency.
for (const provider of providers.filter((item) => item.id !== 'alibaba')) {
  deployments.push({
    id: `${provider.id}-undisclosed`,
    providerId: provider.id,
    name: `${provider.name} · Region undisclosed`,
    endpointRegion: 'undisclosed',
    scope: 'undisclosed',
    processingRegions: null,
    storageRegions: null,
    endpointTemplate: providerEndpoints[provider.id]?.endpoint ?? null,
    credentialEnv: providerEndpoints[provider.id]?.credential ?? null,
    source: source(
      provider.website,
      'Regional coverage has not yet been qualified for this integration. This row must not be interpreted as a residency commitment.',
    ),
  });
}
deployments.push(...atlasCloudDeployments);

function model(
  id: string,
  name: string,
  creator: keyof typeof modelAuthors,
  familyId: string,
  modality: Model['modality'],
  url: string,
  description: string,
  extra: Partial<Pick<Model, 'aliases' | 'openness' | 'license' | 'source'>> = {},
): Model {
  return {
    id,
    name,
    creator,
    authorProviderIds: [...modelAuthors[creator]],
    ...audioModelInfo(id),
    ...modelLifecycle(id),
    familyId,
    modality,
    aliases: [],
    openness: 'closed',
    license: 'Provider service terms; no open-weight grant established',
    source: source(url),
    description,
    ...extra,
  };
}

const models: Model[] = [
  model(
    'bytedance/seedance-2.6',
    'Seedance 2.6',
    'ByteDance',
    'seedance',
    'video',
    'https://docs.byteplus.com/en/docs/ModelArk/seedance-2-6',
    'Flagship 4–30s native-audio video generation, editing, and extension at 720p, 1080p, and 4K with up to 50 multimodal references.',
    {
      aliases: [
        'Seedance 2.6',
        'Dreamina Seedance 2.6',
        'dreamina-seedance-2-6-261215',
        'bytedance/dreamina-seedance-2.6',
        'seedance2_6',
      ],
      source: source(
        'https://docs.byteplus.com/en/docs/ModelArk/seedance-2-6',
        undefined,
        '2026-12-18',
      ),
    },
  ),
  model(
    'bytedance/seedance-2.5',
    'Seedance 2.5',
    'ByteDance',
    'seedance',
    'video',
    'https://docs.byteplus.com/en/docs/ModelArk/seedance-2-5',
    'Native long-form video generation with multimodal references.',
  ),
  model(
    'bytedance/seedance-2.5-flash',
    'Seedance 2.5 Flash',
    'ByteDance',
    'seedance',
    'video',
    'https://docs.byteplus.com/en/docs/ModelArk/seedance-2-5',
    'Faster, lower-cost 480p–720p Seedance 2.5 sibling with native audio and up to 20 multimodal references.',
    {
      aliases: ['Dreamina Seedance 2.5 Flash', 'dreamina-seedance-2-5-flash-261115'],
      source: source(
        'https://docs.byteplus.com/en/docs/ModelArk/seedance-2-5',
        undefined,
        flashCheckedAt,
      ),
    },
  ),
  model(
    'bytedance/seedance-2.0',
    'Seedance 2.0',
    'ByteDance',
    'seedance',
    'video',
    'https://docs.byteplus.com/en/docs/ModelArk/seedance-2-0',
    'Standard release in the complete Seedance 2.0 family.',
  ),
  model(
    'bytedance/seedance-2.0-fast',
    'Seedance 2.0 Fast',
    'ByteDance',
    'seedance',
    'video',
    'https://docs.byteplus.com/en/docs/ModelArk/seedance-2-0',
    'Fast variant; its identity is preserved across provider routes.',
  ),
  model(
    'bytedance/seedance-2.0-mini',
    'Seedance 2.0 Mini',
    'ByteDance',
    'seedance',
    'video',
    'https://docs.byteplus.com/en/docs/ModelArk/seedance-2-0',
    'Mini variant; not an alias of the standard or Fast release.',
  ),
  model(
    'bytedance/seedance-1.0-pro',
    'Seedance 1.0 Pro',
    'ByteDance',
    'seedance',
    'video',
    'https://docs.byteplus.com/en/docs/modelark/seedance-1-0-pro',
    'Silent 480p–1080p video generation with text-to-video and first/last-frame conditioning.',
  ),
  model(
    'bytedance/seedance-1.0-pro-fast',
    'Seedance 1.0 Pro Fast',
    'ByteDance',
    'seedance',
    'video',
    'https://docs.byteplus.com/en/docs/modelark/seedance-1-0-pro-fast',
    'Lower-cost fast sibling in the Seedance 1.0 silent video series.',
  ),
  model(
    'kling/kling-4.5-preview',
    'Kling 4.5 Preview',
    'Kling AI',
    'kling',
    'video',
    'https://kling.ai/document-api/api/video/4-5-preview/text-to-video',
    '3–45s native-audio video generation with 480p Draft Mode and 1080p draft-to-video finalization.',
    {
      aliases: [
        'kling/kling-v4.5-preview',
        'kling/v4.5-preview',
        'kling-4.5-preview',
        'kwaivgi/kling-v4.5-preview',
      ],
      source: source(
        'https://kling.ai/document-api/api/video/4-5-preview/text-to-video',
        'Official Kling 4.5 Preview API (3–45s, 480p Draft Mode and 1080p final cut, always-on native audio, text-to-video, image-to-video, and 14-day draft-to-video conversion).',
        kling45CheckedAt,
      ),
    },
  ),
  model(
    'kling/kling-4.0',
    'Kling 4.0',
    'Kling AI',
    'kling',
    'video',
    'https://kling.ai/dev/model-release/kling-4',
    'Video generation and editing with separately qualified serving routes.',
  ),
  model(
    'kling/kling-4.0-flash',
    'Kling 4.0 Flash',
    'Kling AI',
    'kling',
    'video',
    'https://kling.ai/document-api/api/video/4-0-flash/text-to-video',
    '720p fast sibling in the Kling 4.0 family with native synchronized audio.',
    {
      source: source(
        'https://kling.ai/document-api/api/video/4-0-flash/text-to-video',
        undefined,
        officialCheckedAt,
      ),
    },
  ),
  model(
    'alibaba/happy-horse-1.1',
    'HappyHorse 1.1',
    'Alibaba',
    'happy-horse',
    'video',
    'https://www.alibabacloud.com/help/en/model-studio/happyhorse-1-1-t2v',
    '480p–1080p video generation with native synchronized audio and multi-image references.',
    {
      source: source(
        'https://www.alibabacloud.com/help/en/model-studio/happyhorse-1-1-t2v',
        undefined,
        officialCheckedAt,
      ),
    },
  ),
  model(
    'meta/muse-video-2',
    'Muse Video 2',
    'Meta',
    'muse-video',
    'video',
    'https://dev.meta.ai/docs/muse-video',
    '720p 4–30s native-audio video generation, multimodal image/video/audio referencing, video editing, and shot continuation.',
    {
      aliases: ['muse-video-2', 'muse-video-2.0', 'meta/muse-video-2.0'],
      source: source(
        'https://dev.meta.ai/docs/muse-video',
        'Official Meta Model API Muse Video 2 (muse-video-2.0): 720p 24fps H.264/AAC MP4, 4–30s clips, up to 20 reference images, 5 reference videos, and 5 reference audio clips across text-to-video, image-to-video, reference-to-video, video-edit, and video-extend.',
        museVideoCheckedAt,
      ),
    },
  ),
  model(
    'alibaba/happy-wan',
    'HappyWan',
    'Alibaba',
    'happy-wan',
    'video',
    happyWanStandard,
    'All-in-one 2–45s video generation, editing, and extension with up to 70 multimodal references across Singapore and Virginia Model Studio deployments.',
    {
      aliases: ['happywan', 'HappyWan', 'Happy Wan', 'alibaba/happywan'],
      source: source(happyWanStandard, undefined, happyWanCheckedAt),
    },
  ),
  model(
    'alibaba/happy-wan-prime',
    'HappyWan Prime',
    'Alibaba',
    'happy-wan',
    'video',
    happyWanPrime,
    'Fast HappyWan sibling with identical 2–45s generation, editing, extension, and 70-reference capabilities across Singapore and Virginia Model Studio deployments.',
    {
      aliases: ['happywan-prime', 'HappyWan Prime', 'Happy Wan Prime', 'alibaba/happywan-prime'],
      source: source(happyWanPrime, undefined, happyWanCheckedAt),
    },
  ),
  model(
    'alibaba/wan-3.0',
    'Wan 3.0',
    'Alibaba',
    'wan',
    'video',
    wanStandard,
    'All-in-one video generation. Six documented Alibaba regional offerings.',
  ),
  model(
    'alibaba/wan-3.0-prime',
    'Wan 3.0 Prime',
    'Alibaba',
    'wan',
    'video',
    wanPrime,
    'Accelerated Wan 3.0 sibling with its own regional prices.',
  ),
  model(
    'minimax/h3',
    'MiniMax H3',
    'MiniMax',
    'minimax-h3',
    'video',
    'https://design.minimax.io/h3',
    'Open-weight base family; hosted enhancements are recorded separately.',
    {
      openness: 'open-weights',
      license: 'MiniMax H3 Community License — restricted commercial and territorial terms',
    },
  ),
  model(
    'minimax/h3-highspeed',
    'MiniMax H3 Highspeed',
    'MiniMax',
    'minimax-h3',
    'video',
    'https://platform.minimax.io/docs/api-reference/video-generation-v2-create',
    'Official hosted Highspeed variant; open weights are not assumed.',
  ),
  model(
    'minimax/h3-lite',
    'MiniMax H3 Lite',
    'MiniMax',
    'minimax-h3',
    'video',
    'https://platform.minimax.io/docs/api-reference/video-generation-v2-create',
    'Official hosted Lite variant.',
  ),
  model(
    'minimax/h3-max',
    'MiniMax H3 Max',
    'MiniMax',
    'minimax-h3',
    'video',
    'https://platform.minimax.io/docs/api-reference/video-generation-v2-create',
    'MiniMax H3 Max, served by MiniMax, fal and Runway under provider-specific names.',
    { aliases: ['H3 Max', 'H3 Max · fal', 'MiniMax H3 Max · MiniMax', 'fal/h3-max'] },
  ),
  model(
    'fal/h3-max-turbo',
    'H3 Max Turbo · fal',
    'fal',
    'minimax-h3',
    'video',
    'https://fal.ai/models/minimax/h3-max-turbo/text-to-video',
    'fal’s accelerated H3 Max derivative.',
  ),
  model(
    'pika/h3-flex',
    'H3 Flex · Pika',
    'Pika',
    'minimax-h3',
    'video',
    'https://pika.art/pika-h3-flex',
    'Post-trained H3 derivative; hosted high-resolution upsampling and stems are separate capabilities.',
    {
      openness: 'open-weights',
      license:
        'Adapters inherit MiniMax H3 Community License; hosted features have separate service terms',
    },
  ),
  model(
    'google/gemini-omni-1.2-flash',
    'Gemini Omni 1.2 Flash',
    'Google',
    'gemini-omni',
    'video',
    'https://aistudio.google.com/docs/models/gemini-omni-flash',
    'Expanded 3–15s conversational video generation, editing and stateful extension.',
    { aliases: ['gemini-omni-1.2-flash'] },
  ),
  model(
    'google/gemini-omni-1.1-flash',
    'Gemini Omni 1.1 Flash',
    'Google',
    'gemini-omni',
    'video',
    'https://aistudio.google.com/docs/models/gemini-omni-flash',
    'Conversational video generation and editing; continuation state must remain on the originating route.',
    { aliases: ['Gemini Omni Flash', 'gemini-omni-1.1-flash'] },
  ),
  model(
    'bfl/flux-3-video',
    'FLUX 3 Video',
    'Black Forest Labs',
    'flux-3',
    'video',
    'https://docs.bfl.ai/flux_3/flux3_video',
    '720p–2160p video generation, editing and extension with switchable generated audio.',
  ),
  model(
    'fal/flux-3-max-video',
    'FLUX 3 Max Video · fal',
    'fal',
    'flux-3',
    'video',
    'https://fal.ai/models/blackforestlabs/flux-3-max/text-to-video',
    'Post-trained fal Research FLUX 3 Video derivative with configurable reasoning level.',
  ),
  model(
    'xai/grok-imagine-video-1.5',
    'Grok Imagine Video 1.5',
    'xAI',
    'grok-imagine-video',
    'video',
    'https://docs.x.ai/developers/model-capabilities/video/overview',
    'Text, image and reference video generation with generated audio.',
  ),
  model(
    'xai/grok-imagine-video-1.5-lite',
    'Grok Imagine Video 1.5 Lite',
    'xAI',
    'grok-imagine-video',
    'video',
    'https://docs.x.ai/developers/model-capabilities/video/overview',
    'Lower-cost sibling; 1080p is upscaled from 720p.',
  ),
  model(
    'xai/grok-imagine-video',
    'Grok Imagine Video · Edit / Extend',
    'xAI',
    'grok-imagine-video',
    'video',
    'https://docs.x.ai/developers/model-capabilities/video/overview',
    'Existing model retained for video editing and extension.',
  ),
  model(
    'openai/gpt-image-2.6-sunburst',
    'GPT Image 2.6 Sunburst',
    'OpenAI',
    'gpt-image',
    'image',
    'https://developers.openai.com/api/docs/models/gpt-image-2.6-sunburst',
    'Highest-detail GPT Image 2.6 flagship with configurable pre-render reasoning complexity.',
  ),
  model(
    'openai/gpt-image-2.6-flare',
    'GPT Image 2.6 Flare',
    'OpenAI',
    'gpt-image',
    'image',
    'https://developers.openai.com/api/docs/models/gpt-image-2.6-flare',
    'Lower-latency GPT Image 2.6 sibling, distinct from Sunburst.',
  ),
  model(
    'openai/gpt-image-2.5-sunburst',
    'GPT Image 2.5 Sunburst',
    'OpenAI',
    'gpt-image',
    'image',
    'https://developers.openai.com/api/docs/models/gpt-image-2.5-sunburst',
    'Image generation and editing; priced separately from Flare.',
  ),
  model(
    'openai/gpt-image-2.5-flare',
    'GPT Image 2.5 Flare',
    'OpenAI',
    'gpt-image',
    'image',
    'https://developers.openai.com/api/docs/models/gpt-image-2.5-flare',
    'Distinct GPT Image 2.5 variant, not a provider pricing tier.',
  ),
  model(
    'openai/gpt-image-2',
    'GPT Image 2',
    'OpenAI',
    'gpt-image',
    'image',
    'https://developers.openai.com/api/docs/models/gpt-image-2',
    'Official model name GPT Image 2; 2.0 remains a discoverable alias.',
    { aliases: ['GPT Image 2.0', 'gpt-image-2'] },
  ),
  model(
    'kling/kling-image-4.0',
    'Kling Image 4.0',
    'Kling AI',
    'kling-image',
    'image',
    'https://kling.ai/document-api/api/usage-guide/kling-image-4-0',
    'Native 2K–8K image generation and multi-reference image editing with up to 10 image references across official Kling AI Singapore and fal.',
    {
      aliases: ['kling/kling-v4-image', 'kling/kling-4.0-image', 'kling-image-4.0'],
      source: source(
        'https://kling.ai/document-api/api/usage-guide/kling-image-4-0',
        undefined,
        nanoBanana3CheckedAt,
      ),
    },
  ),
  model(
    'google/nano-banana-3',
    'Nano Banana 3',
    'Google',
    'nano-banana',
    'image',
    'https://ai.google.dev/gemini-api/docs/models/gemini-nano-banana-3',
    'Native Gemini 1K–8K image generation, masked editing, alpha transparency, and 2K–8K direct upsampling.',
    {
      aliases: ['gemini-nano-banana-3'],
      source: source(
        'https://ai.google.dev/gemini-api/docs/models/gemini-nano-banana-3',
        undefined,
        nanoBanana3CheckedAt,
      ),
    },
  ),
  model(
    'google/nano-banana-2.1',
    'Nano Banana 2.1',
    'Google',
    'nano-banana',
    'image',
    'https://ai.google.dev/gemini-api/docs/models/gemini-nano-banana-2.1',
    'Native Gemini image generation and editing.',
    { aliases: ['gemini-nano-banana-2.1'] },
  ),
  model(
    'google/nano-banana-pro',
    'Nano Banana Pro',
    'Google',
    'nano-banana',
    'image',
    'https://aistudio.google.com/docs/image-generation',
    'Gemini 3 Pro Image high-reasoning tier across 1K, 2K and 4K.',
    { aliases: ['gemini-3-pro-image'] },
  ),
  model(
    'google/nano-banana-2',
    'Nano Banana 2',
    'Google',
    'nano-banana',
    'image',
    'https://aistudio.google.com/docs/image-generation',
    'Gemini 3.1 Flash Image generation and editing across 0.5K–4K.',
    { aliases: ['gemini-3.1-flash-image'] },
  ),
  model(
    'google/nano-banana-2-lite',
    'Nano Banana 2 Lite',
    'Google',
    'nano-banana',
    'image',
    'https://aistudio.google.com/docs/image-generation',
    'Low-latency Gemini 3.1 Flash Lite Image 1K specialist.',
    { aliases: ['gemini-3.1-flash-lite-image'] },
  ),
  model(
    'minimax/h3-image',
    'MiniMax H3 Image',
    'MiniMax',
    'minimax-h3-image',
    'image',
    'https://platform.minimax.io/docs/api-reference/image-generation-h3-generations',
    'Unified 1K–4K image generation and up to 16-reference editing.',
    { aliases: ['MiniMax-H3-Image'] },
  ),
  model(
    'minimax/h3-image-highspeed',
    'MiniMax H3 Image Highspeed',
    'MiniMax',
    'minimax-h3-image',
    'image',
    'https://platform.minimax.io/docs/api-reference/image-generation-h3-generations',
    'High-throughput MiniMax H3 Image sibling with distinct token rates.',
    { aliases: ['MiniMax-H3-Image-Highspeed'] },
  ),
  model(
    'bfl/flux-3-image',
    'FLUX 3 Image',
    'Black Forest Labs',
    'flux-3',
    'image',
    'https://docs.bfl.ai/flux_3/flux3_image_generate',
    'Flagship FLUX 3 image generation and multi-reference editing across 768sq–4K.',
  ),
  model(
    'bfl/flux-3-klein',
    'FLUX 3 Klein',
    'Black Forest Labs',
    'flux-3',
    'image',
    'https://docs.bfl.ai/flux_3/flux3_image_klein',
    'Compact 5.6B open-weights FLUX 3 image generation and editing sibling.',
    {
      openness: 'open-weights',
      license:
        'FLUX Kommunity License — commercial self-hosting permitted below $5M annual revenue',
    },
  ),
  model(
    'xai/grok-imagine-image-2.0',
    'Grok Imagine Image 2.0',
    'xAI',
    'grok-imagine-image',
    'image',
    'https://docs.x.ai/developers/models/grok-imagine-image-2.0',
    'Image generation and editing.',
    { aliases: ['Grok Image 2.0'] },
  ),
  model(
    'bytedance/seedream-5.5',
    'Seedream 5.5',
    'ByteDance',
    'seedream',
    'image',
    'https://docs.byteplus.com/en/docs/modelark/seedream-5-5',
    'Latest Seedream 5.5 image generation and multi-reference editing release.',
  ),
  model(
    'bytedance/seedream-5.0-pro',
    'Seedream 5.0 Pro',
    'ByteDance',
    'seedream',
    'image',
    'https://docs.byteplus.com/en/docs/modelark/seedream-5-0-pro',
    'Generation, multi-reference editing, interactive edits and layer decomposition.',
  ),
  model(
    'bytedance/seedream-5.0-flash',
    'Seedream 5.0 Flash',
    'ByteDance',
    'seedream',
    'image',
    'https://docs.byteplus.com/en/docs/modelark/seedream-5-0-flash',
    'Fast Seedream 5.0 image generation and editing.',
  ),
  model(
    'bytedance/seedream-5.0-lite',
    'Seedream 5.0 Lite',
    'ByteDance',
    'seedream',
    'image',
    'https://docs.byteplus.com/en/docs/modelark/seedream-5-0-lite',
    'High-resolution 2K–4K Seedream 5.0 Lite image generation and editing.',
  ),
  model(
    'bytedance/seedream-4.5',
    'Seedream 4.5',
    'ByteDance',
    'seedream',
    'image',
    'https://docs.byteplus.com/en/docs/modelark/seedream-4-5',
    'Seedream 4.5 2K and 4K image generation and editing.',
  ),
  model(
    'bytedance/seedream-4.0',
    'Seedream 4.0',
    'ByteDance',
    'seedream',
    'image',
    'https://docs.byteplus.com/en/docs/modelark/seedream-4-0',
    'Seedream 4.0 1K–4K image generation and editing.',
  ),
  model(
    'qwen/image-2.1',
    'Qwen Image 2.1',
    'Qwen',
    'qwen-image-2.1',
    'image',
    'https://github.com/QwenLM/Qwen-Image-2.1',
    'Published base weights; commercial weight use requires separate authorization.',
    {
      openness: 'open-weights',
      license:
        'Qwen Research License — non-commercial research/evaluation; separate commercial license required',
    },
  ),
  model(
    'qwen/image-2.1-turbo',
    'Qwen Image 2.1 Turbo',
    'Qwen',
    'qwen-image-2.1',
    'image',
    'https://github.com/QwenLM/Qwen-Image-2.1',
    'Published Turbo checkpoint; keep hosted identity and checkpoint provenance explicit.',
    {
      openness: 'open-weights',
      license:
        'Qwen Research License — separate commercial license required for commercial weight use',
    },
  ),
  model(
    'alibaba/qwen-image-2.1-pro',
    'Qwen Image 2.1 Pro · Hosted',
    'Alibaba',
    'qwen-image-2.1',
    'image',
    'https://www.alibabacloud.com/help/en/model-studio/text-to-image',
    'Hosted Pro offering. Identity is not presumed equal to the base checkpoint.',
  ),
  model(
    'alibaba/qwen-image-3.0-pro',
    'Qwen Image 3.0 Pro',
    'Alibaba',
    'qwen-image-3',
    'image',
    'https://www.alibabacloud.com/help/en/model-studio/qwen-image-generation-and-editing-api-reference',
    'Hosted image generation and editing; no public-weight grant is assumed.',
  ),
  model(
    'fal/qwen-image-3',
    'Qwen Image 3 · fal',
    'fal',
    'qwen-image-3',
    'image',
    'https://fal.ai/models/alibaba/qwen-image-3/text-to-image',
    'fal-hosted Qwen Image 3 offering; kept distinct from Qwen Image 3.0 Pro until checkpoint identity is confirmed.',
  ),
  model(
    'clarity/clarity-upscaler',
    'Clarity Upscaler',
    'Clarity AI',
    'clarity-upscaler',
    'image',
    'https://github.com/philz1337x/clarity-upscaler',
    'Open-weights detail-preserving image upscaler for photographic and artistic enhancement.',
    {
      openness: 'open-weights',
      license: 'AGPL-3.0 open-weights; hosted API usage governed by serving provider terms',
      source: source('https://github.com/philz1337x/clarity-upscaler', undefined, phase4CheckedAt),
    },
  ),
  model(
    'bria/remove-background',
    'BRIA RMBG 2.0',
    'BRIA AI',
    'bria-rmbg',
    'image',
    'https://fal.ai/models/fal-ai/bria/background/remove',
    'High-accuracy foreground segmentation and transparent background removal trained on licensed datasets.',
    {
      aliases: ['RMBG 2.0', 'bria/rmbg-2.0'],
      openness: 'open-weights',
      license:
        'CC BY-NC 4.0 for open weights; commercial use requires a BRIA license or authorized partner API',
      source: source(
        'https://fal.ai/models/fal-ai/bria/background/remove',
        undefined,
        phase4CheckedAt,
      ),
    },
  ),
  model(
    'openai/gpt-4o-mini-tts',
    'GPT-4o mini TTS',
    'OpenAI',
    'openai-tts',
    'audio',
    'https://developers.openai.com/api/docs/models/gpt-4o-mini-tts',
    'Steerable text-to-speech synthesis model with prompt-guided delivery instructions and MP3/WAV output.',
    {
      source: source(
        'https://developers.openai.com/api/docs/models/gpt-4o-mini-tts',
        undefined,
        phase4CheckedAt,
      ),
    },
  ),
  model(
    'minimax/speech-02-hd',
    'MiniMax Speech-02 HD',
    'MiniMax',
    'minimax-speech-02',
    'audio',
    'https://platform.minimax.io/docs/pricing/overview',
    'High-definition multilingual text-to-speech synthesis with character-based billing across MiniMax and fal.',
    {
      aliases: ['Speech-02-HD'],
      source: source(
        'https://platform.minimax.io/docs/pricing/overview',
        undefined,
        phase4CheckedAt,
      ),
    },
  ),
  model(
    'alibaba/cosyvoice-v3-flash',
    'Alibaba CosyVoice v3 Flash',
    'Alibaba',
    'alibaba-cosyvoice-v3',
    'audio',
    'https://www.alibabacloud.com/help/en/model-studio/cosyvoice-v3-flash',
    'Low-latency multilingual speech synthesis and voice cloning model from Alibaba Tongyi Lab across Singapore and Beijing Model Studio deployments.',
    {
      aliases: ['CosyVoice-v3-Flash', 'cosyvoice-v3-flash'],
      source: source(
        'https://www.alibabacloud.com/help/en/model-studio/cosyvoice-v3-flash',
        undefined,
        ttsCatalogCheckedAt,
      ),
    },
  ),
  model(
    'alibaba/cosyvoice-v3-plus',
    'Alibaba CosyVoice v3 Plus',
    'Alibaba',
    'alibaba-cosyvoice-v3',
    'audio',
    'https://www.alibabacloud.com/help/en/model-studio/cosyvoice-v3-plus',
    'Higher-expressiveness multilingual speech synthesis and voice cloning model from Alibaba Tongyi Lab across Singapore and Beijing Model Studio deployments.',
    {
      aliases: ['CosyVoice-v3-Plus', 'cosyvoice-v3-plus'],
      source: source(
        'https://www.alibabacloud.com/help/en/model-studio/cosyvoice-v3-plus',
        undefined,
        ttsCatalogCheckedAt,
      ),
    },
  ),
  model(
    'qwen/qwen3-tts-flash',
    'Qwen3-TTS Flash',
    'Qwen',
    'qwen3-tts',
    'audio',
    'https://www.alibabacloud.com/help/en/model-studio/qwen-tts-api',
    'Alibaba Cloud Model Studio hosted Qwen3-TTS Flash non-realtime multilingual text-to-speech model across Singapore and Beijing deployments.',
    {
      aliases: ['alibaba/qwen3-tts-flash', 'Qwen3-TTS-Flash'],
      source: source(
        'https://www.alibabacloud.com/help/en/model-studio/qwen-tts-api',
        undefined,
        ttsCatalogCheckedAt,
      ),
    },
  ),
  model(
    'qwen/qwen3-tts',
    'Qwen3-TTS',
    'Qwen',
    'qwen3-tts',
    'audio',
    'https://replicate.com/qwen/qwen3-tts',
    'Open-weights Qwen3-TTS multilingual speech synthesis, voice design, and voice cloning release hosted on Replicate; kept distinct from hosted Qwen3-TTS Flash.',
    {
      aliases: ['Qwen3 TTS'],
      openness: 'open-weights',
      license: 'Apache-2.0 open-weights; hosted API usage governed by serving provider terms',
      source: source('https://replicate.com/qwen/qwen3-tts', undefined, ttsCatalogCheckedAt),
    },
  ),
  model(
    'xai/grok-tts',
    'Grok TTS',
    'xAI',
    'grok-tts',
    'audio',
    'https://docs.x.ai/developers/model-capabilities/audio/text-to-speech',
    'Expressive multilingual text-to-speech synthesis from xAI with inline speech tags and character-based billing across xAI, fal and Atlas Cloud.',
    {
      aliases: ['xAI Text to Speech', 'Grok Text to Speech'],
      source: source(
        'https://docs.x.ai/developers/model-capabilities/audio/text-to-speech',
        undefined,
        ttsCatalogCheckedAt,
      ),
    },
  ),
  model(
    'minimax/speech-2.8-hd',
    'MiniMax Speech 2.8 HD',
    'MiniMax',
    'minimax-speech-2.8',
    'audio',
    'https://platform.minimax.io/docs/api-reference/speech-t2a-http',
    'Studio-grade multilingual text-to-speech with native interjection tags across MiniMax, fal, Pika, Replicate and Atlas Cloud.',
    {
      aliases: ['Speech 2.8 HD', 'speech-2.8-hd'],
      source: source(
        'https://platform.minimax.io/docs/api-reference/speech-t2a-http',
        undefined,
        ttsCatalogCheckedAt,
      ),
    },
  ),
  model(
    'minimax/speech-2.8-turbo',
    'MiniMax Speech 2.8 Turbo',
    'MiniMax',
    'minimax-speech-2.8',
    'audio',
    'https://platform.minimax.io/docs/api-reference/speech-t2a-http',
    'Lower-latency, lower-cost Speech 2.8 text-to-speech variant with native interjection tags across MiniMax, fal, Pika, Replicate and Atlas Cloud.',
    {
      aliases: ['Speech 2.8 Turbo', 'speech-2.8-turbo'],
      source: source(
        'https://platform.minimax.io/docs/api-reference/speech-t2a-http',
        undefined,
        ttsCatalogCheckedAt,
      ),
    },
  ),
  model(
    'bytedance/seed-tts-3.0',
    'Seed TTS 3.0',
    'ByteDance',
    'seed-tts-3',
    'audio',
    'https://docs.byteplus.com/en/docs/byteplusvoice/seed-tts-3',
    'Expressive multilingual text-to-speech with 80+ inline audio tags and delivery instructions across BytePlus Voice (Singapore and Europe) and fal.',
    {
      aliases: ['dola-seed-tts-3.0', 'BytePlus Seed TTS 3.0'],
      source: source(
        'https://docs.byteplus.com/en/docs/byteplusvoice/seed-tts-3',
        undefined,
        ttsCatalogCheckedAt,
      ),
    },
  ),
  model(
    'bytedance/seed-audio-1.5',
    'Seed Audio 1.5',
    'ByteDance',
    'seed-audio-1.5',
    'audio',
    'https://docs.byteplus.com/en/docs/ModelArk/seed-audio-1-5',
    'Generate dialogue, music, sound effects and ambience from prompts. Supports zero-shot reference vocal cloning (up to 6 reference audio clips or 1 image) up to 6 minutes per request across BytePlus ModelArk Singapore, fal and Atlas Cloud. Use fal for stems, video dubbing and translation.',
    {
      aliases: [
        'dola-seed-audio-1-5',
        'dola-seed-audio-1-5-261128',
        'Seed-Audio-1.5',
        'BytePlus Seed Audio 1.5',
      ],
      source: source(
        'https://docs.byteplus.com/en/docs/ModelArk/seed-audio-1-5',
        undefined,
        seedAudioCheckedAt,
      ),
    },
  ),
  model(
    'elevenlabs/eleven-v4',
    'Eleven v4',
    'ElevenLabs',
    'eleven-v4',
    'audio',
    'https://elevenlabs.io/docs/overview/models',
    'ElevenLabs flagship expressive multilingual speech model with inline audio tags across 90+ languages, served directly via ElevenLabs API and across Runway, fal, Pika and Atlas Cloud.',
    {
      aliases: ['eleven_v4', 'ElevenLabs v4'],
      source: source('https://elevenlabs.io/docs/overview/models', undefined, elevenLabsCheckedAt),
    },
  ),
  model(
    'elevenlabs/eleven-v4-turbo',
    'Eleven v4 Turbo',
    'ElevenLabs',
    'eleven-v4',
    'audio',
    'https://elevenlabs.io/docs/overview/models',
    'Low-latency ElevenLabs Eleven v4 Turbo speech model with inline audio tags across 90+ languages, served directly via ElevenLabs API and across Runway, fal, Pika and Atlas Cloud.',
    {
      aliases: ['eleven_v4_turbo', 'ElevenLabs v4 Turbo'],
      source: source('https://elevenlabs.io/docs/overview/models', undefined, elevenLabsCheckedAt),
    },
  ),
  model(
    'elevenlabs/eleven-v3',
    'Eleven v3',
    'ElevenLabs',
    'eleven-v3',
    'audio',
    'https://elevenlabs.io/docs/overview/models',
    'ElevenLabs Eleven v3 expressive speech synthesis model with inline audio tags across 70+ languages, served directly via ElevenLabs API and across fal, Runway and Atlas Cloud.',
    {
      aliases: ['eleven_v3', 'ElevenLabs v3'],
      source: source('https://elevenlabs.io/docs/overview/models', undefined, elevenLabsCheckedAt),
    },
  ),
  model(
    'elevenlabs/multilingual-v2',
    'Eleven Multilingual v2',
    'ElevenLabs',
    'eleven-v2',
    'audio',
    'https://elevenlabs.io/docs/overview/models',
    'ElevenLabs Multilingual v2 lifelike multilingual text-to-speech model across 29 languages, served directly via ElevenLabs API and across fal, Pika, and Runway.',
    {
      aliases: ['eleven_multilingual_v2', 'ElevenLabs Multilingual v2'],
      source: source('https://elevenlabs.io/docs/overview/models', undefined, elevenLabsCheckedAt),
    },
  ),
  model(
    'elevenlabs/turbo-v2.5',
    'Eleven Turbo v2.5',
    'ElevenLabs',
    'eleven-v2',
    'audio',
    'https://elevenlabs.io/docs/overview/models',
    'Deprecated by ElevenLabs. Prefer Flash v2.5. ElevenLabs Turbo v2.5 fast multilingual text-to-speech model across 32 languages, served directly via ElevenLabs API and across fal and Pika.',
    {
      aliases: ['eleven_turbo_v2_5', 'ElevenLabs Turbo v2.5'],
      source: source('https://elevenlabs.io/docs/overview/models', undefined, elevenLabsCheckedAt),
    },
  ),
  model(
    'elevenlabs/flash-v2.5',
    'Eleven Flash v2.5',
    'ElevenLabs',
    'eleven-v2',
    'audio',
    'https://elevenlabs.io/docs/overview/models',
    'Ultra-low-latency ElevenLabs Eleven Flash v2.5 multilingual text-to-speech model (~75–100ms) across 32 languages, served directly via ElevenLabs API.',
    {
      aliases: ['eleven_flash_v2_5', 'ElevenLabs Flash v2.5'],
      source: source('https://elevenlabs.io/docs/overview/models', undefined, elevenLabsCheckedAt),
    },
  ),
  // === 3D Generation & Post-Processing Models (modality: '3d') ===
  model(
    'tripo/tripo-h3.5',
    'Tripo H3.5',
    'Tripo',
    'tripo',
    '3d',
    'https://fal.ai/models/tripo3d/h3.5/text-to-3d',
    'Flagship Tripo H3.5 3D mesh generator supporting text-to-3D and 1–4 view image-to-3D up to 5M faces and 8K textures.',
    {
      aliases: ['tripo3d/tripo-h3.5', 'tripo3d/h3.5', 'Tripo H3.5'],
      source: source(
        'https://fal.ai/models/tripo3d/h3.5/text-to-3d',
        undefined,
        threeDWorldCheckedAt,
      ),
    },
  ),
  model(
    'tripo/tripo-h3.1',
    'Tripo H3.1',
    'Tripo',
    'tripo',
    '3d',
    'https://fal.ai/models/tripo3d/h3.1/text-to-3d',
    'Tripo H3.1 3D mesh generator supporting text-to-3D and 1–4 view image-to-3D across fal and Runway.',
    {
      aliases: ['tripo3d/tripo-h3.1', 'tripo3d/h3.1', 'tripo3d_h3_1'],
      source: source(
        'https://fal.ai/models/tripo3d/h3.1/text-to-3d',
        undefined,
        threeDWorldCheckedAt,
      ),
    },
  ),
  model(
    'meshy/meshy-7.5',
    'Meshy 7.5',
    'Meshy',
    'meshy',
    '3d',
    'https://fal.ai/models/meshy/v7.5/text-to-3d',
    'Flagship Meshy 7.5 3D mesh generator supporting text-to-3D, 1–4 view image-to-3D, triangle/quad topology, and 2K–8K PBR textures.',
    {
      aliases: ['meshy/v7.5', 'Meshy 7.5'],
      source: source(
        'https://fal.ai/models/meshy/v7.5/text-to-3d',
        undefined,
        threeDWorldCheckedAt,
      ),
    },
  ),
  model(
    'meshy/meshy-7-retexture',
    'Meshy 7 Retexture',
    'Meshy',
    'meshy',
    '3d',
    'https://fal.ai/models/meshy/v7/retexture',
    'Dedicated 3D-to-3D mesh retexturing model applying text style prompts or image references with 2K–8K PBR materials.',
    {
      aliases: ['meshy/v7/retexture'],
      source: source('https://fal.ai/models/meshy/v7/retexture', undefined, threeDWorldCheckedAt),
    },
  ),
  model(
    'meshy/meshy-rigging',
    'Meshy Rigging',
    'Meshy',
    'meshy',
    '3d',
    'https://fal.ai/models/meshy/rigging',
    'Automated humanoid 3D mesh rigging outputting a skinned glTF 2.0 binary (.glb) character.',
    {
      aliases: ['meshy/rigging'],
      source: source('https://fal.ai/models/meshy/rigging', undefined, threeDWorldCheckedAt),
    },
  ),
  model(
    'bytedance/seed3d-3.0',
    'Seed3D 3.0',
    'ByteDance',
    'seed3d',
    '3d',
    'https://fal.ai/models/bytedance/seed3d/v3',
    'ByteDance Seed3D 3.0 multi-view image-to-3D (1–6 views) and 3D retexturing model with 4K/8K textures.',
    {
      aliases: ['bytedance/seed3d/v3', 'Seed3D 3.0'],
      source: source('https://fal.ai/models/bytedance/seed3d/v3', undefined, threeDWorldCheckedAt),
    },
  ),
  model(
    'tencent/hunyuan-3d-3.6',
    'Hunyuan 3D 3.6',
    'Tencent',
    'hunyuan-3d',
    '3d',
    'https://fal.ai/models/hunyuan-3d/v3.6/text-to-3d',
    'Tencent Hunyuan 3D 3.6 flagship text-to-3D and image-to-3D model across fal (up to 8 views and 2M faces) and Replicate.',
    {
      aliases: ['hunyuan-3d/v3.6', 'Hunyuan 3D 3.6'],
      source: source(
        'https://fal.ai/models/hunyuan-3d/v3.6/text-to-3d',
        undefined,
        threeDWorldCheckedAt,
      ),
    },
  ),
  model(
    'tencent/hunyuan-3d-3.1-pro',
    'Hunyuan 3D 3.1 Pro',
    'Tencent',
    'hunyuan-3d',
    '3d',
    'https://fal.ai/models/fal-ai/hunyuan-3d/v3.1/pro/text-to-3d',
    'Tencent Hunyuan 3D 3.1 Pro text-to-3D and up to 8-view image-to-3D model.',
    {
      aliases: ['hunyuan-3d/v3.1/pro', 'hunyuan_3d_3_1_pro', 'tencent/hunyuan-3d-3.1'],
      source: source(
        'https://fal.ai/models/fal-ai/hunyuan-3d/v3.1/pro/text-to-3d',
        undefined,
        threeDWorldCheckedAt,
      ),
    },
  ),
  model(
    'tencent/hunyuan-3d-3.1-rapid',
    'Hunyuan 3D 3.1 Rapid',
    'Tencent',
    'hunyuan-3d',
    '3d',
    'https://fal.ai/models/fal-ai/hunyuan-3d/v3.1/rapid/text-to-3d',
    'Fast Tencent Hunyuan 3D 3.1 Rapid variant for text-to-3D and single-image-to-3D mesh generation.',
    {
      aliases: ['hunyuan-3d/v3.1/rapid'],
      source: source(
        'https://fal.ai/models/fal-ai/hunyuan-3d/v3.1/rapid/text-to-3d',
        undefined,
        threeDWorldCheckedAt,
      ),
    },
  ),
  model(
    'hyper3d/rodin-2.5',
    'Rodin V2.5',
    'Hyper3D',
    'rodin',
    '3d',
    'https://fal.ai/models/fal-ai/hyper3d/rodin/v2.5/text-to-3d',
    'Hyper3D Rodin V2.5 text-to-3D and 1–5 view image-to-3D mesh generator up to 2M triangles with optional HighPack tier.',
    {
      aliases: ['hyper3d/rodin/v2.5', 'Rodin V2.5'],
      source: source(
        'https://fal.ai/models/fal-ai/hyper3d/rodin/v2.5/text-to-3d',
        undefined,
        threeDWorldCheckedAt,
      ),
    },
  ),
  model(
    'hyper3d/rodin-2.5-fast',
    'Rodin V2.5 Fast',
    'Hyper3D',
    'rodin',
    '3d',
    'https://fal.ai/models/fal-ai/hyper3d/rodin/v2.5/text-to-3d/fast',
    'Fast low-cost Hyper3D Rodin V2.5 prototyping variant capped at 20K faces for rapid 3D iteration.',
    {
      aliases: ['hyper3d/rodin/v2.5/fast'],
      source: source(
        'https://fal.ai/models/fal-ai/hyper3d/rodin/v2.5/text-to-3d/fast',
        undefined,
        threeDWorldCheckedAt,
      ),
    },
  ),
  model(
    'hyper3d/rodin-2',
    'Rodin Gen-2',
    'Hyper3D',
    'rodin',
    '3d',
    'https://fal.ai/models/fal-ai/hyper3d/rodin/v2',
    'Hyper3D Rodin Gen-2 text-to-3D and multi-view image-to-3D model across fal, Replicate, and BytePlus ModelArk Singapore.',
    {
      aliases: ['hyper3d/rodin-2.0', 'hyper3d/rodin', 'hyper3d-gen2-260112'],
      source: source(
        'https://fal.ai/models/fal-ai/hyper3d/rodin/v2',
        undefined,
        threeDWorldCheckedAt,
      ),
    },
  ),
  model(
    'hyper3d/rigging',
    'Hyper3D Rigging',
    'Hyper3D',
    'hyper3d-rigging',
    '3d',
    'https://fal.ai/models/hyper3d/rigging',
    'Hyper3D multi-species automated 3D mesh rigging (humanoid, quadruped, bird, dragon, kaiju) outputting rigged .glb.',
    {
      aliases: ['Hyper3D Rigging'],
      source: source('https://fal.ai/models/hyper3d/rigging', undefined, threeDWorldCheckedAt),
    },
  ),
  model(
    'microsoft/trellis-2',
    'TRELLIS 2',
    'Microsoft',
    'trellis',
    '3d',
    'https://github.com/microsoft/TRELLIS.2',
    'Open-weights MIT-licensed Microsoft TRELLIS 2 image-to-3D and 3D retexturing model served across fal and Runway.',
    {
      aliases: ['trellis_2', 'fal-ai/trellis-2', 'TRELLIS.2-4B'],
      openness: 'open-weights',
      license: 'MIT',
      source: source('https://github.com/microsoft/TRELLIS.2', undefined, threeDWorldCheckedAt),
    },
  ),
  model(
    'speridlabs/idol',
    'Sperid Labs Idol',
    'Sperid Labs',
    'idol',
    '3d',
    'https://fal.ai/models/speridlabs/idol',
    'Open-weights Apache-2.0 single-image 3D Gaussian splat and .glb generator on fal.',
    {
      aliases: ['Idol'],
      openness: 'open-weights',
      license: 'Apache-2.0 (incorporates Meta DINOv3 encoder terms)',
      source: source('https://fal.ai/models/speridlabs/idol', undefined, threeDWorldCheckedAt),
    },
  ),
  model(
    'speridlabs/idol-max',
    'Sperid Labs Idol Max',
    'Sperid Labs',
    'idol',
    '3d',
    'https://fal.ai/models/speridlabs/idol/max',
    'Sperid Labs Idol Max single-image splat-fused game-ready .glb generator with optional PBR material synthesis.',
    {
      aliases: ['speridlabs/idol/max', 'Idol Max'],
      source: source('https://fal.ai/models/speridlabs/idol/max', undefined, threeDWorldCheckedAt),
    },
  ),
  // === Real-Time Interactive World Models (modality: 'world') ===
  model(
    'google/genie-4',
    'Genie 4',
    'Google',
    'genie',
    'world',
    'https://ai.google.dev/gemini-api/docs/models/genie-4.md.txt',
    'Google DeepMind Genie 4 real-time interactive 720p@24fps world model with synchronized 48 kHz stereo audio (120s hard cap, Gemini Interactions API).',
    {
      aliases: ['genie-4', 'Google Genie 4'],
      source: source(
        'https://ai.google.dev/gemini-api/docs/models/genie-4.md.txt',
        undefined,
        threeDWorldCheckedAt,
      ),
    },
  ),
  model(
    'alibaba/abot-world-0',
    'ABot-World-0',
    'Alibaba',
    'abot-world',
    'world',
    'https://fal.ai/models/alibaba/abot-world-0/llms.txt',
    'Open-weights Apache-2.0 walkable 1280×704@16fps interactive world simulator from Alibaba AMAP CV Lab, served via fal Worlds WMA.',
    {
      aliases: ['ABot-World-0'],
      openness: 'open-weights',
      license: 'Apache-2.0',
      source: source(
        'https://fal.ai/models/alibaba/abot-world-0/llms.txt',
        undefined,
        threeDWorldCheckedAt,
      ),
    },
  ),
  model(
    'vast/eden-live-14b-game',
    'Eden Live 14B Game',
    'VAST',
    'eden-live',
    'world',
    'https://fal.ai/models/vast/eden-live-14b-game/llms.txt',
    'VAST Eden Live 14B real-time playable game world simulator (832×480@16fps, 12 built-in games or custom image/prompt) via fal Worlds WMA.',
    {
      aliases: ['Eden Live 14B Game'],
      openness: 'open-weights',
      license: 'edenlive-mixed (Apache-2.0 core DiT/VAE; commercial hosted service on fal)',
      source: source(
        'https://fal.ai/models/vast/eden-live-14b-game/llms.txt',
        undefined,
        threeDWorldCheckedAt,
      ),
    },
  ),
  model(
    'vast/eden-live-5b-game',
    'Eden Live 5B Game',
    'VAST',
    'eden-live',
    'world',
    'https://fal.ai/models/vast/eden-live-5b-game/llms.txt',
    'VAST Eden Live 5B fast 1280×704@24fps playable game world simulator via fal Worlds WMA.',
    {
      aliases: ['Eden Live 5B Game'],
      openness: 'open-weights',
      license: 'edenlive-mixed (Apache-2.0 core DiT/VAE; commercial hosted service on fal)',
      source: source(
        'https://fal.ai/models/vast/eden-live-5b-game/llms.txt',
        undefined,
        threeDWorldCheckedAt,
      ),
    },
  ),
  model(
    'minimax/h3-max-director',
    'MiniMax H3 Max Director',
    'MiniMax',
    'minimax-director',
    'world',
    'https://fal.ai/models/minimax/h3-max/director/llms.txt',
    'Real-time continuous 24fps + 48 kHz audio directable narrative world simulator served via fal Worlds WMA (480p/768p/1080p, 60s min).',
    {
      aliases: ['minimax/h3-max/director', 'H3 Max Director'],
      source: source(
        'https://fal.ai/models/minimax/h3-max/director/llms.txt',
        undefined,
        threeDWorldCheckedAt,
      ),
    },
  ),
  model(
    'minimax/h3-max-reference-director',
    'MiniMax H3 Max Reference Director',
    'MiniMax',
    'minimax-director',
    'world',
    'https://fal.ai/models/minimax/h3-max/reference-director/llms.txt',
    'Reference-conditioned real-time continuous 24fps + audio world simulator supporting up to 9 image and 3 audio references via fal Worlds WMA.',
    {
      aliases: ['minimax/h3-max/reference-director', 'H3 Max Reference Director'],
      source: source(
        'https://fal.ai/models/minimax/h3-max/reference-director/llms.txt',
        undefined,
        threeDWorldCheckedAt,
      ),
    },
  ),
  model(
    'robbyant/lingbot-world-2',
    'LingBot World 2',
    'Robbyant',
    'lingbot-world',
    'world',
    'https://fal.ai/models/robbyant/lingbot-world-2/llms.txt',
    'Robbyant 1664×960@48fps interactive world simulator with 9 programmable quick-action hotkeys via fal Worlds WMA (non-commercial research license).',
    {
      aliases: ['LingBot World 2', 'LingBot-World-Infinity'],
      openness: 'open-weights',
      license: 'CC BY-NC-SA 4.0 — non-commercial research only',
      source: source(
        'https://fal.ai/models/robbyant/lingbot-world-2/llms.txt',
        undefined,
        threeDWorldCheckedAt,
      ),
    },
  ),
];

const videoOps: Operation[] = [
  'text-to-video',
  'image-to-video',
  'reference-to-video',
  'video-edit',
  'video-extend',
];
const genVideoOps: Operation[] = ['text-to-video', 'image-to-video', 'reference-to-video'];
const routes: Route[] = [];
const durations = (minimum: number, maximum: number) =>
  Array.from({ length: maximum - minimum + 1 }, (_, index) => minimum + index);

// These are model-card offerings, not a Cartesian product inferred from company locations.
for (const region of regionalDefinitions) {
  for (const prime of [false, true]) {
    const modelId = prime ? 'alibaba/wan-3.0-prime' : 'alibaba/wan-3.0';
    const singapore = region.code === 'ap-southeast-1';
    const verified = singapore;
    const prices = prime
      ? singapore
        ? [68_000, 140_000, 280_000]
        : [63_600, 127_199, 254_399]
      : singapore
        ? [50_000, 100_000, 200_000]
        : [41_256, 82_513, 165_025];
    const rates: Rate[] = ['480p', '720p', '1080p'].flatMap((resolution, index) =>
      (['text-to-video', 'image-to-video'] satisfies Operation[]).map((operation) => ({
        resolution,
        operation,
        unit: 'output-second' as const,
        usdMicros: prices[index]!,
        note: 'Published list price, excluding promotions. Reference-video input has an additional duration charge and is not quoted by this bootstrap formula.',
      })),
    );
    routes.push({
      id: `alibaba/${region.code}/${prime ? 'wan-3.0-prime' : 'wan-3.0'}`,
      modelId,
      deploymentId: `alibaba-model-studio-${region.code}`,
      upstreamModelId: prime ? 'wan3.0-video-prime' : 'wan3.0-video',
      operations: [...genVideoOps],
      resolutions: ['480p', '720p', '1080p'],
      durations: durations(2, 30),
      fidelity: 'unknown',
      adapter: 'alibaba',
      status: verified ? 'live-verified' : 'documented',
      ...(verified && {
        liveVerification: {
          checkedAt: '2026-11-06',
          operation: prime ? 'text-to-video' : 'image-to-video',
          operations: ['text-to-video', 'image-to-video'],
          resolution: '480p',
          duration: 2,
        },
      }),
      rates,
      pricingSource: source(
        prime ? wanPrime : wanStandard,
        verified
          ? 'Original regional list tariff, excluding promotional offers. The live tests covered 480p text-to-video and image-to-video for two seconds.'
          : 'Original regional list tariff, excluding promotional offers. Live account access and settled billing remain unverified.',
      ),
      source: source(wanGuide),
    });
  }
}

function route(
  modelId: string,
  deploymentId: string,
  upstreamModelId: string,
  url: string,
  operations: Operation[],
  resolutions: string[],
  allowedDurations: number[] = [],
  extra: Partial<
    Pick<
      Route,
      | 'id'
      | 'upstreamEndpoints'
      | 'providerModelName'
      | 'feature'
      | 'operationCapabilities'
      | 'adapter'
      | 'status'
      | 'liveVerification'
      | 'rates'
      | 'fidelity'
      | 'pricingSource'
      | 'source'
    >
  > = {},
): void {
  routes.push({
    id: `${deploymentId}/${modelId.replace('/', '-')}`,
    modelId,
    deploymentId,
    upstreamModelId,
    operations,
    resolutions,
    durations: allowedDurations,
    fidelity: 'unknown',
    adapter: null,
    status: 'documented',
    rates: [],
    pricingSource: unknownPrice(url),
    source: source(url),
    ...extra,
  });
}

function pikaDocRoute(
  modelId: string,
  upstream: string,
  operations: Operation[],
  resolutions: string[],
  allowedDurations: number[] = [],
  checkedOn = recheckedAt,
): void {
  routes.push({
    id: `pika-undisclosed/${upstream}`,
    modelId,
    deploymentId: 'pika-undisclosed',
    upstreamModelId: upstream,
    operations,
    resolutions,
    durations: allowedDurations,
    fidelity: 'unknown',
    adapter: 'pika',
    status: 'documented',
    rates: [],
    pricingSource: source(
      `https://dev.pika.art/models/${upstream}`,
      'Published Pika tariff; managed billing reserves a bounded upper bound and settles against authoritative Pika billing.charge_micro_usd on completion.',
      checkedOn,
    ),
    source: source(
      `https://dev.pika.art/models/${upstream}/api`,
      'Documented Pika catalog endpoint with schema-verified adapter translation; live execution remains unverified.',
      checkedOn,
    ),
  });
}

const runwayModelsUrl = 'https://docs.dev.runwayml.com/guides/models/';
const runwayPricingUrl = 'https://docs.dev.runwayml.com/guides/pricing/';
const seedancePikaRunwayCheckedAt = '2026-12-14';
const seedance26CheckedAt = '2026-12-18';

route(
  'bytedance/seedance-2.6',
  'runway-undisclosed',
  'seedance2_6',
  runwayModelsUrl,
  [...videoOps],
  ['720p', '1080p', '4K'],
  durations(4, 30),
  {
    adapter: 'runway',
    operationCapabilities: {
      'video-edit': { resolutions: [], durations: [] },
      'video-extend': { resolutions: [] },
    },
    rates: (['text-to-video', 'image-to-video'] as const).flatMap((operation) => [
      {
        operation,
        resolution: '720p',
        unit: 'output-second' as const,
        usdMicros: 320_000,
        note: '32 Runway credits ($0.01/credit) per output second (128-credit / $1.28 minimum per generation).',
      },
      {
        operation,
        resolution: '1080p',
        unit: 'output-second' as const,
        usdMicros: 720_000,
        note: '72 Runway credits ($0.01/credit) per output second (128-credit / $1.28 minimum per generation).',
      },
      {
        operation,
        resolution: '4K',
        unit: 'output-second' as const,
        usdMicros: 1_170_000,
        note: '117 Runway credits ($0.01/credit) per output second (128-credit / $1.28 minimum per generation).',
      },
    ]),
    pricingSource: source(
      runwayPricingUrl,
      'Runway Seedance 2.6 tariff ($0.01/credit): 32/72/117 credits per output second at 720p/1080p/4K (128-credit minimum) plus 16/36/61 credits per input/reference video second (combined video capped at 30s; image and audio references are free; no draft mode).',
      seedance26CheckedAt,
    ),
    source: source(
      runwayModelsUrl,
      'Runway Seedance 2.6 (seedance2_6) across text_to_video (including references), image_to_video, and video_to_video (edit/extend); 720p/1080p/4K (720p/1080p source-derived on edit/extend), 4–30s or auto, no draft mode. Documented pricing and model release verified; not live-verified.',
      seedance26CheckedAt,
    ),
  },
);
route(
  'bytedance/seedance-2.5',
  'runway-undisclosed',
  'seedance2_5',
  runwayModelsUrl,
  [...videoOps],
  ['480p', '720p', '1080p'],
  durations(4, 30),
  {
    adapter: 'runway',
    operationCapabilities: {
      'video-edit': { resolutions: [], durations: [] },
      'video-extend': { resolutions: [] },
    },
    rates: (['text-to-video', 'image-to-video'] as const).flatMap((operation) => [
      {
        operation,
        resolution: '480p',
        unit: 'output-second' as const,
        usdMicros: 200_000,
        note: '20 Runway credits ($0.01/credit) per output second (80-credit / $0.80 minimum per generation).',
      },
      {
        operation,
        resolution: '720p',
        unit: 'output-second' as const,
        usdMicros: 300_000,
        note: '30 Runway credits ($0.01/credit) per output second (80-credit / $0.80 minimum per generation).',
      },
      {
        operation,
        resolution: '1080p',
        unit: 'output-second' as const,
        usdMicros: 680_000,
        note: '68 Runway credits ($0.01/credit) per output second (80-credit / $0.80 minimum per generation).',
      },
    ]),
    pricingSource: source(
      runwayPricingUrl,
      'Runway Seedance 2.5 tariff ($0.01/credit): 20/30/68 credits per output second at 480p/720p/1080p (80-credit minimum) plus 10/15/34 credits per input/reference video second (combined video capped at 30s; image and audio references are free).',
      seedancePikaRunwayCheckedAt,
    ),
    source: source(
      'https://docs.dev.runwayml.com/api/',
      'Runway Seedance 2.5 (seedance2_5) API across text_to_video (including references/draftTaskId), image_to_video, and video_to_video (edit/extend); 480p/720p/1080p, 4–30s or auto, draft preview + 1080p enhancement. Documented schema verified; not live-verified.',
      seedancePikaRunwayCheckedAt,
    ),
  },
);
route(
  'bytedance/seedance-2.5-flash',
  'runway-undisclosed',
  'seedance2_5_flash',
  runwayModelsUrl,
  [...videoOps],
  ['480p', '720p'],
  durations(4, 30),
  {
    adapter: 'runway',
    operationCapabilities: {
      'video-edit': { resolutions: [], durations: [] },
      'video-extend': { resolutions: [] },
    },
    rates: (['text-to-video', 'image-to-video'] as const).flatMap((operation) => [
      {
        operation,
        resolution: '480p',
        unit: 'output-second' as const,
        usdMicros: 130_000,
        note: '13 Runway credits ($0.01/credit) per output second (52-credit / $0.52 minimum per generation).',
      },
      {
        operation,
        resolution: '720p',
        unit: 'output-second' as const,
        usdMicros: 200_000,
        note: '20 Runway credits ($0.01/credit) per output second (52-credit / $0.52 minimum per generation).',
      },
    ]),
    pricingSource: source(
      runwayPricingUrl,
      'Runway Seedance 2.5 Flash tariff ($0.01/credit): 13/20 credits per output second at 480p/720p (52-credit minimum) plus 7/10 credits per input/reference video second (combined video capped at 30s; image and audio references are free).',
      seedancePikaRunwayCheckedAt,
    ),
    source: source(
      'https://docs.dev.runwayml.com/api/',
      'Runway Seedance 2.5 Flash (seedance2_5_flash) API across text_to_video (including references), image_to_video, and video_to_video (edit/extend); 480p/720p, 4–30s or auto. Documented schema verified; not live-verified.',
      seedancePikaRunwayCheckedAt,
    ),
  },
);
route(
  'bytedance/seedance-2.5',
  'replicate-undisclosed',
  'bytedance/seedance-2.5',
  'https://replicate.com/bytedance/seedance-2.5',
  [...genVideoOps],
  ['480p', '720p'],
  durations(4, 30),
  { adapter: 'replicate' },
);
route(
  'kling/kling-4.5-preview',
  'kling-ap-southeast-1',
  'kling-4.5-preview',
  'https://kling.ai/document-api/api/video/4-5-preview/text-to-video',
  ['text-to-video', 'image-to-video'],
  ['480p', '1080p'],
  durations(3, 45),
  {
    adapter: 'kling',
    status: 'live-verified',
    liveVerification: {
      checkedAt: kling45VerifiedAt,
      operation: 'text-to-video',
      resolution: '480p',
      duration: 3,
    },
    upstreamEndpoints: {
      'text-to-video': '/text-to-video/kling-4.5-preview',
      'image-to-video': '/image-to-video/kling-4.5-preview',
    },
    rates: (['text-to-video', 'image-to-video'] as const).flatMap((operation) => [
      {
        operation,
        resolution: '480p',
        unit: 'output-second' as const,
        usdMicros: 66_000,
        note: 'Official Kling 4.5 Preview 480p Draft Mode Balance USD list price ($0.066/sec, 0.42 Units/sec).',
      },
      {
        operation,
        resolution: '1080p',
        unit: 'output-second' as const,
        usdMicros: 246_000,
        note: 'Official Kling 4.5 Preview 1080p direct & draft-to-video Balance USD list price ($0.246/sec, 1.57 Units/sec).',
      },
    ]),
    pricingSource: source(
      'https://kling.ai/document-api/pricing/base/video',
      'Official Kling 4.5 Preview Balance USD list prices ($0.066/s at 480p Draft Mode, $0.246/s at 1080p direct or draft-to-video; 0.42 / 1.57 Units/s). duration="auto" and draftJobId finalization use bounded managed reservations up to 45s and settle against authoritative Kling billing.',
      pricingAuditDate,
    ),
    source: source(
      'https://kling.ai/document-api/api/video/4-5-preview/text-to-video',
      'Official Kling AI Singapore API (/text-to-video/kling-4.5-preview, /image-to-video/kling-4.5-preview, /draft-to-video/kling-4.5-preview); hosted live-verified on 2026-12-16 for 480p 3s 16:9 text-to-video (watermark: false) and 480p->1080p draftJobId finalization with always-on native audio; direct 1080p, image-to-video, auto duration, and longer durations remain documented.',
      kling45VerifiedAt,
    ),
  },
);
route(
  'kling/kling-4.5-preview',
  'runway-undisclosed',
  'kling_4_5',
  'https://docs.dev.runwayml.com/guides/models/',
  ['text-to-video', 'image-to-video'],
  ['480p', '1080p'],
  durations(3, 45),
  {
    adapter: 'runway',
    status: 'live-verified',
    liveVerification: {
      checkedAt: kling45VerifiedAt,
      operation: 'text-to-video',
      resolution: '480p',
      duration: 3,
    },
    pricingSource: source(
      'https://docs.dev.runwayml.com/guides/pricing/',
      'Runway charges 6.6 credits ($0.066)/s at 480p (draft previews, 20-credit minimum at 3s) and 24.6 credits ($0.246)/s at 1080p (direct or draft enhancement, 74-credit minimum at 3s), rounded up to the next whole credit; exact whole-credit rounding is applied in managed quotes.',
      pricingAuditDate,
    ),
    source: source(
      'https://docs.dev.runwayml.com/guides/models/',
      'Runway Dev API for Kling 4.5 Preview (kling_4_5 on /v1/text_to_video and /v1/image_to_video, plus 14-day draft enhancement via draftTaskId on /v1/text_to_video); hosted live-verified on 2026-12-16 for 480p 3s 16:9 text-to-video with always-on native audio and draftFinalizable capture; 1080p, draftJobId finalization, image-to-video, auto duration, and longer durations remain documented.',
      kling45VerifiedAt,
    ),
  },
);
for (const [operation, suffix] of [
  ['text-to-video', 'text-to-video'],
  ['image-to-video', 'image-to-video'],
] as const) {
  const upstream = `kling/v4.5-preview/${suffix}`;
  const isVerifiedFalKling45 = operation === 'text-to-video';
  routes.push({
    id: `fal-undisclosed/${upstream}`,
    modelId: 'kling/kling-4.5-preview',
    deploymentId: 'fal-undisclosed',
    upstreamModelId: upstream,
    operations: [operation],
    resolutions: ['480p', '1080p'],
    durations: durations(3, 45),
    fidelity: 'unknown',
    adapter: 'fal',
    status: isVerifiedFalKling45 ? 'live-verified' : 'documented',
    ...(isVerifiedFalKling45
      ? {
          liveVerification: {
            checkedAt: kling45VerifiedAt,
            operation: 'text-to-video' as const,
            resolution: '480p',
            duration: 3,
          },
        }
      : {}),
    rates: [
      {
        operation,
        resolution: '480p',
        unit: 'output-second' as const,
        usdMicros: 66_000,
        note: 'Published fal Kling 4.5 Preview 480p Draft Mode rate ($0.066/sec).',
      },
      {
        operation,
        resolution: '1080p',
        unit: 'output-second' as const,
        usdMicros: 246_000,
        note: 'Published fal Kling 4.5 Preview 1080p rate ($0.246/sec; draft-to-video also $0.246/sec).',
      },
    ],
    pricingSource: source(
      `https://fal.ai/models/${upstream}`,
      'Exact fal Kling 4.5 Preview output-second pricing ($0.066/s at 480p Draft Mode, $0.246/s at 1080p direct or via /draft-to-video); duration="auto" and draftJobId use bounded managed reservations.',
      pricingAuditDate,
    ),
    source: source(
      `https://fal.ai/models/${upstream}/api`,
      isVerifiedFalKling45
        ? 'Official fal Kling 4.5 Preview text-to-video queue endpoint (plus kling/v4.5-preview/draft-to-video for 14-day 1080p finalization); hosted live-verified on 2026-12-16 for 480p 3s 16:9 text-to-video with always-on native audio and draftFinalizable capture; 1080p, draftJobId finalization, image-to-video, auto duration, and longer durations remain documented.'
        : 'Explicit fal Kling 4.5 Preview image-to-video queue endpoint schema checked (plus kling/v4.5-preview/draft-to-video for 14-day 1080p finalization); not yet live-verified.',
      isVerifiedFalKling45 ? kling45VerifiedAt : kling45CheckedAt,
    ),
  });
}
route(
  'kling/kling-4.0',
  'kling-ap-southeast-1',
  'kling-4.0',
  'https://kling.ai/document-api/api/usage-guide/kling-4-0',
  ['text-to-video', 'image-to-video', 'reference-to-video', 'video-edit'],
  ['720p', '1080p', '4K'],
  durations(3, 30),
  {
    adapter: 'kling',
    status: 'live-verified',
    liveVerification: {
      checkedAt: '2026-11-27',
      operation: 'text-to-video',
      resolution: '720p',
      duration: 3,
    },
    upstreamEndpoints: {
      'text-to-video': '/text-to-video/kling-4.0',
      'image-to-video': '/image-to-video/kling-4.0',
      'reference-to-video': '/omni-video/kling-4.0',
      'video-edit': '/omni-video/kling-4.0',
    },
    rates: (['text-to-video', 'image-to-video'] as const).flatMap((operation) => [
      {
        operation,
        resolution: '720p',
        unit: 'output-second' as const,
        usdMicros: 157_000,
        note: 'Official Kling 4.0 SDR Balance USD list rate without video input ($0.157/sec).',
      },
      {
        operation,
        resolution: '1080p',
        unit: 'output-second' as const,
        usdMicros: 235_000,
        note: 'Official Kling 4.0 SDR Balance USD list rate without video input ($0.235/sec; optional HDR adds $0.047/sec).',
      },
      {
        operation,
        resolution: '4K',
        unit: 'output-second' as const,
        usdMicros: 549_000,
        note: 'Official Kling 4.0 SDR Balance USD list rate without video input ($0.549/sec; optional HDR adds $0.078/sec).',
      },
    ]),
    pricingSource: source(
      'https://kling.ai/document-api/pricing/base/video',
      'Official Kling 4.0 SDR output-second Balance USD list tariff ($0.157/$0.235/$0.549 per sec across 720p/1080p/4K without video input). Video-input omni/edit operations use bounded managed reservations and settle against authoritative Kling billing.',
      officialCheckedAt,
    ),
    source: source(
      'https://kling.ai/document-api/api/usage-guide/kling-4-0',
      'Official Kling AI Singapore API (/text-to-video/kling-4.0, /image-to-video/kling-4.0, /omni-video/kling-4.0); 720p/1080p/4K with optional HDR at 1080p/4K. Hosted live-verified on 2026-11-27 for 720p 3s text-to-video; other operations, resolutions, durations and HDR remain documented.',
      officialCheckedAt,
    ),
  },
);
route(
  'kling/kling-4.0',
  'runway-undisclosed',
  'kling_4',
  'https://dev.runwayml.com/learn/kling-4-0-api',
  ['text-to-video', 'image-to-video', 'video-edit'],
  ['720p', '1080p'],
  durations(3, 30),
  {
    adapter: 'runway',
    operationCapabilities: {
      'video-edit': { durations: [] },
    },
    status: 'live-verified',
    liveVerification: {
      checkedAt: '2026-11-19',
      operation: 'text-to-video',
      resolution: '720p',
      duration: 3,
    },
    rates: ['text-to-video', 'image-to-video'].flatMap((operation) => [
      {
        operation: operation as Operation,
        resolution: '720p',
        unit: 'output-second' as const,
        usdMicros: 157_000,
        note: 'Standard list rate ($0.157/sec, 15.7 Runway credits/sec).',
      },
      {
        operation: operation as Operation,
        resolution: '1080p',
        unit: 'output-second' as const,
        usdMicros: 235_000,
        note: 'Standard list rate ($0.235/sec, 23.5 Runway credits/sec).',
      },
    ]),
    pricingSource: source(
      'https://dev.runwayml.com/learn/kling-4-0-api',
      'Standard output-only generation list tariff including generated sound ($0.157/sec at 720p, $0.235/sec at 1080p). Video input/edit operations have separate input billing and use bounded managed reservations.',
      pricingAuditDate,
    ),
    source: source(
      'https://dev.runwayml.com/learn/kling-4-0-api',
      'Runway API for Kling 4.0 (kling_4); hosted live-verified on 2026-11-19 for 720p 3s text-to-video (initial smoke hold audited and settled on 2026-11-27 against Runway usage API); other operations, resolutions and durations remain documented.',
      '2026-11-27',
    ),
  },
);
for (const [operation, suffix] of [
  ['text-to-video', 'text-to-video'],
  ['image-to-video', 'image-to-video'],
  ['reference-to-video', 'reference-to-video'],
  ['video-edit', 'video-to-video/edit'],
] as const) {
  const upstream = `kling/v4/${suffix}`;
  const priced = operation === 'text-to-video' || operation === 'image-to-video';
  routes.push({
    id: `fal-undisclosed/${upstream}`,
    modelId: 'kling/kling-4.0',
    deploymentId: 'fal-undisclosed',
    upstreamModelId: upstream,
    operations: [operation],
    resolutions: ['720p', '1080p'],
    durations: durations(3, 30),
    fidelity: 'unknown',
    adapter: 'fal',
    status: 'documented',
    rates: priced
      ? ['720p', '1080p'].map((resolution, index) => ({
          operation,
          resolution,
          unit: 'output-second' as const,
          usdMicros: [157_000, 235_000][index]!,
          note: 'Published fal Kling v4 output-second list estimate without video input.',
        }))
      : [],
    pricingSource: {
      url: `https://fal.ai/models/${upstream}`,
      checkedAt: '2026-11-14',
      note: priced
        ? 'Exact fal Kling v4 output-second list estimate without video input ($0.157/s at 720p, $0.235/s at 1080p).'
        : 'Video-reference and source-video edit operations bill across active input and output seconds and use bounded managed reservations.',
    },
    source: source(
      `https://fal.ai/models/${upstream}/api`,
      'Explicit fal Kling v4 queue endpoint schema checked; not live-verified.',
    ),
  });
}
route(
  'kling/kling-4.0-flash',
  'kling-ap-southeast-1',
  'kling-4.0-flash',
  'https://kling.ai/document-api/api/video/4-0-flash/text-to-video',
  ['text-to-video', 'image-to-video', 'reference-to-video', 'video-edit'],
  ['720p'],
  durations(3, 20),
  {
    adapter: 'kling',
    status: 'live-verified',
    liveVerification: {
      checkedAt: '2026-11-27',
      operation: 'text-to-video',
      resolution: '720p',
      duration: 3,
    },
    upstreamEndpoints: {
      'text-to-video': '/text-to-video/kling-4.0-flash',
      'image-to-video': '/image-to-video/kling-4.0-flash',
      'reference-to-video': '/omni-video/kling-4.0-flash',
      'video-edit': '/omni-video/kling-4.0-flash',
    },
    rates: (['text-to-video', 'image-to-video'] as const).map((operation) => ({
      operation,
      resolution: '720p',
      unit: 'output-second' as const,
      usdMicros: 94_000,
      note: 'Official Kling 4.0 Flash 720p SDR Balance USD list rate without video input ($0.094/sec).',
    })),
    pricingSource: source(
      'https://kling.ai/document-api/pricing/base/video',
      'Official Kling 4.0 Flash 720p SDR output-second Balance USD list tariff ($0.094/sec without video input). Video-input omni/edit operations use bounded managed reservations and settle against authoritative Kling billing.',
      officialCheckedAt,
    ),
    source: source(
      'https://kling.ai/document-api/api/video/4-0-flash/text-to-video',
      'Official Kling AI Singapore API (/text-to-video/kling-4.0-flash, /image-to-video/kling-4.0-flash, /omni-video/kling-4.0-flash); 720p SDR 3–20s. Hosted live-verified on 2026-11-27 for 720p 3s text-to-video; other operations and durations remain documented.',
      officialCheckedAt,
    ),
  },
);
route(
  'kling/kling-4.0-flash',
  'runway-undisclosed',
  'kling_4_flash',
  'https://docs.dev.runwayml.com/guides/models/',
  ['text-to-video', 'image-to-video', 'video-edit'],
  ['720p'],
  durations(3, 20),
  {
    adapter: 'runway',
    pricingSource: {
      url: 'https://docs.dev.runwayml.com/guides/pricing/',
      checkedAt: '2026-11-14',
      note: 'Runway charges 9.4 credits ($0.094)/s without input video, rounded up to whole credits with a 29-credit ($0.29) minimum; linear per-second quoting is omitted.',
    },
  },
);
for (const [operation, suffix] of [
  ['text-to-video', 'text-to-video'],
  ['image-to-video', 'image-to-video'],
  ['reference-to-video', 'reference-to-video'],
  ['video-edit', 'video-to-video'],
] as const) {
  const upstream = `kling/v4/flash/${suffix}`;
  const priced = operation === 'text-to-video' || operation === 'image-to-video';
  routes.push({
    id: `fal-undisclosed/${upstream}`,
    modelId: 'kling/kling-4.0-flash',
    deploymentId: 'fal-undisclosed',
    upstreamModelId: upstream,
    operations: [operation],
    resolutions: ['720p'],
    durations: durations(3, 20),
    fidelity: 'unknown',
    adapter: 'fal',
    status: 'documented',
    rates: priced
      ? [
          {
            operation,
            resolution: '720p',
            unit: 'output-second' as const,
            usdMicros: 94_000,
            note: 'Published fal Kling v4 Flash output-second list estimate without video input.',
          },
        ]
      : [],
    pricingSource: {
      url: `https://fal.ai/models/${upstream}`,
      checkedAt: '2026-11-14',
      note: priced
        ? 'Exact fal Kling v4 Flash 720p output-second list estimate ($0.094/s) without video input.'
        : 'Video-reference and video-to-video operations carry input-duration billing and use bounded managed reservations.',
    },
    source: source(
      `https://fal.ai/models/${upstream}/api`,
      'Explicit fal Kling v4 Flash queue endpoint schema checked; not live-verified.',
    ),
  });
}
// Official Alibaba Cloud Model Studio HappyHorse 1.1 routes across the five explicitly documented regions (cn-hongkong is not listed).
for (const region of regionalDefinitions.filter((item) => item.code !== 'cn-hongkong')) {
  const isSingapore = region.code === 'ap-southeast-1';
  const verified = ['ap-southeast-1', 'ap-northeast-1', 'us-east-1'].includes(region.code);
  const rates: Rate[] = [
    {
      resolution: '480p',
      unit: 'output-second',
      usdMicros: isSingapore ? 70_000 : 61_885,
      note: isSingapore
        ? 'Singapore International list rate ($0.07/sec); input images unbilled.'
        : 'CNY 0.45/sec list rate ($0.0618845/sec rounded up to $0.061885/sec); input images unbilled.',
    },
    {
      resolution: '720p',
      unit: 'output-second',
      usdMicros: isSingapore ? 140_000 : 123_769,
      note: isSingapore
        ? 'Singapore International list rate ($0.14/sec); input images unbilled.'
        : 'CNY 0.90/sec list rate ($0.123769/sec); input images unbilled.',
    },
    {
      resolution: '1080p',
      unit: 'output-second',
      usdMicros: isSingapore ? 180_000 : 165_026,
      note: isSingapore
        ? 'Singapore International list rate ($0.18/sec); input images unbilled.'
        : 'CNY 1.20/sec list rate ($0.165026/sec); input images unbilled.',
    },
  ];
  route(
    'alibaba/happy-horse-1.1',
    `alibaba-model-studio-${region.code}`,
    'happyhorse-1.1',
    'https://www.alibabacloud.com/help/en/model-studio/happyhorse-api-reference/',
    [...genVideoOps],
    ['480p', '720p', '1080p'],
    durations(3, 15),
    {
      adapter: 'alibaba',
      status: verified ? 'live-verified' : 'documented',
      ...(verified && {
        liveVerification: {
          checkedAt: '2026-11-27',
          operation: 'text-to-video',
          resolution: '480p',
          duration: 3,
        },
      }),
      upstreamEndpoints: {
        'text-to-video': 'happyhorse-1.1-t2v',
        'image-to-video': 'happyhorse-1.1-i2v',
        'reference-to-video': 'happyhorse-1.1-r2v',
      },
      rates,
      pricingSource: source(
        'https://www.alibabacloud.com/help/en/model-studio/model-pricing',
        verified
          ? `Official Alibaba Cloud Model Studio ${region.name} HappyHorse 1.1 output-second list tariff (input images unbilled). Hosted live verification covered 480p 3s text-to-video.`
          : `Official Alibaba Cloud Model Studio ${region.name} HappyHorse 1.1 output-second list tariff (input images unbilled). Live account access and settled billing remain unverified.`,
        officialCheckedAt,
      ),
      source: source(
        'https://www.alibabacloud.com/help/en/model-studio/happyhorse-api-reference/',
        verified
          ? `Official Alibaba Cloud Model Studio ${region.name} offering (happyhorse-1.1-t2v, happyhorse-1.1-i2v, happyhorse-1.1-r2v). Hosted live-verified on 2026-11-27 for 480p 3s text-to-video; other operations, resolutions and durations remain documented.`
          : `Official Alibaba Cloud Model Studio ${region.name} offering (happyhorse-1.1-t2v, happyhorse-1.1-i2v, happyhorse-1.1-r2v). Direct HappyHorse adapter checked against docs; not live-verified.`,
        officialCheckedAt,
      ),
    },
  );
}
for (const operation of ['text-to-video', 'image-to-video', 'reference-to-video'] as const) {
  const upstream = `alibaba/happy-horse/v1.1/${operation}`;
  const priced = operation !== 'reference-to-video';
  routes.push({
    id: `fal-undisclosed/${upstream}`,
    modelId: 'alibaba/happy-horse-1.1',
    deploymentId: 'fal-undisclosed',
    upstreamModelId: upstream,
    operations: [operation],
    resolutions: ['720p', '1080p'],
    durations: durations(3, 15),
    fidelity: 'unknown',
    adapter: 'fal',
    status: 'documented',
    rates: priced
      ? ['720p', '1080p'].map((resolution) => ({
          operation,
          resolution,
          unit: 'output-second' as const,
          usdMicros: resolution === '1080p' ? 180_000 : 140_000,
          note: 'Published fal HappyHorse 1.1 output-second list estimate ($0.14/s at 720p, $0.18/s at 1080p).',
        }))
      : [],
    pricingSource: {
      url: `https://fal.ai/models/${upstream}`,
      checkedAt: pricingAuditDate,
      note: priced
        ? 'Exact fal HappyHorse 1.1 output-second list estimate ($0.14/s at 720p, $0.18/s at 1080p).'
        : 'Reference-to-video uses bounded managed reservations based on published output-second rates ($0.14/s at 720p, $0.18/s at 1080p).',
    },
    source: source(
      `https://fal.ai/models/${upstream}/api`,
      'Explicit fal HappyHorse 1.1 queue endpoint schema checked; not live-verified.',
    ),
  });
}

// Official Alibaba Cloud Model Studio HappyWan and HappyWan Prime routes across Singapore and Virginia Model Studio deployments.
const supportedAlibabaHappyWanRegions = new Set(['ap-southeast-1', 'us-east-1']);
const liveVerifiedAlibabaHappyWanRegions = new Set(['ap-southeast-1', 'us-east-1']);
const happyWanVerifiedAt = '2026-12-08';
for (const region of regionalDefinitions.filter((item) =>
  supportedAlibabaHappyWanRegions.has(item.code),
)) {
  const isVerifiedAlibabaHappyWan = liveVerifiedAlibabaHappyWanRegions.has(region.code);
  for (const prime of [false, true]) {
    const modelId = prime ? 'alibaba/happy-wan-prime' : 'alibaba/happy-wan';
    const upstreamModelId = prime ? 'happywan-prime' : 'happywan';
    const isSingapore = region.code === 'ap-southeast-1';
    const prices = prime
      ? isSingapore
        ? [68_000, 140_000, 280_000]
        : [63_600, 127_199, 254_399]
      : isSingapore
        ? [50_000, 100_000, 200_000]
        : [41_256, 82_513, 165_025];
    const rates: Rate[] = ['480p', '720p', '1080p'].flatMap((resolution, index) =>
      (['text-to-video', 'image-to-video'] satisfies Operation[]).map((operation) => ({
        resolution,
        operation,
        unit: 'output-second' as const,
        usdMicros: prices[index]!,
        note: prime
          ? 'Published output-second list tariff, excluding promotions. Input video seconds incur a separate per-second charge and remain unquoted for managed reference/edit/extend requests.'
          : 'Published output-second list tariff, excluding promotions. Input video seconds incur a matching per-second charge and remain unquoted for managed reference/edit/extend requests.',
      })),
    );
    route(
      modelId,
      `alibaba-model-studio-${region.code}`,
      upstreamModelId,
      happyWanGuide,
      [...videoOps],
      ['480p', '720p', '1080p'],
      durations(2, 45),
      {
        adapter: 'alibaba',
        status: isVerifiedAlibabaHappyWan ? 'live-verified' : 'documented',
        ...(isVerifiedAlibabaHappyWan
          ? {
              liveVerification: {
                checkedAt: happyWanVerifiedAt,
                operation: 'text-to-video' as const,
                resolution: '480p',
                duration: 2,
              },
            }
          : {}),
        operationCapabilities: {
          'video-edit': {
            durations: [],
          },
        },
        rates,
        pricingSource: source(
          prime ? happyWanPrime : happyWanStandard,
          isVerifiedAlibabaHappyWan
            ? `Official Alibaba Cloud Model Studio ${region.name} ${prime ? 'HappyWan Prime' : 'HappyWan'} output-second list tariff (excluding promotions; input videos billed separately per second). Hosted 480p 2s text-to-video delivery-verified settlement checked on ${happyWanVerifiedAt}; supplier invoice remains tracked separately.`
            : `Official Alibaba Cloud Model Studio ${region.name} ${prime ? 'HappyWan Prime' : 'HappyWan'} output-second list tariff (excluding promotions; input videos billed separately per second). Live account access and settled billing remain unverified.`,
          isVerifiedAlibabaHappyWan ? happyWanVerifiedAt : happyWanCheckedAt,
        ),
        source: source(
          happyWanGuide,
          isVerifiedAlibabaHappyWan
            ? `Official Alibaba Cloud Model Studio ${region.name} ${upstreamModelId} offering; hosted live-verified on ${happyWanVerifiedAt} for 480p 2s 16:9 native-audio text-to-video; image-to-video, reference-to-video, video-edit, video-extend, and other resolutions/durations remain documented.`
            : `Official Alibaba Cloud Model Studio ${region.name} ${upstreamModelId} offering across text-to-video, image-to-video, reference-to-video, video-edit, and video-extend. Direct HappyWan adapter checked against docs; not live-verified.`,
          isVerifiedAlibabaHappyWan ? happyWanVerifiedAt : happyWanCheckedAt,
        ),
      },
    );
  }
}

// Documented and executable fal.ai Happy Wan routes (standard variant only; fal has not published HappyWan Prime).
for (const [operation, suffix] of [
  ['text-to-video', 'text-to-video'],
  ['image-to-video', 'image-to-video'],
  ['reference-to-video', 'reference-to-video'],
  ['video-edit', 'edit-video'],
  ['video-extend', 'extend-video'],
] as const) {
  const upstream = `alibaba/happy-wan/${suffix}`;
  const priced = operation === 'text-to-video' || operation === 'image-to-video';
  const isVerifiedFalHappyWan = operation === 'text-to-video';
  routes.push({
    id: `fal-undisclosed/${upstream}`,
    modelId: 'alibaba/happy-wan',
    deploymentId: 'fal-undisclosed',
    upstreamModelId: upstream,
    providerModelName: 'Happy Wan',
    operations: [operation],
    resolutions: ['480p', '720p', '1080p'],
    durations: operation === 'video-edit' ? [] : durations(2, 45),
    fidelity: 'unknown',
    adapter: 'fal',
    status: isVerifiedFalHappyWan ? 'live-verified' : 'documented',
    ...(isVerifiedFalHappyWan
      ? {
          liveVerification: {
            checkedAt: happyWanVerifiedAt,
            operation: 'text-to-video' as const,
            resolution: '480p',
            duration: 2,
          },
        }
      : {}),
    rates: priced
      ? (
          [
            ['480p', 50_000],
            ['720p', 100_000],
            ['1080p', 200_000],
          ] as const
        ).map(([resolution, usdMicros]) => ({
          operation,
          resolution,
          unit: 'output-second' as const,
          usdMicros,
          note: 'Published fal Happy Wan output-second list estimate ($0.05/$0.10/$0.20 per second; audio and input frames unbilled).',
        }))
      : [],
    pricingSource: {
      url: `https://fal.ai/models/${upstream}`,
      checkedAt: isVerifiedFalHappyWan ? happyWanVerifiedAt : happyWanCheckedAt,
      note: isVerifiedFalHappyWan
        ? `Exact fal Happy Wan output-second list rate ($0.05/$0.10/$0.20 per second at 480p/720p/1080p); hosted 480p 2s text-to-video auto-settled at $0.10 via fal billing API on ${happyWanVerifiedAt}.`
        : priced
          ? 'Exact fal Happy Wan output-second list estimate ($0.05/$0.10/$0.20 per second at 480p/720p/1080p); audio and input frames incur no extra charge.'
          : 'Input/source/reference video duration is billed additionally at the output-resolution rate ($0.05/$0.10/$0.20 per second) and is not quoted by a flat output-second formula.',
    },
    source: source(
      `https://fal.ai/models/${upstream}/api`,
      isVerifiedFalHappyWan
        ? `Explicit fal Happy Wan queue endpoint; hosted live-verified on ${happyWanVerifiedAt} for 480p 2s 16:9 native-audio text-to-video (auto-settled at $0.10 via fal billing API); image-to-video, reference-to-video, video-edit, video-extend, and other resolutions/durations remain documented.`
        : 'Explicit fal Happy Wan queue endpoint OpenAPI schema checked; requires a non-empty prompt (up to 25,000 chars) and does not expose watermark; not live-verified.',
      isVerifiedFalHappyWan ? happyWanVerifiedAt : happyWanCheckedAt,
    ),
  });
}

// Documented and executable Pika API routes for both HappyWan and HappyWan Prime across all five video operations.
for (const [modelId, prefix, prices, inputPrices] of [
  ['alibaba/happy-wan', 'alibaba/happywan', [50_000, 100_000, 200_000], '$0.05/$0.10/$0.20'],
  [
    'alibaba/happy-wan-prime',
    'alibaba/happywan-prime',
    [68_000, 140_000, 280_000],
    '$0.0408/$0.084/$0.168',
  ],
] as const) {
  for (const [operation, suffix] of [
    ['text-to-video', 'text-to-video'],
    ['image-to-video', 'image-to-video'],
    ['reference-to-video', 'reference-to-video'],
    ['video-edit', 'video-to-video'],
    ['video-extend', 'video-extension'],
  ] as const) {
    const upstream = `${prefix}/${suffix}`;
    const priced = operation === 'text-to-video' || operation === 'image-to-video';
    const isVerifiedPikaHappyWan = operation === 'text-to-video';
    const isPrime = modelId === 'alibaba/happy-wan-prime';
    const pikaVerifiedAt = isPrime ? nanoBanana3CheckedAt : happyWanVerifiedAt;
    const pikaSettledExample = isPrime ? '$0.136' : '$0.10';
    routes.push({
      id: `pika-undisclosed/${upstream}`,
      modelId,
      deploymentId: 'pika-undisclosed',
      upstreamModelId: upstream,
      operations: [operation],
      resolutions: ['480p', '720p', '1080p'],
      durations: operation === 'video-edit' ? [] : durations(2, 45),
      fidelity: 'unknown',
      adapter: 'pika',
      status: isVerifiedPikaHappyWan ? 'live-verified' : 'documented',
      ...(isVerifiedPikaHappyWan
        ? {
            liveVerification: {
              checkedAt: pikaVerifiedAt,
              operation: 'text-to-video' as const,
              resolution: '480p',
              duration: 2,
            },
          }
        : {}),
      rates: priced
        ? (['480p', '720p', '1080p'] as const).map((resolution, index) => ({
            operation,
            resolution,
            unit: 'output-second' as const,
            usdMicros: prices[index]!,
            note: 'Published Pika output-second list rate; only successful generations are charged.',
          }))
        : [],
      pricingSource: {
        url: `https://dev.pika.art/models/${upstream}`,
        checkedAt: isVerifiedPikaHappyWan ? pikaVerifiedAt : happyWanCheckedAt,
        note: isVerifiedPikaHappyWan
          ? `Published Pika output-second list tariff; hosted 480p 2s text-to-video auto-settled at ${pikaSettledExample} via Pika provider billing on ${pikaVerifiedAt}.`
          : priced
            ? 'Published Pika output-second list tariff verified from live model documentation.'
            : `Input/source/reference video seconds incur additional per-second billing (${inputPrices} at 480p/720p/1080p) and are not quoted by a flat output-second formula.`,
      },
      source: source(
        `https://dev.pika.art/models/${upstream}/api`,
        isVerifiedPikaHappyWan
          ? `Explicit Pika HappyWan endpoint; hosted live-verified on ${pikaVerifiedAt} for 480p 2s 16:9 native-audio text-to-video (auto-settled at ${pikaSettledExample} via Pika billing); image-to-video, reference-to-video, video-edit, video-extend, and other resolutions/durations remain documented.`
          : 'Explicit Pika HappyWan endpoint schema and published tariff checked; requires a non-empty prompt (up to 20,000 chars); not live-verified.',
        isVerifiedPikaHappyWan ? pikaVerifiedAt : happyWanCheckedAt,
      ),
    });
  }
}

// Singapore ModelArk endpoints are independently qualified, separate from unqualified regional listings.
for (const [modelId, upstream, minimumDuration, maximumDuration, resolutions, operations] of [
  [
    'bytedance/seedance-2.6',
    'dreamina-seedance-2-6-261215',
    4,
    30,
    ['720p', '1080p', '4K'],
    ['text-to-video', 'image-to-video', 'reference-to-video', 'video-edit', 'video-extend'],
  ],
  [
    'bytedance/seedance-2.5',
    'dreamina-seedance-2-5-260628',
    4,
    30,
    ['480p', '720p', '1080p'],
    ['text-to-video', 'image-to-video', 'reference-to-video'],
  ],
  [
    'bytedance/seedance-2.5-flash',
    'dreamina-seedance-2-5-flash-261115',
    4,
    30,
    ['480p', '720p'],
    ['text-to-video', 'image-to-video', 'reference-to-video'],
  ],
  [
    'bytedance/seedance-2.0',
    'dreamina-seedance-2-0-260128',
    4,
    15,
    ['480p', '720p', '1080p', '4K'],
    ['text-to-video', 'image-to-video', 'reference-to-video'],
  ],
  [
    'bytedance/seedance-2.0-fast',
    'dreamina-seedance-2-0-fast-260128',
    4,
    15,
    ['480p', '720p'],
    ['text-to-video', 'image-to-video', 'reference-to-video'],
  ],
  [
    'bytedance/seedance-2.0-mini',
    'dreamina-seedance-2-0-mini-260615',
    4,
    15,
    ['480p', '720p'],
    ['text-to-video', 'image-to-video', 'reference-to-video'],
  ],
  [
    'bytedance/seedance-1.0-pro',
    'seedance-1-0-pro-250528',
    2,
    12,
    ['480p', '720p', '1080p'],
    ['text-to-video', 'image-to-video'],
  ],
  [
    'bytedance/seedance-1.0-pro-fast',
    'seedance-1-0-pro-fast-251015',
    2,
    12,
    ['480p', '720p', '1080p'],
    ['text-to-video', 'image-to-video'],
  ],
] as const) {
  const checkedOn =
    modelId === 'bytedance/seedance-2.6'
      ? seedance26CheckedAt
      : modelId === 'bytedance/seedance-2.5-flash'
        ? flashCheckedAt
        : checkedAt;
  route(
    modelId,
    'byteplus-modelark-ap-southeast-1',
    upstream,
    'https://docs.byteplus.com/en/docs/modelark/create-video-generation-task-api',
    [...operations],
    [...resolutions],
    durations(minimumDuration, maximumDuration),
    {
      adapter: 'byteplus',
      ...(modelId === 'bytedance/seedance-2.6'
        ? {
            status: 'live-verified' as const,
            liveVerification: {
              checkedAt: '2026-12-19',
              operation: 'text-to-video' as const,
              resolution: '720p',
              duration: 4,
            },
            operationCapabilities: {
              'video-edit': { durations: [] },
            },
          }
        : {}),
      ...(checkedOn !== checkedAt
        ? {
            pricingSource: unknownPrice(
              'https://docs.byteplus.com/en/docs/modelark/model-pricing',
              checkedOn,
            ),
            source: source(
              'https://docs.byteplus.com/en/docs/modelark/create-video-generation-task-api',
              modelId === 'bytedance/seedance-2.6'
                ? 'Official BytePlus ModelArk Singapore Seedance 2.6 API (dreamina-seedance-2-6-261215); live-verified on 2026-12-19 at 720p (16:9, native audio, watermark: false) across all 5 operations — text-to-video (4s smoke settled at $1.021410 + 25s showcase), image-to-video (15s first+last frame), reference-to-video (20s, 3 image refs), video-edit (4s), and video-extend (12s); 1080p/4K and other durations remain documented.'
                : undefined,
              modelId === 'bytedance/seedance-2.6' ? '2026-12-19' : checkedOn,
            ),
          }
        : {}),
    },
  );
}

// Executable fal Seedance 2.6 endpoints (text-to-video, image-to-video, and reference/edit/extend via reference-to-video).
for (const [slug, ops, endpointNote] of [
  [
    'text-to-video',
    ['text-to-video'] as Operation[],
    'fal Seedance 2.6 text-to-video endpoint (720p/1080p/4K, 4–30s or auto, native audio, codec, bitrateMode); documented OpenAPI schema verified, not live-verified.',
  ],
  [
    'image-to-video',
    ['image-to-video'] as Operation[],
    'fal Seedance 2.6 image-to-video endpoint (firstFrame + optional lastFrame, source ratio, 720p/1080p/4K, 4–30s or auto, codec, bitrateMode); documented OpenAPI schema verified, not live-verified.',
  ],
  [
    'reference-to-video',
    ['reference-to-video', 'video-edit', 'video-extend'] as Operation[],
    'fal Seedance 2.6 reference-to-video endpoint supporting task="reference", task="editing" (video-edit, auto duration & ratio), and task="extension" (video-extend, auto ratio), up to 30 images / 10 videos / 10 audio clips (50 combined), seed, codec, bitrateMode; documented OpenAPI schema verified, not live-verified.',
  ],
] as const) {
  const upstream = `bytedance/seedance-2.6/${slug}`;
  routes.push({
    id: `fal-undisclosed/${upstream}`,
    modelId: 'bytedance/seedance-2.6',
    deploymentId: 'fal-undisclosed',
    upstreamModelId: upstream,
    operations: [...ops],
    resolutions: ['720p', '1080p', '4K'],
    durations: durations(4, 30),
    ...(slug === 'reference-to-video'
      ? {
          operationCapabilities: {
            'video-edit': { durations: [] },
          },
        }
      : {}),
    fidelity: 'unknown',
    adapter: 'fal',
    status: 'documented',
    rates: [],
    pricingSource: source(
      `https://fal.ai/models/${upstream}`,
      'Token-based video billing at $0.0234/1K tokens (720p), $0.0256/1K (1080p), and $0.0104/1K (4K); with video input: $0.0140/1K (720p), $0.0154/1K (1080p), and $0.0064/1K (4K).',
      pricingAuditDate,
    ),
    source: source(`https://fal.ai/models/${upstream}/api`, endpointNote, seedance26CheckedAt),
  });
}

// Exact fal endpoints are distinct routes; standard, fast, first-frame and reference input are never substituted.
for (const [modelId, prefix, minimumDuration, maximumDuration, resolutions, operations] of [
  [
    'bytedance/seedance-2.5',
    'bytedance/seedance-2.5',
    4,
    30,
    ['480p', '720p', '1080p'],
    ['text-to-video', 'image-to-video', 'reference-to-video'],
  ],
  [
    'bytedance/seedance-2.5-flash',
    'bytedance/seedance-2.5/flash',
    4,
    30,
    ['480p', '720p'],
    ['text-to-video', 'image-to-video', 'reference-to-video'],
  ],
  [
    'bytedance/seedance-2.0',
    'bytedance/seedance-2.0',
    4,
    15,
    ['480p', '720p', '1080p', '4K'],
    ['text-to-video', 'image-to-video', 'reference-to-video'],
  ],
  [
    'bytedance/seedance-2.0-fast',
    'bytedance/seedance-2.0/fast',
    4,
    15,
    ['480p', '720p'],
    ['text-to-video', 'image-to-video', 'reference-to-video'],
  ],
  [
    'bytedance/seedance-2.0-mini',
    'bytedance/seedance-2.0/mini',
    4,
    15,
    ['480p', '720p'],
    ['text-to-video', 'image-to-video', 'reference-to-video'],
  ],
  [
    'bytedance/seedance-1.0-pro',
    'fal-ai/bytedance/seedance/v1/pro',
    2,
    12,
    ['480p', '720p', '1080p'],
    ['text-to-video', 'image-to-video'],
  ],
  [
    'bytedance/seedance-1.0-pro-fast',
    'fal-ai/bytedance/seedance/v1/pro/fast',
    2,
    12,
    ['480p', '720p', '1080p'],
    ['text-to-video', 'image-to-video'],
  ],
] as const) {
  const falCheckedOn = modelId === 'bytedance/seedance-2.5-flash' ? flashCheckedAt : checkedAt;
  for (const operation of operations) {
    const upstream = `${prefix}/${operation}`;
    routes.push({
      id: `fal-undisclosed/${upstream}`,
      modelId,
      deploymentId: 'fal-undisclosed',
      upstreamModelId: upstream,
      operations: [operation],
      resolutions: [...resolutions],
      durations: durations(minimumDuration, maximumDuration),
      fidelity: 'unknown',
      adapter: 'fal',
      status: 'documented',
      rates: [],
      pricingSource: source(
        `https://fal.ai/models/${upstream}`,
        'Token-based video billing depends on exact frame dimensions and input/output duration. Approximate per-second marketing figures have not been converted into a flat rate.',
        falCheckedOn,
      ),
      source: source(
        `https://fal.ai/models/${upstream}/api`,
        'Explicit endpoint schema checked; not live-verified. Canonical reference roles and media types are validated per operation; unsupported options are rejected before submission.',
        falCheckedOn,
      ),
    });
  }
}

for (const [modelId, prefix, prices] of [
  ['alibaba/wan-3.0', 'alibaba/wan-3.0', [50_000, 100_000, 200_000]],
  ['alibaba/wan-3.0-prime', 'alibaba/wan-3.0-prime', [68_000, 140_000, 280_000]],
] as const) {
  for (const operation of ['text-to-video', 'image-to-video', 'reference-to-video'] as const) {
    const upstream = `${prefix}/${operation}`;
    const priced = operation !== 'reference-to-video';
    routes.push({
      id: `fal-undisclosed/${upstream}`,
      modelId,
      deploymentId: 'fal-undisclosed',
      upstreamModelId: upstream,
      operations: [operation],
      resolutions: ['480p', '720p', '1080p'],
      durations: durations(2, 30),
      fidelity: 'unknown',
      adapter: 'fal',
      status: 'documented',
      rates: priced
        ? ['480p', '720p', '1080p'].map((resolution, index) => ({
            operation,
            resolution,
            unit: 'output-second' as const,
            usdMicros: prices[index]!,
            note: 'Published fal output-second list estimate. Provider marks Wan 3.0 pricing subject to change; settled charges are reconciled separately.',
          }))
        : [],
      pricingSource: {
        url: `https://fal.ai/models/${upstream}`,
        checkedAt: '2026-11-13',
        note: priced
          ? 'Exact fal Wan 3.0 output-second list estimate without video-reference inputs.'
          : 'Reference-to-video video-input duration billing is not quoted by a flat output-second formula.',
      },
      source: source(
        `https://fal.ai/models/${upstream}/api`,
        'Explicit fal Wan 3.0 queue endpoint schema checked; not live-verified.',
      ),
    });
  }
}

deployments.push({
  id: 'fal-seedance-us-account-enabled',
  providerId: 'fal',
  name: 'Seedance 2.0 · US-hosted · Account-enabled',
  endpointRegion: 'undisclosed',
  scope: 'regional',
  processingRegions: ['US'],
  storageRegions: null,
  endpointTemplate: 'https://queue.fal.run/{upstreamModelId}',
  credentialEnv: 'FAL_SEEDANCE_US_KEY',
  source: source(
    'https://fal.ai/seedance-2.0-us-hosting',
    'US inference hosting is documented for approved US-company accounts. Execution requires a dedicated account-enabled US credential (FAL_SEEDANCE_US_KEY or deployment-scoped BYOK); an ordinary FAL_KEY is never used.',
  ),
});
route(
  'bytedance/seedance-2.0',
  'fal-seedance-us-account-enabled',
  'bytedance/seedance-2.0/us/text-to-video',
  'https://fal.ai/seedance-2.0-us-hosting',
  [...genVideoOps],
  ['480p', '720p'],
  durations(4, 15),
  {
    adapter: 'fal',
    upstreamEndpoints: {
      'text-to-video': 'bytedance/seedance-2.0/us/text-to-video',
      'image-to-video': 'bytedance/seedance-2.0/us/image-to-video',
      'reference-to-video': 'bytedance/seedance-2.0/us/reference-to-video',
    },
    pricingSource: source(
      'https://fal.ai/models/bytedance/seedance-2.0/us/text-to-video',
      'US-hosted token tariff ($0.014 per 1,000 video tokens at 480p/720p, $0.0154 at 1080p, $0.008 at 4K); requires approved US-company account onboarding.',
      pricingAuditDate,
    ),
  },
);

const h3 = 'https://platform.minimax.io/docs/api-reference/video-generation-v2-create';
for (const [slug, upstream, resolutions, prices, minimum] of [
  ['h3', 'MiniMax-H3', ['768p', '2K'], [80_000, 130_000], 4],
  ['h3-highspeed', 'MiniMax-H3-Highspeed', ['480p', '768p'], [40_000, 60_000], 4],
  ['h3-lite', 'MiniMax-H3-Lite', ['480p', '768p'], [25_000, 40_000], 4],
  ['h3-max', 'MiniMax-H3-Max', ['480p', '768p'], [50_000, 80_000], 5],
] as const) {
  route(
    `minimax/${slug}`,
    'minimax-undisclosed',
    upstream,
    h3,
    ['text-to-video', 'image-to-video', 'reference-to-video'],
    [...resolutions],
    durations(minimum, 15),
    {
      adapter: 'minimax',
      rates: resolutions.map((resolution, index) => ({
        operation: 'text-to-video' as const,
        resolution,
        unit: 'output-second' as const,
        usdMicros: prices[index]!,
        note: 'Native MiniMax text-only output list estimate, with no input media or prompt-expansion mode beyond the reviewed adapter default/disabled setting. Image/video/reference, Context-IR and regeneration charges are not included. Requested-duration pricing is an estimate, not settled billing or a provider charge ceiling.',
      })),
      pricingSource: {
        url: 'https://platform.minimax.io/docs/pricing/overview#video',
        checkedAt: '2026-11-03',
        note: 'Exact native H3 variant and resolution, text-to-video output seconds only. No media-input formula, separate regional tariff, actual task charge or account entitlement is inferred.',
      },
      ...(slug === 'h3-max' ? { providerModelName: 'MiniMax H3 Max' } : {}),
    },
  );
}
route(
  'minimax/h3-max',
  'fal-undisclosed',
  'minimax/h3-max/text-to-video',
  'https://fal.ai/models/minimax/h3-max/text-to-video',
  ['text-to-video'],
  ['480p', '768p', '1080p'],
  durations(5, 15),
  // Route IDs identify persisted provider attempts; regrouping the model must not rename them.
  {
    id: 'fal-undisclosed/fal-h3-max',
    adapter: 'fal',
    providerModelName: 'H3 Max',
    rates: ['480p', '768p', '1080p'].map((resolution, index) => ({
      operation: 'text-to-video' as const,
      resolution,
      unit: 'output-second' as const,
      usdMicros: [50_000, 80_000, 160_000][index]!,
      note: 'Standard list estimate for text-only generation with prompt expansion disabled. Actual output may run about 0.7 seconds longer than requested. This estimate is not settled billing or a provider charge ceiling.',
    })),
    pricingSource: {
      url: 'https://fal.ai/models/minimax/h3-max/text-to-video',
      checkedAt: pricingAuditDate,
      note: 'Exact fal H3 Max text-to-video endpoint: standard output-second rates, excluding promotional discounts. Qualified only without media inputs and with prompt expansion disabled. No reference/edit pricing, regional access, actual duration or settled charge is established.',
    },
  },
);
route(
  'fal/h3-max-turbo',
  'fal-undisclosed',
  'minimax/h3-max-turbo/text-to-video',
  'https://fal.ai/models/minimax/h3-max-turbo/text-to-video',
  ['text-to-video'],
  ['480p', '768p', '1080p'],
  durations(5, 15),
  {
    adapter: 'fal',
    rates: ['480p', '768p', '1080p'].map((resolution, index) => ({
      operation: 'text-to-video' as const,
      resolution,
      unit: 'output-second' as const,
      usdMicros: [25_000, 40_000, 80_000][index]!,
      note: 'Standard list estimate for text-only generation with prompt expansion disabled. Actual output may run about 0.7 seconds longer than requested. This estimate is not settled billing or a provider charge ceiling.',
    })),
    pricingSource: {
      url: 'https://fal.ai/models/minimax/h3-max-turbo/text-to-video',
      checkedAt: pricingAuditDate,
      note: 'Exact H3 Max Turbo text-to-video endpoint: standard output-second rates, excluding promotional discounts. Qualified only without media inputs and with prompt expansion disabled. No reference/edit pricing, regional access, actual duration or settled charge is established.',
    },
  },
);
for (const [modelId, prefix, providerModelName] of [
  ['minimax/h3-max', 'minimax/h3-max', 'H3 Max'],
  ['fal/h3-max-turbo', 'minimax/h3-max-turbo', undefined],
] as const) {
  for (const operation of ['image-to-video', 'reference-to-video'] as const) {
    const upstream = `${prefix}/${operation}`;
    routes.push({
      id: `fal-undisclosed/${upstream}`,
      modelId,
      deploymentId: 'fal-undisclosed',
      upstreamModelId: upstream,
      operations: [operation],
      resolutions: ['480p', '768p', '1080p'],
      durations: durations(5, 15),
      fidelity: 'unknown',
      adapter: 'fal',
      status: 'documented',
      ...(providerModelName ? { providerModelName } : {}),
      rates: [],
      pricingSource: {
        url: `https://fal.ai/models/${upstream}`,
        checkedAt: '2026-11-13',
        note: 'Includes 4,096 shared reference tokens per request; excess reference tokens carry separate per-thousand-token charges covered by bounded managed reservations.',
      },
      source: source(
        `https://fal.ai/models/${upstream}/api`,
        'Explicit fal H3 queue endpoint schema checked; not live-verified.',
      ),
    });
  }
}
for (const operation of ['text-to-video', 'image-to-video', 'reference-to-video'] as const) {
  const upstream = `minimax/h3/${operation}`;
  const priced = operation !== 'reference-to-video';
  routes.push({
    id: `fal-undisclosed/${upstream}`,
    modelId: 'minimax/h3',
    deploymentId: 'fal-undisclosed',
    upstreamModelId: upstream,
    operations: [operation],
    resolutions: ['480p', '768p', '2K', '4K'],
    durations: durations(5, 15),
    fidelity: 'unknown',
    adapter: 'fal',
    status: 'documented',
    rates: priced
      ? ['480p', '768p', '2K', '4K'].map((resolution, index) => ({
          operation,
          resolution,
          unit: 'output-second' as const,
          usdMicros: [50_000, 60_000, 130_000, 160_000][index]!,
          note: 'Published fal MiniMax H3 output-second list estimate with prompt expansion disabled.',
        }))
      : [],
    pricingSource: {
      url: `https://fal.ai/models/${upstream}`,
      checkedAt: '2026-11-13',
      note: priced
        ? 'Exact fal MiniMax H3 output-second list estimate with prompt expansion disabled.'
        : 'Reference-to-video adds per-image charges beyond five reference images, included in bounded managed reservations.',
    },
    source: source(
      `https://fal.ai/models/${upstream}/api`,
      'Explicit fal MiniMax H3 open-weights queue endpoint schema checked; not live-verified.',
    ),
  });
}
route(
  'pika/h3-flex',
  'pika-undisclosed',
  'pika/pika-h3-flex/text-to-video',
  'https://dev.pika.art/models/pika/pika-h3-flex/text-to-video',
  ['text-to-video'],
  ['480p', '768p', '1080p', '2K', '4K'],
  durations(5, 15),
  {
    adapter: 'pika',
    status: 'live-verified',
    liveVerification: {
      checkedAt: '2026-11-27',
      operation: 'text-to-video',
      resolution: '480p',
      duration: 5,
    },
    rates: ['480p', '768p', '1080p', '2K', '4K'].map((resolution, index) => ({
      operation: 'text-to-video' as const,
      resolution,
      unit: 'output-second' as const,
      usdMicros: [10_000, 20_000, 35_000, 40_000, 80_000][index]!,
    })),
    pricingSource: source(
      'https://dev.pika.art/models/pika/pika-h3-flex/text-to-video/pricing',
      'Single video output with rewriting disabled; no audio stems. Above 768p uses upscaling. The settled charge comes from provider billing, not this estimate.',
    ),
    source: source(
      'https://dev.pika.art/models/pika/pika-h3-flex/text-to-video',
      'Official Pika H3 Flex API; hosted live-verified on 2026-11-27 for 480p 5s 16:9 text-to-video with prompt expansion disabled; image-to-video, reference-to-video and other resolutions/durations remain documented.',
      '2026-11-27',
    ),
  },
);
routes.push({
  id: 'pika-undisclosed/pika-h3-flex-reference-to-video',
  modelId: 'pika/h3-flex',
  deploymentId: 'pika-undisclosed',
  upstreamModelId: 'pika/pika-h3-flex/reference-to-video',
  operations: ['reference-to-video'],
  resolutions: ['480p', '768p', '1080p', '2K', '4K'],
  durations: durations(5, 15),
  fidelity: 'unknown',
  adapter: 'pika',
  status: 'documented',
  rates: ['480p', '768p', '1080p', '2K', '4K'].map((resolution, index) => ({
    operation: 'reference-to-video' as const,
    resolution,
    unit: 'output-second' as const,
    usdMicros: [30_000, 60_000, 75_000, 80_000, 100_000][index]!,
  })),
  source: source(
    'https://dev.pika.art/models/pika/pika-h3-flex/reference-to-video/api',
    'Image-reference generation only; no mixed video/audio reference billing in this adapter.',
  ),
  pricingSource: source(
    'https://dev.pika.art/models/pika/pika-h3-flex/reference-to-video/pricing',
    '1–9 reference images, single video output, rewriting disabled. Native 480p/768p; higher tiers use upscaling. No audio stems.',
  ),
});
routes.push({
  id: 'pika-undisclosed/pika-h3-flex-image-to-video',
  modelId: 'pika/h3-flex',
  deploymentId: 'pika-undisclosed',
  upstreamModelId: 'pika/pika-h3-flex/image-to-video',
  operations: ['image-to-video'],
  resolutions: ['480p', '768p', '1080p', '2K', '4K'],
  durations: durations(5, 15),
  fidelity: 'unknown',
  adapter: 'pika',
  status: 'documented',
  rates: ['480p', '768p', '1080p', '2K', '4K'].map((resolution, index) => ({
    operation: 'image-to-video' as const,
    resolution,
    unit: 'output-second' as const,
    usdMicros: [10_000, 20_000, 35_000, 40_000, 80_000][index]!,
  })),
  source: source(
    'https://dev.pika.art/models/pika/pika-h3-flex/image-to-video/api',
    'Explicit Pika H3 Flex image-to-video schema checked; not live-verified.',
  ),
  pricingSource: {
    url: 'https://dev.pika.art/models/pika/pika-h3-flex/image-to-video/pricing',
    checkedAt: '2026-11-14',
    note: 'Single video output with rewriting disabled and no audio stems; above 768p uses upscaling.',
  },
});
route(
  'google/gemini-omni-1.2-flash',
  'google-undisclosed',
  'gemini-omni-1.2-flash',
  'https://aistudio.google.com/docs/models/gemini-omni-flash',
  videoOps,
  ['360p', '720p', '1080p', '4K'],
  durations(3, 15),
  { adapter: 'google' },
);
for (const [operation, suffix, allowedDurations] of [
  ['text-to-video', 'text-to-video', durations(3, 15)],
  ['image-to-video', 'image-to-video', durations(3, 15)],
  ['reference-to-video', 'reference-to-video', durations(3, 15)],
  ['video-edit', 'edit', [] as number[]],
  ['video-extend', 'extend', durations(3, 10)],
] as const) {
  const upstream = `google/gemini-omni-flash/v1.2/${suffix}`;
  routes.push({
    id: `fal-undisclosed/${upstream}`,
    modelId: 'google/gemini-omni-1.2-flash',
    deploymentId: 'fal-undisclosed',
    upstreamModelId: upstream,
    operations: [operation],
    resolutions: ['360p', '720p', '1080p', '4K'],
    durations: [...allowedDurations],
    fidelity: 'unknown',
    adapter: 'fal',
    status: 'documented',
    rates: [],
    pricingSource: {
      url: `https://fal.ai/models/${upstream}`,
      checkedAt: '2026-11-14',
      note:
        operation === 'text-to-video'
          ? 'Output-second rates ($0.0273/$0.0819/$0.1229/$0.2457 per second across 360p/720p/1080p/4K) plus $1.50/1M input tokens; quoted via bounded token reservation.'
          : 'Media input token charges and source-derived duration billing use bounded managed reservations and settle against authoritative usage.',
    },
    source: source(
      `https://fal.ai/models/${upstream}/api`,
      'Explicit fal Gemini Omni Flash v1.2 queue endpoint schema checked; not live-verified.',
    ),
  });
}
route(
  'google/gemini-omni-1.2-flash',
  'runway-undisclosed',
  'gemini_omni_flash_1.2',
  'https://docs.dev.runwayml.com/guides/models/',
  videoOps,
  ['360p', '720p', '1080p', '4K'],
  durations(3, 15),
  {
    adapter: 'runway',
    operationCapabilities: {
      'video-edit': { durations: [] },
    },
    pricingSource: source(
      runwayPricingUrl,
      'Published Runway Dev credit tariff ($0.01/credit, 6-credit minimum; +1 credit/image and +1 credit/input video second).',
      recheckedAt,
    ),
    source: source(
      runwayModelsUrl,
      'Documented Runway Dev Gemini Omni 1.2 Flash route with schema-verified adapter translation; live execution remains unverified.',
      recheckedAt,
    ),
  },
);
route(
  'bfl/flux-3-video',
  'bfl-undisclosed',
  'flux-3-video',
  'https://docs.bfl.ai/flux_3/flux3_video',
  ['text-to-video', 'image-to-video', 'video-edit', 'video-extend'],
  ['720p', '1080p', '1440p', '2160p'],
  durations(5, 20),
  {
    adapter: 'bfl',
    status: 'live-verified',
    liveVerification: {
      checkedAt: '2026-11-27',
      operation: 'text-to-video',
      resolution: '720p',
      duration: 5,
    },
    upstreamEndpoints: {
      'text-to-video': 'flux-3-video',
      'image-to-video': 'flux-3-video',
      'video-edit': 'flux-tools/video-edit-v1',
      'video-extend': 'flux-3-video',
    },
    rates: (['text-to-video', 'image-to-video'] as const).flatMap((operation) =>
      (
        [
          ['720p', 150_000],
          ['1080p', 240_000],
          ['1440p', 280_000],
          ['2160p', 410_000],
        ] as const
      ).map(([resolution, usdMicros]) => ({
        operation,
        resolution,
        unit: 'output-second' as const,
        usdMicros,
        note: 'Official BFL FLUX 3 Video t2v/i2v regular rate (1 credit = $0.01 USD).',
      })),
    ),
    operationCapabilities: {
      'video-edit': {
        resolutions: [],
        durations: [],
        source: source(
          'https://docs.bfl.ai/flux_tools/flux_video_edit',
          'Official Black Forest Labs FLUX Video Edit [fast] (/v1/flux-tools/video-edit-v1); preserves source clip length (up to 15s) and downscales sources above 720p to 720p.',
          officialCheckedAt,
        ),
        pricingSource: unknownPrice('https://docs.bfl.ai/quick_start/pricing', officialCheckedAt),
        publishedPricing: publishedPricingFor({
          deploymentId: 'bfl-undisclosed',
          modelId: 'bfl/flux-3-video',
          operations: ['video-edit'],
        }),
      },
      'video-extend': {
        durations: durations(5, 15),
        publishedPricing: publishedPricingFor({
          deploymentId: 'bfl-undisclosed',
          modelId: 'bfl/flux-3-video',
          operations: ['video-extend'],
        }),
      },
    },
    pricingSource: source(
      'https://docs.bfl.ai/quick_start/pricing',
      'Official BFL FLUX 3 Video regular t2v/i2v output-second tariff ($0.15/$0.24/$0.28/$0.41 per sec across 720p/1080p/1440p/2160p; 1 credit = $0.01). Draft, video-edit, and video-extend use bounded managed reservations and settle against reported BFL credits.',
      officialCheckedAt,
    ),
    source: source(
      'https://docs.bfl.ai/flux_3/flux3_video',
      'Official Black Forest Labs FLUX 3 Video API (/v1/flux-3-video plus /v1/flux-tools/video-edit-v1). Regional EU/US FLUX 3 availability is not separately qualified. Hosted live-verified on 2026-11-27 for 720p 5s text-to-video; image-to-video, video-edit, video-extend, and other resolutions/durations remain documented.',
      officialCheckedAt,
    ),
  },
);
for (const [operation, suffix, allowedResolutions, allowedDurations] of [
  ['text-to-video', 'text-to-video', ['720p', '1080p', '1440p', '2160p'], durations(5, 20)],
  ['image-to-video', 'image-to-video', ['720p', '1080p', '1440p', '2160p'], durations(5, 20)],
  ['video-edit', 'edit-video', [] as string[], [] as number[]],
  ['video-extend', 'extend-video', ['720p', '1080p', '1440p', '2160p'], durations(5, 20)],
] as const) {
  const upstream = `blackforestlabs/flux-3/${suffix}`;
  const priced = operation === 'text-to-video' || operation === 'image-to-video';
  routes.push({
    id: `fal-undisclosed/${upstream}`,
    modelId: 'bfl/flux-3-video',
    deploymentId: 'fal-undisclosed',
    upstreamModelId: upstream,
    operations: [operation],
    resolutions: [...allowedResolutions],
    durations: [...allowedDurations],
    fidelity: 'unknown',
    adapter: 'fal',
    status: 'documented',
    rates: priced
      ? ['720p', '1080p', '1440p', '2160p'].map((resolution, index) => ({
          operation,
          resolution,
          unit: 'output-second' as const,
          usdMicros: [170_000, 290_000, 320_000, 470_000][index]!,
          note: 'Published fal FLUX 3 Video regular output-second list estimate.',
        }))
      : [],
    pricingSource: {
      url: `https://fal.ai/models/${upstream}`,
      checkedAt: pricingAuditDate,
      note: priced
        ? 'Regular fal FLUX 3 Video output-second list estimate ($0.17/$0.29/$0.32/$0.47 per second across 720p/1080p/1440p/2160p) for fixed integer durations.'
        : operation === 'video-edit'
          ? 'Source-derived video-edit billing ($0.03/s at 720p) uses bounded managed reservations (tightened when uploaded clips expose verified container duration).'
          : 'Video-extend billing ($0.41/s at 720p, $0.53/s at 1080p) uses bounded managed reservations based on the requested output duration or duration cap (not reduced by source clip duration).',
    },
    source: source(
      `https://fal.ai/models/${upstream}/api`,
      'Explicit fal FLUX 3 Video queue endpoint schema checked; not live-verified.',
    ),
  });
}
for (const operation of ['text-to-video', 'image-to-video'] as const) {
  const upstream = `blackforestlabs/flux-3-max/${operation}`;
  routes.push({
    id: `fal-undisclosed/${upstream}`,
    modelId: 'fal/flux-3-max-video',
    deploymentId: 'fal-undisclosed',
    upstreamModelId: upstream,
    operations: [operation],
    resolutions: ['720p', '1080p', '2K', '4K'],
    durations: durations(5, 20),
    fidelity: 'unknown',
    adapter: 'fal',
    status: 'documented',
    rates: ['720p', '1080p', '2K', '4K'].map((resolution, index) => ({
      operation,
      resolution,
      unit: 'output-second' as const,
      usdMicros: [170_000, 290_000, 400_000, 800_000][index]!,
      note: 'Published fal FLUX 3 Max Video output-second list rate ($0.17/s at 720p, $0.29/s at 1080p, $0.40/s at 2K, $0.80/s at 4K).',
    })),
    pricingSource: {
      url: `https://fal.ai/models/${upstream}`,
      checkedAt: pricingAuditDate,
      note: 'Published fal FLUX 3 Max Video output-second list rates ($0.17/$0.29/$0.40/$0.80 per second across 720p/1080p/2K/4K).',
    },
    source: source(
      `https://fal.ai/models/${upstream}/api`,
      'Explicit fal FLUX 3 Max Video queue endpoint schema checked; not live-verified.',
    ),
  });
}
route(
  'google/gemini-omni-1.1-flash',
  'google-undisclosed',
  'gemini-omni-1.1-flash',
  'https://aistudio.google.com/docs/models/gemini-omni-flash',
  videoOps,
  ['360p', '720p', '1080p', '4K'],
  durations(3, 10),
  { adapter: 'google' },
);
for (const [operation, suffix] of [
  ['text-to-video', 'text-to-video'],
  ['image-to-video', 'image-to-video'],
  ['reference-to-video', 'reference-to-video'],
  ['video-edit', 'edit'],
] as const) {
  const upstream = `google/gemini-omni-flash/v1.1/${suffix}`;
  const priced = operation === 'text-to-video' || operation === 'image-to-video';
  routes.push({
    id: `fal-undisclosed/${upstream}`,
    modelId: 'google/gemini-omni-1.1-flash',
    deploymentId: 'fal-undisclosed',
    upstreamModelId: upstream,
    operations: [operation],
    resolutions: ['360p', '720p', '1080p', '4K'],
    durations: operation === 'video-edit' ? [] : durations(3, 10),
    fidelity: 'unknown',
    adapter: 'fal',
    status: 'documented',
    rates: priced
      ? ['360p', '720p', '1080p', '4K'].map((resolution, index) => ({
          operation,
          resolution,
          unit: 'output-second' as const,
          usdMicros: [30_000, 100_000, 150_000, 300_000][index]!,
          note: 'Published fal Gemini Omni Flash v1.1 output-second list estimate.',
        }))
      : [],
    pricingSource: {
      url: `https://fal.ai/models/${upstream}`,
      checkedAt: '2026-11-13',
      note: priced
        ? 'Exact fal Gemini Omni Flash v1.1 output-second list estimate without reference or source-video inputs.'
        : 'Reference and source-derived edit duration billing uses bounded managed reservations.',
    },
    source: source(
      `https://fal.ai/models/${upstream}/api`,
      'Explicit fal Gemini Omni Flash v1.1 queue endpoint schema checked; not live-verified.',
    ),
  });
}
route(
  'xai/grok-imagine-video-1.5',
  'xai-undisclosed',
  'grok-imagine-video-1.5',
  'https://docs.x.ai/developers/model-capabilities/video/overview',
  ['text-to-video', 'image-to-video', 'reference-to-video'],
  ['480p', '720p', '1080p'],
  durations(1, 15),
  {
    adapter: 'xai',
    rates: ['480p', '720p', '1080p'].map((resolution, index) => ({
      operation: 'text-to-video' as const,
      resolution,
      unit: 'output-second' as const,
      usdMicros: [80_000, 140_000, 250_000][index]!,
      note: 'Text-only Grok Imagine Video 1.5 output list estimate. Input frames and reference images add $0.01 each in bounded managed quotes. Settled billing uses valid provider-reported usage ticks when present.',
    })),
    pricingSource: {
      url: 'https://docs.x.ai/developers/pricing#imagine-api',
      checkedAt: '2026-11-03',
      note: 'Exact Video 1.5 text-to-video output-second tariff without input media. Image-to-video and reference-to-video add $0.01 per input image in bounded managed quotes. The global media endpoint does not establish an inference/storage region.',
    },
  },
);
for (const operation of ['text-to-video', 'image-to-video', 'reference-to-video'] as const) {
  const upstream = `xai/grok-imagine-video/v1.5/${operation}`;
  const priced = operation === 'text-to-video';
  const resolutions =
    operation === 'reference-to-video' ? ['480p', '720p'] : ['480p', '720p', '1080p'];
  routes.push({
    id: `fal-undisclosed/${upstream}`,
    modelId: 'xai/grok-imagine-video-1.5',
    deploymentId: 'fal-undisclosed',
    upstreamModelId: upstream,
    operations: [operation],
    resolutions,
    durations: durations(1, operation === 'reference-to-video' ? 10 : 15),
    fidelity: 'unknown',
    adapter: 'fal',
    status: 'documented',
    rates: priced
      ? ['480p', '720p', '1080p'].map((resolution, index) => ({
          operation: 'text-to-video' as const,
          resolution,
          unit: 'output-second' as const,
          usdMicros: [80_000, 140_000, 250_000][index]!,
          note: 'Published fal Grok Imagine Video 1.5 text-to-video output-second list estimate.',
        }))
      : [],
    pricingSource: {
      url: `https://fal.ai/models/${upstream}`,
      checkedAt: '2026-11-13',
      note: priced
        ? 'Exact fal Grok Imagine Video 1.5 text-to-video output-second tariff without input media.'
        : 'Input frames and reference images add $0.01 each, included in bounded managed quotes.',
    },
    source: source(
      `https://fal.ai/models/${upstream}/api`,
      'Explicit fal Grok Imagine Video 1.5 queue endpoint schema checked; not live-verified.',
    ),
  });
}
route(
  'xai/grok-imagine-video-1.5-lite',
  'xai-undisclosed',
  'grok-imagine-video-1.5-lite',
  'https://docs.x.ai/developers/model-capabilities/video/overview',
  ['text-to-video', 'image-to-video'],
  ['480p', '720p', '1080p'],
  durations(1, 15),
  {
    adapter: 'xai',
    rates: ['480p', '720p', '1080p'].map((resolution, index) => ({
      operation: 'text-to-video' as const,
      resolution,
      unit: 'output-second' as const,
      usdMicros: [20_000, 30_000, 140_000][index]!,
      note: 'Text-only Grok Imagine Video 1.5 Lite output list estimate (1080p is upscaled). Input frames add $0.01 each in bounded managed quotes. Settled billing uses valid provider-reported usage ticks when present.',
    })),
    pricingSource: {
      url: 'https://docs.x.ai/developers/pricing#imagine-api',
      checkedAt: '2026-11-03',
      note: 'Exact Video 1.5 Lite text-to-video output-second tariff without input media. Image-to-video adds $0.01 per input image in bounded managed quotes. The global media endpoint does not establish an inference/storage region.',
    },
  },
);
for (const operation of ['text-to-video', 'image-to-video'] as const) {
  const upstream = `xai/grok-imagine-video/v1.5/lite/${operation}`;
  const priced = operation === 'text-to-video';
  routes.push({
    id: `fal-undisclosed/${upstream}`,
    modelId: 'xai/grok-imagine-video-1.5-lite',
    deploymentId: 'fal-undisclosed',
    upstreamModelId: upstream,
    operations: [operation],
    resolutions: ['480p', '720p', '1080p'],
    durations: durations(1, 15),
    fidelity: 'unknown',
    adapter: 'fal',
    status: 'documented',
    rates: priced
      ? ['480p', '720p', '1080p'].map((resolution, index) => ({
          operation: 'text-to-video' as const,
          resolution,
          unit: 'output-second' as const,
          usdMicros: [20_000, 30_000, 140_000][index]!,
          note: 'Published fal Grok Imagine Video 1.5 Lite text-to-video output-second list estimate.',
        }))
      : [],
    pricingSource: {
      url: `https://fal.ai/models/${upstream}`,
      checkedAt: '2026-11-13',
      note: priced
        ? 'Exact fal Grok Imagine Video 1.5 Lite text-to-video output-second tariff without input media.'
        : 'Image-to-video adds $0.01 per input image, included in bounded managed quotes.',
    },
    source: source(
      `https://fal.ai/models/${upstream}/api`,
      'Explicit fal Grok Imagine Video 1.5 Lite queue endpoint schema checked; not live-verified.',
    ),
  });
}
route(
  'xai/grok-imagine-video',
  'xai-undisclosed',
  'grok-imagine-video',
  'https://docs.x.ai/developers/model-capabilities/video/overview',
  ['video-edit', 'video-extend'],
  ['480p', '720p'],
  durations(1, 15),
  {
    adapter: 'xai',
    status: 'live-verified',
    liveVerification: {
      checkedAt: '2026-11-27',
      operation: 'video-edit',
      resolution: '720p',
      duration: 3,
    },
    source: source(
      'https://docs.x.ai/developers/model-capabilities/video/overview',
      'Official xAI Grok Imagine Video edit/extend API (/v1/videos/edits, /v1/videos/extensions). Hosted BYOK live-verified on 2026-11-27 for 720p 3s source-video video-edit; video-extend remains documented and managed quotes use bounded duration reservations.',
      '2026-11-27',
    ),
  },
);
for (const [operation, suffix, minDuration, maxDuration] of [
  ['video-edit', 'edit-video', 1, 8],
  ['video-extend', 'extend-video', 2, 10],
] as const) {
  const upstream = `xai/grok-imagine-video/${suffix}`;
  routes.push({
    id: `fal-undisclosed/${upstream}`,
    modelId: 'xai/grok-imagine-video',
    deploymentId: 'fal-undisclosed',
    upstreamModelId: upstream,
    operations: [operation],
    resolutions: ['480p', '720p'],
    durations: durations(minDuration, maxDuration),
    fidelity: 'unknown',
    adapter: 'fal',
    status: 'documented',
    rates: [],
    pricingSource: {
      url: `https://fal.ai/models/${upstream}`,
      checkedAt: '2026-11-13',
      note: 'Source-video duration incurs $0.01 per input second in addition to output-second rates; managed quotes reserve a conservative bound tightened when sourceVideo duration is known.',
    },
    source: source(
      `https://fal.ai/models/${upstream}/api`,
      'Explicit fal Grok Imagine Video edit/extend queue endpoint schema checked; not live-verified.',
    ),
  });
}

const imageOps: Operation[] = ['text-to-image', 'image-edit'];
for (const suffix of ['2.6-sunburst', '2.6-flare', '2.5-sunburst', '2.5-flare', '2']) {
  const id = `gpt-image-${suffix}`;
  const isVerifiedGptImage2 = suffix === '2';
  route(
    `openai/${id}`,
    'openai-undisclosed',
    id,
    `https://developers.openai.com/api/docs/models/${id}`,
    imageOps,
    ['1K', '2K', '4K'],
    [],
    {
      adapter: 'openai',
      ...(isVerifiedGptImage2
        ? {
            status: 'live-verified' as const,
            liveVerification: {
              checkedAt: '2026-11-19',
              operation: 'text-to-image' as const,
              resolution: '1K',
            },
            source: source(
              `https://developers.openai.com/api/docs/models/${id}`,
              'Official OpenAI Images API; hosted live-verified on 2026-11-19 for 1K low-quality 1:1 PNG text-to-image; image editing, other resolutions and quality tiers remain documented.',
              '2026-11-19',
            ),
          }
        : {}),
    },
  );
}
route(
  'google/nano-banana-3',
  'google-undisclosed',
  'gemini-nano-banana-3',
  'https://ai.google.dev/gemini-api/docs/models/gemini-nano-banana-3',
  ['text-to-image', 'image-edit', 'image-upscale'],
  ['1K', '2K', '4K', '8K'],
  [],
  {
    adapter: 'google',
    status: 'live-verified',
    liveVerification: {
      checkedAt: nanoBanana3CheckedAt,
      operation: 'text-to-image',
      resolution: '1K',
    },
    operationCapabilities: {
      'image-upscale': {
        resolutions: ['2K', '4K', '8K'],
        source: source(
          'https://ai.google.dev/gemini-api/docs/image-generation#direct-upsampling',
          'Direct upsampling via generation_config.image_config.task="upscale" supporting 2K, 4K, and 8K output sizes (1 source image per single-output OpenGen request).',
          nanoBanana3CheckedAt,
        ),
        pricingSource: source(
          'https://ai.google.dev/gemini-api/docs/pricing#gemini-nano-banana-3',
          'Standard Gemini Developer API token pricing ($1.50/1M input, $7.50/1M text/thinking output, $30/1M image output: 2K $0.0504, 4K $0.1134, 8K $0.3402 image-output component). Direct upsampling uses bounded max-token managed reservations.',
          nanoBanana3CheckedAt,
        ),
        publishedPricing: {
          summary:
            'Per 1M tokens: $1.50 input; $7.50 text/thinking output; $30.00 image output (2K $0.0504, 4K $0.1134, 8K $0.3402 image-output component).',
          source: {
            url: 'https://ai.google.dev/gemini-api/docs/pricing#gemini-nano-banana-3',
            checkedAt: nanoBanana3CheckedAt,
          },
          conditions: [
            'Direct upsampling supports 2K (1,680 tokens / $0.0504), 4K (3,780 tokens / $0.1134), and 8K (11,340 tokens / $0.3402) image-output components; input image tokens add cost and upsampling uses bounded max-token managed reservations.',
            'No region-specific tariff or inference/storage residency was verified.',
          ],
          outputRates: [
            {
              operation: 'image-upscale',
              resolution: '2K',
              unit: 'image',
              usdMicros: 50_400,
              approximate: true,
              note: 'Published 2K image-output token equivalent (1,680 tokens at $30/1M); input image tokens add cost.',
            },
            {
              operation: 'image-upscale',
              resolution: '4K',
              unit: 'image',
              usdMicros: 113_400,
              approximate: true,
              note: 'Published 4K image-output token equivalent (3,780 tokens at $30/1M); input image tokens add cost.',
            },
            {
              operation: 'image-upscale',
              resolution: '8K',
              unit: 'image',
              usdMicros: 340_200,
              approximate: true,
              note: 'Published 8K image-output token equivalent (11,340 tokens at $30/1M); input image tokens add cost.',
            },
          ],
        },
      },
    },
    pricingSource: source(
      'https://ai.google.dev/gemini-api/docs/pricing#gemini-nano-banana-3',
      'Standard Gemini Developer API token pricing ($1.50/1M input, $7.50/1M text/thinking output, $30/1M image output: 1K 1,120 / $0.0336, 2K 1,680 / $0.0504, 4K 3,780 / $0.1134, 8K 11,340 / $0.3402). Managed quotes reserve a bounded max-token ceiling across text-to-image, edits, and upsampling and settle exact usage.',
      nanoBanana3CheckedAt,
    ),
    source: source(
      'https://ai.google.dev/gemini-api/docs/models/gemini-nano-banana-3',
      'Official Gemini Interactions API (gemini-nano-banana-3); hosted live-verified on 2026-12-09 for managed 1K 3:2 PNG text-to-image (minimal thinking, token-usage settled); image-edit, direct 2K–8K upsampling, and higher resolutions remain documented.',
      nanoBanana3CheckedAt,
    ),
  },
);
route(
  'google/nano-banana-2.1',
  'google-undisclosed',
  'gemini-nano-banana-2.1',
  'https://ai.google.dev/gemini-api/docs/models/gemini-nano-banana-2.1',
  imageOps,
  ['1K', '2K', '4K'],
  [],
  { adapter: 'google' },
);
route(
  'google/nano-banana-pro',
  'google-undisclosed',
  'gemini-3-pro-image',
  'https://aistudio.google.com/docs/image-generation',
  imageOps,
  ['1K', '2K', '4K'],
  [],
  { adapter: 'google' },
);
route(
  'google/nano-banana-2',
  'google-undisclosed',
  'gemini-3.1-flash-image',
  'https://aistudio.google.com/docs/image-generation',
  imageOps,
  ['0.5K', '1K', '2K', '4K'],
  [],
  { adapter: 'google' },
);
route(
  'google/nano-banana-2-lite',
  'google-undisclosed',
  'gemini-3.1-flash-lite-image',
  'https://aistudio.google.com/docs/image-generation',
  imageOps,
  ['1K'],
  [],
  {
    adapter: 'google',
    status: 'live-verified',
    liveVerification: {
      checkedAt: '2026-11-27',
      operation: 'text-to-image',
      resolution: '1K',
    },
    source: source(
      'https://aistudio.google.com/docs/image-generation',
      'Official Google Interactions API (gemini-3.1-flash-lite-image, JPEG output only); hosted live-verified on 2026-11-27 for 1K 1:1 minimal-thinking JPEG text-to-image (initial smoke hold audited and settled on 2026-11-27 against Google Cloud Billing live SKU data); image editing and other options remain documented.',
      '2026-11-27',
    ),
  },
);
for (const [modelId, upstream] of [
  ['minimax/h3-image', 'MiniMax-H3-Image'],
  ['minimax/h3-image-highspeed', 'MiniMax-H3-Image-Highspeed'],
] as const) {
  const isVerifiedHighspeed = modelId === 'minimax/h3-image-highspeed';
  route(
    modelId,
    'minimax-undisclosed',
    upstream,
    'https://platform.minimax.io/docs/api-reference/image-generation-h3-generations',
    imageOps,
    ['1K', '2K', '4K'],
    [],
    {
      adapter: 'minimax',
      ...(isVerifiedHighspeed
        ? {
            status: 'live-verified' as const,
            liveVerification: {
              checkedAt: '2026-11-27',
              operation: 'text-to-image' as const,
              resolution: '1K',
            },
            source: source(
              'https://platform.minimax.io/docs/api-reference/image-generation-h3-generations',
              'Official MiniMax H3 Image Highspeed API; hosted live-verified on 2026-11-27 for 1K 1:1 PNG text-to-image with prompt expansion disabled; image editing and other resolutions remain documented.',
              '2026-11-27',
            ),
          }
        : {}),
    },
  );
}
route(
  'xai/grok-imagine-image-2.0',
  'xai-undisclosed',
  'grok-imagine-image-2.0',
  'https://docs.x.ai/developers/models/grok-imagine-image-2.0',
  imageOps,
  ['1K', '1.5K', '2K'],
  [],
  {
    adapter: 'xai',
    rates: ['1K', '2K'].map((resolution, index) => ({
      operation: 'text-to-image' as const,
      resolution,
      unit: 'image' as const,
      usdMicros: [40_000, 60_000][index]!,
      note: 'One text-generated Grok Imagine Image 2.0 output at low quality (the adapter default). Auto/medium quality and image editing (+$0.01 per input image) use bounded managed reservations (1.5K is unsupported by the direct xAI adapter). This list estimate is not a settled charge or provider charge ceiling.',
    })),
    pricingSource: {
      url: 'https://docs.x.ai/developers/pricing#imagine-api',
      checkedAt: '2026-11-03',
      note: 'Exact Image 2.0 low-quality 1K/2K text-to-image output tariff, one image without media input; auto/medium quality and image edits (+$0.01/input) use bounded managed quotes settled against xAI usage ticks. The global media endpoint does not establish an inference/storage region.',
    },
  },
);
for (const [modelId, upstream, docUrl, resolutions, prices, pricingNote] of [
  [
    'bytedance/seedream-5.5',
    'dola-seedream-5-5-261028',
    'https://docs.byteplus.com/en/docs/modelark/image-generation-api',
    ['1K', '1.5K', '2K'],
    [20_000, 20_000, 35_000],
    'Single-image text-to-image list tariff: up to 2.60MP $0.02; 2K tier $0.035. Image editing adds $0.008 per input image in bounded managed quotes.',
  ],
  [
    'bytedance/seedream-5.0-pro',
    'dola-seedream-5-0-pro-260628',
    'https://docs.byteplus.com/en/docs/modelark/seedream-5-0-pro',
    ['1K', '1.5K', '2K'],
    [45_000, 45_000, 90_000],
    'Single-image text-to-image list tariff: up to 2.61MP $0.045; higher-resolution 2K tier $0.09. Multi-image inputs (+$0.003/input) and layer decomposition use bounded managed quotes.',
  ],
  [
    'bytedance/seedream-5.0-flash',
    'dola-seedream-5-0-flash-260915',
    'https://docs.byteplus.com/en/docs/modelark/image-generation-api',
    ['1K', '1.5K', '2K'],
    [18_000, 18_000, 18_000],
    'Single-image text-to-image list tariff: flat $0.018 across 1K, 1.5K and 2K.',
  ],
  [
    'bytedance/seedream-5.0-lite',
    'seedream-5-0-lite-260128',
    'https://docs.byteplus.com/en/docs/modelark/image-generation-api',
    ['2K', '3K', '4K'],
    [35_000, 35_000, 35_000],
    'Single-image text-to-image list tariff: flat $0.035 across 2K, 3K and 4K.',
  ],
  [
    'bytedance/seedream-4.5',
    'seedream-4-5-251128',
    'https://docs.byteplus.com/en/docs/modelark/image-generation-api',
    ['2K', '4K'],
    [40_000, 40_000],
    'Single-image text-to-image list tariff: flat $0.04 across 2K and 4K.',
  ],
  [
    'bytedance/seedream-4.0',
    'seedream-4-0-250828',
    'https://docs.byteplus.com/en/docs/modelark/image-generation-api',
    ['1K', '2K', '4K'],
    [30_000, 30_000, 30_000],
    'Single-image text-to-image list tariff: flat $0.03 across 1K, 2K and 4K.',
  ],
] as const) {
  const isVerifiedSeedreamFlash = modelId === 'bytedance/seedream-5.0-flash';
  route(
    modelId,
    'byteplus-modelark-ap-southeast-1',
    upstream,
    docUrl,
    imageOps,
    [...resolutions],
    [],
    {
      adapter: 'byteplus',
      ...(isVerifiedSeedreamFlash
        ? {
            status: 'live-verified' as const,
            liveVerification: {
              checkedAt: '2026-11-27',
              operation: 'text-to-image' as const,
              resolution: '1K',
            },
            source: source(
              docUrl,
              'Official BytePlus ModelArk Singapore API (dola-seedream-5-0-flash-260915); hosted live-verified on 2026-11-27 for 1K 1:1 PNG text-to-image; image editing and other resolutions remain documented.',
              '2026-11-27',
            ),
          }
        : {}),
      pricingSource: source(
        'https://console.byteplus.com/ark/region%3Aap-southeast-1/docs/model-pricing',
        pricingNote,
      ),
      rates: resolutions.map((resolution, index) => ({
        operation: 'text-to-image' as const,
        resolution,
        unit: 'image' as const,
        usdMicros: prices[index]!,
      })),
    },
  );
}
route(
  'bytedance/seedream-5.0-pro',
  'replicate-undisclosed',
  'bytedance/seedream-5-pro',
  'https://replicate.com/bytedance/seedream-5-pro/readme',
  imageOps,
  ['1K', '2K'],
  [],
  {
    adapter: 'replicate',
    status: 'live-verified',
    liveVerification: {
      checkedAt: '2026-11-27',
      operation: 'text-to-image',
      resolution: '1K',
    },
    source: source(
      'https://replicate.com/bytedance/seedream-5-pro/readme',
      'Replicate API (bytedance/seedream-5-pro); hosted BYOK live-verified on 2026-11-27 for 1K 1:1 PNG text-to-image; image editing and 2K remain documented with bounded managed reservations.',
      '2026-11-27',
    ),
  },
);
// Verified fal reseller endpoints preserve the upstream exact model identity.
for (const [modelId, prefix, resolutions, t2iPrices, priceNote] of [
  ['bytedance/seedream-5.0-pro', 'bytedance/seedream/v5/pro', ['1K', '1.5K', '2K'], null, null],
  [
    'bytedance/seedream-5.5',
    'bytedance/seedream/v5.5',
    ['1K', '1.5K', '2K'],
    [30_000, 30_000, 52_500],
    'Exact fal Seedream v5.5 text-to-image list tariff ($0.03 at 1K/1.5K up to 2,601,123 px, $0.0525 at 2K up to 4,624,220 px; custom 4K up to 8,294,400 px is $0.1185). Image editing adds $0.012 per input image per output in bounded managed quotes.',
  ],
  ['bytedance/seedream-5.0-flash', 'bytedance/seedream/v5/flash', ['1K', '1.5K', '2K'], null, null],
  [
    'bytedance/seedream-5.0-lite',
    'bytedance/seedream/v5/lite',
    ['2K', '3K', '4K'],
    [35_000, 35_000, 35_000],
    'Exact fal Seedream v5 Lite text-to-image list tariff ($0.035 per image).',
  ],
  [
    'bytedance/seedream-4.5',
    'fal-ai/bytedance/seedream/v4.5',
    ['2K', '4K'],
    [40_000, 40_000],
    'Exact fal Seedream v4.5 text-to-image list tariff ($0.04 per image).',
  ],
  ['bytedance/seedream-4.0', 'fal-ai/bytedance/seedream/v4', ['1K', '2K', '4K'], null, null],
  ['openai/gpt-image-2.6-flare', 'openai/gpt-image-2.6/flare', ['1K', '2K', '4K'], null, null],
  [
    'openai/gpt-image-2.6-sunburst',
    'openai/gpt-image-2.6/sunburst',
    ['1K', '2K', '4K'],
    null,
    null,
  ],
  ['openai/gpt-image-2.5-flare', 'openai/gpt-image-2.5/flare', ['1K', '2K', '4K'], null, null],
  [
    'openai/gpt-image-2.5-sunburst',
    'openai/gpt-image-2.5/sunburst',
    ['1K', '2K', '4K'],
    null,
    null,
  ],
  ['openai/gpt-image-2', 'openai/gpt-image-2', ['1K', '2K', '4K'], null, null],
  ['google/nano-banana-2.1', 'google/nano-banana-2.1', ['1K', '2K', '4K'], null, null],
  ['minimax/h3-image', 'minimax/h3-image', ['1K', '2K', '4K'], null, null],
  ['minimax/h3-image-highspeed', 'minimax/h3-image/highspeed', ['1K', '2K', '4K'], null, null],
  [
    'xai/grok-imagine-image-2.0',
    'xai/grok-imagine-image/v2.0',
    ['1K', '1.5K', '2K'],
    [40_000, null, 60_000],
    'Exact fal Grok Imagine Image 2.0 single-output low-quality text-to-image tariff for published 1K ($0.04) and 2K ($0.06) tiers. 1.5K, medium/auto quality, and image edits use bounded managed reservations.',
  ],
  [
    'fal/qwen-image-3',
    'alibaba/qwen-image-3',
    ['1K', '2K'],
    [40_000, 75_000],
    'Exact fal Qwen Image 3 text-to-image list tariff ($0.04 at 1K, $0.075 at 2K).',
  ],
] as const) {
  for (const operation of ['text-to-image', 'image-edit'] as const) {
    const upstream =
      operation === 'image-edit'
        ? `${prefix}/edit`
        : prefix === 'google/nano-banana-2.1' || prefix === 'openai/gpt-image-2'
          ? prefix
          : `${prefix}/text-to-image`;
    const priced = operation === 'text-to-image' && t2iPrices !== null;
    const isVerifiedFalQwen = modelId === 'fal/qwen-image-3' && operation === 'text-to-image';
    routes.push({
      id: `fal-undisclosed/${upstream}`,
      modelId,
      deploymentId: 'fal-undisclosed',
      upstreamModelId: upstream,
      operations: [operation],
      resolutions: [...resolutions],
      durations: [],
      fidelity: 'unknown',
      adapter: 'fal',
      status: isVerifiedFalQwen ? 'live-verified' : 'documented',
      ...(isVerifiedFalQwen
        ? {
            liveVerification: {
              checkedAt: '2026-11-27',
              operation: 'text-to-image' as const,
              resolution: '1K',
            },
          }
        : {}),
      rates: priced
        ? resolutions.flatMap((resolution, index) => {
            const usdMicros = t2iPrices[index];
            return usdMicros === null || usdMicros === undefined
              ? []
              : [
                  {
                    operation: 'text-to-image' as const,
                    resolution,
                    unit: 'image' as const,
                    usdMicros,
                  },
                ];
          })
        : [],
      pricingSource:
        priced && priceNote
          ? { url: `https://fal.ai/models/${upstream}`, checkedAt: '2026-11-13', note: priceNote }
          : unknownPrice(`https://fal.ai/models/${upstream}`),
      source: source(
        `https://fal.ai/models/${upstream}/api`,
        isVerifiedFalQwen
          ? 'Exact reseller endpoint and schema checked. Hosted live-verified on 2026-11-27 for 1K 1:1 PNG text-to-image (initial smoke hold audited and settled on 2026-11-27 against fal request billing); image editing and 2K remain documented.'
          : 'Exact reseller endpoint and schema checked. Single-image output; references preserve order. Actual account access and settled charges remain reconciled separately.',
        isVerifiedFalQwen ? '2026-11-27' : undefined,
      ),
    });
  }
}
for (const [modelId, prefix, resolutions, oneKPrice] of [
  ['google/nano-banana-pro', 'fal-ai/nano-banana-pro', ['1K', '2K', '4K'], 150_000],
  ['google/nano-banana-2', 'fal-ai/nano-banana-2', ['0.5K', '1K', '2K', '4K'], 80_000],
] as const) {
  for (const operation of ['text-to-image', 'image-edit'] as const) {
    const upstream = operation === 'image-edit' ? `${prefix}/edit` : prefix;
    const priced = operation === 'text-to-image';
    routes.push({
      id: `fal-undisclosed/${upstream}`,
      modelId,
      deploymentId: 'fal-undisclosed',
      upstreamModelId: upstream,
      operations: [operation],
      resolutions: [...resolutions],
      durations: [],
      fidelity: 'unknown',
      adapter: 'fal',
      status: 'documented',
      rates: priced
        ? [
            {
              operation: 'text-to-image' as const,
              resolution: '1K',
              unit: 'image' as const,
              usdMicros: oneKPrice,
              note: 'Published fal 1K base output-image list estimate without search grounding.',
            },
          ]
        : [],
      pricingSource: priced
        ? {
            url: `https://fal.ai/models/${upstream}`,
            checkedAt: '2026-11-14',
            note: `Exact fal 1K text-to-image list tariff ($${(oneKPrice / 1_000_000).toFixed(2)} per image without search grounding); other resolution tiers, grounding, high thinking, and edits use bounded managed reservations.`,
          }
        : unknownPrice(`https://fal.ai/models/${upstream}`),
      source: source(
        `https://fal.ai/models/${upstream}/api`,
        'Explicit fal Nano Banana queue endpoint schema checked; not live-verified.',
      ),
    });
  }
}
route(
  'kling/kling-image-4.0',
  'kling-ap-southeast-1',
  'kling-image-4.0',
  'https://kling.ai/document-api/api/image/4-0/image-generation',
  ['text-to-image', 'image-edit'],
  ['2K', '4K', '8K'],
  [],
  {
    adapter: 'kling',
    status: 'live-verified',
    liveVerification: {
      checkedAt: klingImage4VerifiedAt,
      operation: 'text-to-image',
      resolution: '2K',
    },
    upstreamEndpoints: {
      'text-to-image': '/image-generation/kling-4.0',
      'image-edit': '/image-generation/kling-4.0',
    },
    rates: [
      {
        operation: 'text-to-image',
        resolution: '2K',
        unit: 'image',
        usdMicros: 63_000,
        note: 'Official Kling Image 4.0 2K Balance USD list rate without reference images (16 Units = $0.063/image).',
      },
      {
        operation: 'text-to-image',
        resolution: '4K',
        unit: 'image',
        usdMicros: 94_000,
        note: 'Official Kling Image 4.0 4K Balance USD list rate without reference images (24 Units = $0.094/image).',
      },
      {
        operation: 'text-to-image',
        resolution: '8K',
        unit: 'image',
        usdMicros: 157_000,
        note: 'Official Kling Image 4.0 8K Balance USD list rate without reference images (40 Units = $0.157/image).',
      },
    ],
    pricingSource: source(
      'https://kling.ai/document-api/pricing/base/image',
      'Official Kling Image 4.0 Balance USD list tariff: $0.063 (2K, 16 Units), $0.094 (4K, 24 Units), and $0.157 (8K, 40 Units) per output image, plus $0.003 (0.8 Units) per input reference image on image-edit; hosted 2K text-to-image auto-settled at exact $0.063 on 2026-12-10.',
      klingImage4VerifiedAt,
    ),
    source: source(
      'https://kling.ai/document-api/api/image/4-0/image-generation',
      'Official Kling AI Singapore API (POST /image-generation/kling-4.0, GET /tasks?task_ids=...); hosted live-verified on 2026-12-10 for managed 2K 3:2 PNG text-to-image (watermark: false, auto-settled at $0.063); image-edit, 4K/8K, and multi-image batches remain documented.',
      klingImage4VerifiedAt,
    ),
  },
);
for (const [operation, upstream, note] of [
  [
    'text-to-image',
    'kling/v4/text-to-image',
    'Official fal Kling Image 4.0 text-to-image queue endpoint; hosted live-verified on 2026-12-10 for managed 2K 1:1 PNG text-to-image (auto-settled at $0.063 via fal billing); image-edit, 4K/8K, and multi-image batches remain documented.',
  ],
  [
    'image-edit',
    'kling/v4/image-to-image',
    'Official fal Kling Image 4.0 image-to-image queue endpoint (2K/4K/8K, 1–10 reference images, 1–9 outputs in single mode); not yet live-verified.',
  ],
] as const) {
  const priced = operation === 'text-to-image';
  const isVerifiedFalKlingImage4 = operation === 'text-to-image';
  routes.push({
    id: `fal-undisclosed/${upstream}`,
    modelId: 'kling/kling-image-4.0',
    deploymentId: 'fal-undisclosed',
    upstreamModelId: upstream,
    operations: [operation],
    resolutions: ['2K', '4K', '8K'],
    durations: [],
    fidelity: 'unknown',
    adapter: 'fal',
    status: isVerifiedFalKlingImage4 ? 'live-verified' : 'documented',
    ...(isVerifiedFalKlingImage4
      ? {
          liveVerification: {
            checkedAt: klingImage4VerifiedAt,
            operation: 'text-to-image' as const,
            resolution: '2K',
          },
        }
      : {}),
    rates: priced
      ? [
          {
            operation,
            resolution: '2K',
            unit: 'image',
            usdMicros: 63_000,
            note: 'Published fal Kling Image 4.0 2K text-to-image rate ($0.063/image).',
          },
          {
            operation,
            resolution: '4K',
            unit: 'image',
            usdMicros: 94_000,
            note: 'Published fal Kling Image 4.0 4K text-to-image rate ($0.094/image).',
          },
          {
            operation,
            resolution: '8K',
            unit: 'image',
            usdMicros: 157_000,
            note: 'Published fal Kling Image 4.0 8K text-to-image rate ($0.157/image).',
          },
        ]
      : [],
    pricingSource: {
      url: `https://fal.ai/models/${upstream}`,
      checkedAt: isVerifiedFalKlingImage4 ? klingImage4VerifiedAt : nanoBanana3CheckedAt,
      note: priced
        ? 'Exact fal Kling Image 4.0 text-to-image list tariff: $0.063 (2K), $0.094 (4K), and $0.157 (8K) per output image; hosted 2K text-to-image auto-settled at exact $0.063 via fal billing on 2026-12-10.'
        : 'fal Kling Image 4.0 image-to-image bills $0.063 (2K), $0.094 (4K), or $0.157 (8K) per output image plus $0.003 per reference image.',
    },
    source: source(
      `https://fal.ai/models/${upstream}/api`,
      note,
      isVerifiedFalKlingImage4 ? klingImage4VerifiedAt : nanoBanana3CheckedAt,
    ),
  });
}
for (const [operation, upstream, resolutions, note] of [
  [
    'text-to-image',
    'google/nano-banana-3',
    ['1K', '2K', '4K', '8K'],
    'Official fal Nano Banana 3 text-to-image queue endpoint; hosted live-verified on 2026-12-09 via BYOK for 1K 1:1 PNG text-to-image (minimal thinking); image-edit, direct upsampling, and higher resolutions remain documented.',
  ],
  [
    'image-edit',
    'google/nano-banana-3/edit',
    ['1K', '2K', '4K', '8K'],
    'Official fal Nano Banana 3 edit queue endpoint (1K–8K, up to 14 image references plus optional video/PDF context and binary PNG mask); not yet live-verified.',
  ],
  [
    'image-upscale',
    'google/nano-banana-3/upsample',
    ['2K', '4K', '8K'],
    'Official fal Nano Banana 3 direct upsampling queue endpoint (2K/4K/8K, 1 source image per single-output OpenGen request); not yet live-verified.',
  ],
] as const) {
  const isVerifiedFalNb3 = operation === 'text-to-image';
  routes.push({
    id: `fal-undisclosed/${upstream}`,
    modelId: 'google/nano-banana-3',
    deploymentId: 'fal-undisclosed',
    upstreamModelId: upstream,
    operations: [operation],
    resolutions: [...resolutions],
    durations: [],
    fidelity: 'unknown',
    adapter: 'fal',
    status: isVerifiedFalNb3 ? 'live-verified' : 'documented',
    ...(isVerifiedFalNb3
      ? {
          liveVerification: {
            checkedAt: nanoBanana3CheckedAt,
            operation: 'text-to-image' as const,
            resolution: '1K',
          },
        }
      : {}),
    rates: [],
    pricingSource: unknownPrice(`https://fal.ai/models/${upstream}`, nanoBanana3CheckedAt),
    source: source(`https://fal.ai/models/${upstream}/api`, note, nanoBanana3CheckedAt),
  });
}
routes.push({
  id: 'fal-undisclosed/google/nano-banana-2-lite',
  modelId: 'google/nano-banana-2-lite',
  deploymentId: 'fal-undisclosed',
  upstreamModelId: 'google/nano-banana-2-lite',
  operations: ['text-to-image'],
  resolutions: ['1K'],
  durations: [],
  fidelity: 'unknown',
  adapter: 'fal',
  status: 'documented',
  rates: [],
  pricingSource: unknownPrice('https://fal.ai/models/google/nano-banana-2-lite'),
  source: source(
    'https://fal.ai/models/google/nano-banana-2-lite/api',
    'Explicit fal Nano Banana 2 Lite text-to-image queue endpoint schema checked; not live-verified.',
  ),
});
route(
  'bfl/flux-3-image',
  'bfl-undisclosed',
  'flux-3-image',
  'https://docs.bfl.ai/flux_3/flux3_image_generate',
  imageOps,
  ['768sq', '1K', '1.5K', '2K', '4K'],
  [],
  {
    adapter: 'bfl',
    status: 'live-verified',
    liveVerification: {
      checkedAt: '2026-11-27',
      operation: 'text-to-image',
      resolution: '768sq',
    },
    rates: (
      [
        ['768sq', 41_000],
        ['1K', 48_000],
        ['1.5K', 70_000],
        ['2K', 100_000],
        ['4K', 607_000],
      ] as const
    ).map(([resolution, usdMicros]) => ({
      operation: 'text-to-image' as const,
      resolution,
      unit: 'image' as const,
      usdMicros,
      note: 'Official BFL FLUX 3 Image per-image text-to-image rate (1 credit = $0.01 USD).',
    })),
    pricingSource: source(
      'https://docs.bfl.ai/quick_start/pricing',
      'Official BFL FLUX 3 Image text-to-image list tariff ($0.041/$0.048/$0.07/$0.10/$0.607 across 768sq–4K; 1 credit = $0.01). Multi-reference edits and custom dimensions use bounded managed reservations.',
      officialCheckedAt,
    ),
    source: source(
      'https://docs.bfl.ai/flux_3/flux3_image_generate',
      'Official Black Forest Labs FLUX 3 Image API (/v1/flux-3-image) for text-to-image and multi-reference editing (1–10 images). Hosted live-verified on 2026-11-27 for 768sq text-to-image (initial smoke hold audited and settled on 2026-11-27 against BFL usage CSV); other tiers and image-edit remain documented.',
      officialCheckedAt,
    ),
  },
);
route(
  'bfl/flux-3-klein',
  'bfl-undisclosed',
  'flux-3-image-klein',
  'https://docs.bfl.ai/flux_3/flux3_image_klein',
  imageOps,
  ['768sq', '1K', '1.5K', '2K', '4K'],
  [],
  {
    adapter: 'bfl',
    status: 'live-verified',
    liveVerification: {
      checkedAt: '2026-11-27',
      operation: 'text-to-image',
      resolution: '768sq',
    },
    rates: (
      [
        ['768sq', 8_000],
        ['1K', 9_000],
        ['1.5K', 11_000],
        ['2K', 14_000],
        ['4K', 36_000],
      ] as const
    ).map(([resolution, usdMicros]) => ({
      operation: 'text-to-image' as const,
      resolution,
      unit: 'image' as const,
      usdMicros,
      note: 'Official BFL FLUX 3 Image Klein per-image text-to-image rate (1 credit = $0.01 USD).',
    })),
    pricingSource: source(
      'https://docs.bfl.ai/quick_start/pricing',
      'Official BFL FLUX 3 Image Klein text-to-image list tariff ($0.008/$0.009/$0.011/$0.014/$0.036 across 768sq–4K; 1 credit = $0.01). Multi-reference edits and custom dimensions use bounded managed reservations.',
      officialCheckedAt,
    ),
    source: source(
      'https://docs.bfl.ai/flux_3/flux3_image_klein',
      'Official Black Forest Labs FLUX 3 Image Klein API (/v1/flux-3-image-klein, distilled 5.6B) for text-to-image and multi-reference editing (1–10 images). Hosted live-verified on 2026-11-27 for 768sq text-to-image (initial smoke hold audited and settled on 2026-11-27 against BFL usage CSV); other tiers and image-edit remain documented.',
      officialCheckedAt,
    ),
  },
);
for (const [modelId, prefix, resolutions, tierPrices, priceNote] of [
  [
    'bfl/flux-3-image',
    'blackforestlabs/flux-3',
    ['768sq', '1K', '1.5K', '2K', '4K'],
    [41_000, 48_000, 70_000, 100_000, 607_000],
    'Published fal FLUX 3 Image per-image tier list tariff ($0.041/$0.048/$0.07/$0.10/$0.607 across 768sq–4K; aspect ratio and up to 10 reference images do not change the price).',
  ],
  [
    'bfl/flux-3-klein',
    'blackforestlabs/flux-3/klein',
    ['1K', '2K', '4K'],
    [9_000, 14_000, 36_000],
    'Published fal FLUX 3 Klein per-image tier list tariff ($0.008 at 768×768, $0.009 at 1K, $0.011 at 1.5K, $0.014 at 2K, $0.036 at 4K; non-square aspect ratios resolve to adapter pixel dimensions under the same 5 pixel buckets).',
  ],
] as const) {
  for (const [operation, suffix] of [
    ['text-to-image', 'text-to-image'],
    ['image-edit', 'edit-image'],
  ] as const) {
    const upstream = `${prefix}/${suffix}`;
    const priced = operation === 'text-to-image';
    routes.push({
      id: `fal-undisclosed/${upstream}`,
      modelId,
      deploymentId: 'fal-undisclosed',
      upstreamModelId: upstream,
      operations: [operation],
      resolutions: [...resolutions],
      durations: [],
      fidelity: 'unknown',
      adapter: 'fal',
      status: 'documented',
      rates: priced
        ? resolutions.map((resolution, index) => ({
            operation,
            resolution,
            unit: 'image' as const,
            usdMicros: tierPrices[index]!,
            note: priceNote,
          }))
        : [],
      pricingSource: {
        url: `https://fal.ai/models/${upstream}`,
        checkedAt: pricingAuditDate,
        note: priced
          ? priceNote
          : `${priceNote} Multi-reference editing and custom/source-derived sizes use bounded managed reservations.`,
      },
      source: source(
        `https://fal.ai/models/${upstream}/api`,
        'Explicit fal FLUX 3 queue endpoint schema checked; not live-verified.',
      ),
    });
  }
}

// Executable Pika Seedance 2.6, Seedance 2.5, and Seedance 2.5 Flash routes (token-billed, settled via authoritative Pika billing.charge_micro_usd).
for (const [modelId, prefix, resolutions, pricingNote, checkedOn, label] of [
  [
    'bytedance/seedance-2.6',
    'bytedance/seedance-2.6',
    ['720p', '1080p', '4K'],
    'Token-billed on Pika at $11.30/1M video tokens (720p), $12.40/1M (1080p), and $5.00/1M (4K); with video input: $6.80/1M (720p), $7.40/1M (1080p), and $3.10/1M (4K). Settled against authoritative Pika billing.charge_micro_usd.',
    seedance26CheckedAt,
    'Seedance 2.6',
  ],
  [
    'bytedance/seedance-2.5',
    'bytedance/seedance-2.5',
    ['480p', '720p', '1080p'],
    'Token-billed on Pika at $10.70/1M video tokens (480p/720p) and $11.70/1M (1080p); with video input: $6.40/1M (480p/720p) and $7.00/1M (1080p). Settled against authoritative Pika billing.charge_micro_usd.',
    seedancePikaRunwayCheckedAt,
    'Seedance 2.5',
  ],
  [
    'bytedance/seedance-2.5-flash',
    'bytedance/seedance-2.5-flash',
    ['480p', '720p'],
    'Token-billed on Pika at $7.00/1M video tokens at 480p and 720p ($4.30/1M with video input). Settled against authoritative Pika billing.charge_micro_usd.',
    seedancePikaRunwayCheckedAt,
    'Seedance 2.5',
  ],
] as const) {
  for (const [slug, ops, endpointNote] of [
    [
      'text-to-video',
      ['text-to-video'] as Operation[],
      `Pika ${label} text-to-video endpoint (4–30s or auto, native audio, bitrateMode, watermark, seed); documented schema verified, not live-verified.`,
    ],
    [
      'image-to-video',
      ['image-to-video'] as Operation[],
      `Pika ${label} image-to-video endpoint (firstFrame + optional lastFrame, adaptive ratio, 4–30s or auto); documented schema verified, not live-verified.`,
    ],
    [
      'reference-to-video',
      ['reference-to-video', 'video-edit', 'video-extend'] as Operation[],
      `Pika ${label} reference-to-video endpoint supporting reference, edit (omni_reference_task_type="edit", duration="auto"), and extend (omni_reference_task_type="extend"); documented schema verified, not live-verified.`,
    ],
  ] as const) {
    const upstream = `${prefix}/${slug}`;
    routes.push({
      id: `pika-undisclosed/${upstream}`,
      modelId,
      deploymentId: 'pika-undisclosed',
      upstreamModelId: upstream,
      operations: [...ops],
      resolutions: [...resolutions],
      durations: durations(4, 30),
      ...(slug === 'reference-to-video'
        ? {
            operationCapabilities: {
              'video-edit': { durations: [] },
            },
          }
        : {}),
      fidelity: 'unknown',
      adapter: 'pika',
      status: 'documented',
      rates: [],
      pricingSource: source(`https://dev.pika.art/models/${upstream}`, pricingNote, checkedOn),
      source: source(`https://dev.pika.art/models/${upstream}/api`, endpointNote, checkedOn),
    });
  }
}

// Documented Pika aggregator endpoints across hosted catalog models.
for (const [modelId, prefix, maximumDuration, resolutions] of [
  ['bytedance/seedance-2.0', 'bytedance/seedance-2.0', 15, ['480p', '720p', '1080p', '4K']],
  ['bytedance/seedance-2.0-fast', 'bytedance/seedance-2.0-fast', 15, ['480p', '720p']],
  ['bytedance/seedance-2.0-mini', 'bytedance/seedance-2.0-mini', 15, ['480p', '720p']],
] as const) {
  for (const operation of ['text-to-video', 'image-to-video', 'reference-to-video'] as const) {
    pikaDocRoute(
      modelId,
      `${prefix}/${operation}`,
      [operation],
      [...resolutions],
      durations(4, maximumDuration),
      recheckedAt,
    );
  }
}
for (const [slug, operation] of [
  ['text-to-video', 'text-to-video'],
  ['image-to-video', 'image-to-video'],
] as const) {
  const upstream = `kling/kling-4.5-preview/${slug}`;
  const isVerifiedPikaKling45 = operation === 'text-to-video';
  routes.push({
    id: `pika-undisclosed/${upstream}`,
    modelId: 'kling/kling-4.5-preview',
    deploymentId: 'pika-undisclosed',
    upstreamModelId: upstream,
    operations: [operation],
    resolutions: ['480p', '1080p'],
    durations: durations(3, 45),
    fidelity: 'unknown',
    adapter: 'pika',
    status: isVerifiedPikaKling45 ? 'live-verified' : 'documented',
    ...(isVerifiedPikaKling45
      ? {
          liveVerification: {
            checkedAt: kling45VerifiedAt,
            operation: 'text-to-video' as const,
            resolution: '480p',
            duration: 3,
          },
        }
      : {}),
    rates: [
      {
        operation,
        resolution: '480p',
        unit: 'output-second' as const,
        usdMicros: 66_000,
        note: 'Published Pika Kling 4.5 Preview 480p Draft Mode rate ($0.066/sec).',
      },
      {
        operation,
        resolution: '1080p',
        unit: 'output-second' as const,
        usdMicros: 246_000,
        note: 'Published Pika Kling 4.5 Preview 1080p rate ($0.246/sec; draft-to-video also $0.246/sec).',
      },
    ],
    pricingSource: source(
      `https://dev.pika.art/models/${upstream}`,
      'Published Pika Kling 4.5 Preview output-second pricing ($0.066/s at 480p Draft Mode, $0.246/s at 1080p direct or via kling/kling-4.5-preview/draft-to-video); settled against authoritative Pika billing.charge_micro_usd.',
      pricingAuditDate,
    ),
    source: source(
      `https://dev.pika.art/models/${upstream}`,
      isVerifiedPikaKling45
        ? 'Official Pika Kling 4.5 Preview text-to-video endpoint (3–45s, 480p/1080p, watermark toggle, plus 14-day draft-to-video finalization); hosted live-verified on 2026-12-16 for 480p 3s 16:9 text-to-video (watermark: false) with always-on native audio and draftFinalizable capture; 1080p, draftJobId finalization, image-to-video, and longer durations remain documented.'
        : 'Official Pika Kling 4.5 Preview image-to-video endpoint (3–45s, 480p/1080p, watermark toggle, plus 14-day draft-to-video finalization); not yet live-verified.',
      isVerifiedPikaKling45 ? kling45VerifiedAt : kling45CheckedAt,
    ),
  });
}
for (const [slug, operation] of [
  ['text-to-video', 'text-to-video'],
  ['image-to-video', 'image-to-video'],
  ['omni-video', 'reference-to-video'],
] as const) {
  pikaDocRoute(
    'alibaba/wan-3.0',
    `alibaba/wan3.0-video/${slug}`,
    [operation],
    ['480p', '720p', '1080p'],
    durations(2, 30),
  );
  pikaDocRoute(
    'alibaba/wan-3.0-prime',
    `alibaba/wan3.0-video-prime/${slug}`,
    [operation],
    ['480p', '720p', '1080p'],
    durations(2, 30),
  );
  pikaDocRoute(
    'kling/kling-4.0',
    `kling/kling-4.0/${slug}`,
    [operation],
    ['720p', '1080p'],
    durations(3, 30),
  );
}
for (const operation of ['text-to-video', 'image-to-video', 'reference-to-video'] as const) {
  pikaDocRoute(
    'minimax/h3',
    `minimax/h3/${operation}`,
    [operation],
    ['768p', '2K'],
    durations(4, 15),
  );
}
for (const [slug, operation, res, durs] of [
  ['text-to-video', 'text-to-video', ['360p', '720p', '1080p', '4K'], [5]],
  ['image-to-video', 'image-to-video', ['360p', '720p', '1080p', '4K'], [5]],
  ['reference-to-video', 'reference-to-video', ['360p', '720p', '1080p', '4K'], [5]],
  // Pika's edits keep the resolution of the source.
  ['video-to-video', 'video-edit', [], []],
] as const) {
  pikaDocRoute(
    'google/gemini-omni-1.1-flash',
    `google/gemini-omni-1.1-flash/${slug}`,
    [operation],
    [...res],
    [...durs],
  );
}
pikaDocRoute(
  'xai/grok-imagine-video-1.5',
  'x-ai/grok-imagine-video-1.5/image-to-video',
  ['image-to-video'],
  ['480p', '720p'],
  durations(1, 15),
);
pikaDocRoute(
  'xai/grok-imagine-video',
  'x-ai/grok-imagine-video/video-to-video',
  ['video-edit'],
  [], // Pika keeps the resolution of the source.
);
for (const [operation, slug, note] of [
  [
    'text-to-image',
    'text-to-image',
    'Pika Nano Banana 3 text-to-image endpoint; hosted live-verified on 2026-12-09 for managed 1K 1:1 PNG text-to-image (minimal thinking, settled via Pika billing); image-edit and higher resolutions remain documented.',
  ],
  [
    'image-edit',
    'image-to-image',
    'Pika Nano Banana 3 image-to-image endpoint (1K–8K, 1–14 image references, PNG/JPEG, minimal/medium/high thinking, native alpha transparency); not yet live-verified.',
  ],
] as const) {
  const upstream = `google/gemini-nano-banana-3/${slug}`;
  const isVerifiedPikaNb3 = operation === 'text-to-image';
  routes.push({
    id: `pika-undisclosed/${upstream}`,
    modelId: 'google/nano-banana-3',
    deploymentId: 'pika-undisclosed',
    upstreamModelId: upstream,
    operations: [operation],
    resolutions: ['1K', '2K', '4K', '8K'],
    durations: [],
    fidelity: 'unknown',
    adapter: 'pika',
    status: isVerifiedPikaNb3 ? 'live-verified' : 'documented',
    ...(isVerifiedPikaNb3
      ? {
          liveVerification: {
            checkedAt: nanoBanana3CheckedAt,
            operation: 'text-to-image' as const,
            resolution: '1K',
          },
        }
      : {}),
    rates: [],
    pricingSource: source(
      `https://dev.pika.art/models/${upstream}`,
      'Token-billed at $1.50/1M input, $7.50/1M text/thinking output, and $30/1M image output (settled against authoritative Pika billing.charge_micro_usd). Managed quotes reserve a bounded max-token ceiling for both text-to-image and image editing.',
      nanoBanana3CheckedAt,
    ),
    source: source(`https://dev.pika.art/models/${upstream}/api`, note, nanoBanana3CheckedAt),
  });
}
for (const [modelId, prefix, resolutions] of [
  ['bytedance/seedream-5.0-pro', 'bytedance/seedream-5.0-pro', ['1K', '1.5K', '2K']],
  ['google/nano-banana-2.1', 'google/gemini-nano-banana-2.1', ['1K', '2K', '4K']],
  ['openai/gpt-image-2.5-flare', 'openai/gpt-image-2.5-flare', ['1K', '2K', '4K']],
  ['openai/gpt-image-2.5-sunburst', 'openai/gpt-image-2.5-sunburst', ['1K', '2K', '4K']],
  ['openai/gpt-image-2', 'openai/gpt-image-2', ['1K', '2K', '4K']],
  ['xai/grok-imagine-image-2.0', 'x-ai/grok-imagine-image-2.0', ['1K', '2K']],
] as const) {
  pikaDocRoute(modelId, `${prefix}/text-to-image`, ['text-to-image'], [...resolutions]);
  pikaDocRoute(modelId, `${prefix}/image-to-image`, ['image-edit'], [...resolutions]);
}

route(
  'google/nano-banana-3',
  'replicate-undisclosed',
  'google/nano-banana-3',
  'https://replicate.com/google/nano-banana-3',
  imageOps,
  ['1K', '2K', '4K', '8K'],
  [],
  {
    adapter: 'replicate',
    status: 'live-verified',
    liveVerification: {
      checkedAt: nanoBanana3CheckedAt,
      operation: 'text-to-image',
      resolution: '1K',
    },
    pricingSource: source(
      'https://replicate.com/google/nano-banana-3',
      'Published Replicate flat per-output-image rates ($0.0336 at 1K, $0.0504 at 2K, $0.1134 at 4K, $0.3402 at 8K); managed billing uses these published per-image list rates with verified-delivery fallback settlement alongside live-verified BYOK support.',
      nanoBanana3CheckedAt,
    ),
    source: source(
      'https://replicate.com/google/nano-banana-3',
      'Official Replicate google/nano-banana-3 endpoint; hosted live-verified on 2026-12-09 via BYOK for 1K 1:1 JPEG text-to-image (minimal thinking); opaque PNG requests currently return JPEG bytes upstream on Replicate and are guarded in preflight; image-edit and higher resolutions remain documented.',
      nanoBanana3CheckedAt,
    ),
  },
);
route(
  'kling/kling-4.5-preview',
  'replicate-undisclosed',
  'kwaivgi/kling-v4.5-preview',
  'https://replicate.com/kwaivgi/kling-v4.5-preview',
  ['text-to-video', 'image-to-video'],
  ['480p', '1080p'],
  durations(3, 45),
  {
    adapter: 'replicate',
    status: 'live-verified',
    liveVerification: {
      checkedAt: kling45VerifiedAt,
      operation: 'text-to-video',
      resolution: '480p',
      duration: 3,
    },
    rates: (['text-to-video', 'image-to-video'] as const).flatMap((operation) => [
      {
        operation,
        resolution: '480p',
        unit: 'output-second' as const,
        usdMicros: 49_000,
        note: 'Published Replicate Kling 4.5 Preview 480p output-second rate ($0.049/sec).',
      },
      {
        operation,
        resolution: '1080p',
        unit: 'output-second' as const,
        usdMicros: 197_000,
        note: 'Published Replicate Kling 4.5 Preview 1080p output-second rate ($0.197/sec).',
      },
    ]),
    pricingSource: source(
      'https://replicate.com/kwaivgi/kling-v4.5-preview',
      'Published Replicate Kling 4.5 Preview output-second pricing ($0.049/s at 480p, $0.197/s at 1080p). Replicate supports direct 480p runs without draft-to-video finalization.',
      pricingAuditDate,
    ),
    source: source(
      'https://replicate.com/kwaivgi/kling-v4.5-preview',
      'Official Replicate kwaivgi/kling-v4.5-preview endpoint (3–45s, 480p/1080p, 16:9/9:16/1:1/21:9, start_image + optional end_image, always-on native audio); hosted live-verified on 2026-12-16 for 480p 3s 16:9 text-to-video with always-on native audio; 1080p, image-to-video, and longer durations remain documented.',
      kling45VerifiedAt,
    ),
  },
);
// Documented official Replicate aggregator models.
for (const [modelId, upstream, ops, resolutions, allowedDurations] of [
  [
    'bytedance/seedance-2.0',
    'bytedance/seedance-2.0',
    genVideoOps,
    ['480p', '720p', '1080p', '4K'],
    durations(4, 15),
  ],
  [
    'bytedance/seedance-2.0-fast',
    'bytedance/seedance-2.0-fast',
    genVideoOps,
    ['480p', '720p'],
    durations(4, 15),
  ],
  [
    'bytedance/seedance-2.0-mini',
    'bytedance/seedance-2.0-mini',
    genVideoOps,
    ['480p', '720p'],
    durations(4, 15),
  ],
  ['kling/kling-4.0', 'kwaivgi/kling-v4.0', genVideoOps, ['720p', '1080p'], durations(3, 30)],
  [
    'alibaba/wan-3.0',
    'alibaba/wan-3',
    ['text-to-video', 'image-to-video'],
    ['480p', '720p', '1080p'],
    durations(2, 30),
  ],
  [
    'alibaba/wan-3.0-prime',
    'alibaba/wan-3-prime',
    ['text-to-video', 'image-to-video'],
    ['480p', '720p', '1080p'],
    durations(2, 30),
  ],
  ['alibaba/qwen-image-3.0-pro', 'alibaba/qwen-image-3-pro', imageOps, ['1K'], []],
  ['minimax/h3', 'minimax/h3', genVideoOps, ['768p', '2K'], durations(4, 15)],
  ['minimax/h3-highspeed', 'minimax/h3-highspeed', genVideoOps, ['768p'], durations(4, 15)],
  ['minimax/h3-lite', 'minimax/h3-lite', genVideoOps, ['480p', '768p'], durations(4, 15)],
  [
    'google/gemini-omni-1.1-flash',
    'google/gemini-omni-1.1',
    [...genVideoOps, 'video-edit'],
    ['360p', '720p', '1080p', '4K'],
    [5],
  ],
  ['google/nano-banana-2.1', 'google/nano-banana-2.1', imageOps, ['1K', '2K', '4K'], []],
  ['openai/gpt-image-2', 'openai/gpt-image-2', imageOps, ['1K', '2K', '4K'], []],
  ['openai/gpt-image-2.5-flare', 'openai/gpt-image-2.5-flare', imageOps, ['1K', '2K', '4K'], []],
  [
    'openai/gpt-image-2.5-sunburst',
    'openai/gpt-image-2.5-sunburst',
    imageOps,
    ['1K', '2K', '4K'],
    [],
  ],
  ['xai/grok-imagine-image-2.0', 'xai/grok-imagine-image-2', imageOps, ['1K', '2K'], []],
  [
    'xai/grok-imagine-video-1.5',
    'xai/grok-imagine-video-1.5',
    ['image-to-video'],
    ['480p', '720p'],
    durations(1, 15),
  ],
  // Replicate's edits keep the length and the resolution of the source.
  ['xai/grok-imagine-video', 'xai/grok-imagine-video', ['video-edit'], [], []],
] as const) {
  const url = `https://replicate.com/${upstream}`;
  route(
    modelId,
    'replicate-undisclosed',
    upstream,
    url,
    [...ops],
    [...resolutions],
    [...allowedDurations],
    {
      adapter: 'replicate',
      ...(upstream === 'google/gemini-omni-1.1'
        ? { operationCapabilities: { 'video-edit': { durations: [] } } }
        : {}),
      pricingSource: source(
        url,
        'Published Replicate per-output or per-second tariff; managed billing reserves and settles via verified-delivery tariff settlement.',
        recheckedAt,
      ),
      source: source(
        url,
        'Official Replicate model endpoint with OpenAPI-verified adapter translation; live execution remains unverified.',
        recheckedAt,
      ),
    },
  );
}
route(
  'xai/grok-imagine-video',
  'replicate-undisclosed',
  'xai/grok-imagine-video-extension',
  'https://replicate.com/xai/grok-imagine-video-extension',
  ['video-extend'],
  ['480p', '720p'],
  durations(2, 10),
  {
    id: 'replicate-undisclosed/xai-grok-imagine-video-extension',
    adapter: 'replicate',
    pricingSource: source(
      'https://replicate.com/xai/grok-imagine-video-extension',
      'Published Replicate Grok Imagine Video extension tariff ($0.05/second); settled via verified-delivery tariff settlement.',
      recheckedAt,
    ),
    source: source(
      'https://replicate.com/xai/grok-imagine-video-extension',
      'Official Replicate xai/grok-imagine-video-extension endpoint with OpenAPI-verified adapter translation; live execution remains unverified.',
      recheckedAt,
    ),
  },
);

// Documented Runway aggregator models.
for (const [modelId, upstream, ops, resolutions, allowedDurations, providerModelName] of [
  [
    'bytedance/seedance-2.0',
    'seedance2',
    genVideoOps,
    ['480p', '720p', '1080p', '4K'],
    durations(4, 15),
    undefined,
  ],
  [
    'bytedance/seedance-2.0-fast',
    'seedance2_fast',
    genVideoOps,
    ['480p', '720p'],
    durations(4, 15),
    undefined,
  ],
  [
    'bytedance/seedance-2.0-mini',
    'seedance2_mini',
    genVideoOps,
    ['480p', '720p'],
    durations(4, 15),
    undefined,
  ],
  [
    'alibaba/wan-3.0',
    'wan3',
    ['text-to-video', 'image-to-video'],
    ['480p', '720p', '1080p'],
    durations(2, 30),
    undefined,
  ],
  [
    'alibaba/wan-3.0-prime',
    'wan3_prime',
    ['text-to-video', 'image-to-video'],
    ['480p', '720p', '1080p'],
    durations(2, 30),
    undefined,
  ],
  ['minimax/h3', 'hailuo3', genVideoOps, ['768p', '2K'], durations(5, 15), 'MiniMax H3'],
  [
    'minimax/h3-max',
    'h3_max',
    ['text-to-video', 'image-to-video'],
    ['480p', '768p'],
    durations(5, 15),
    'MiniMax H3 Max',
  ],
  [
    'google/gemini-omni-1.1-flash',
    'gemini_omni_flash_1.1',
    videoOps,
    ['360p', '720p', '1080p', '4K'],
    durations(3, 10),
    undefined,
  ],
  [
    'xai/grok-imagine-video-1.5',
    'grok_imagine_1_5',
    genVideoOps,
    ['480p', '720p', '1080p'],
    durations(1, 15),
    undefined,
  ],
  [
    'xai/grok-imagine-video-1.5-lite',
    'grok_imagine_1_5_lite',
    ['text-to-video', 'image-to-video'],
    ['480p', '720p', '1080p'],
    durations(1, 15),
    undefined,
  ],
  ['bytedance/seedream-5.0-pro', 'seedream5_pro', imageOps, ['1K', '2K'], [], undefined],
  ['google/nano-banana-2.1', 'nano_banana_2.1', imageOps, ['1K', '2K', '4K'], [], undefined],
  ['xai/grok-imagine-image-2.0', 'grok_imagine_image_2', imageOps, ['1K', '2K'], [], undefined],
  ['openai/gpt-image-2', 'gpt_image_2', imageOps, ['1K', '2K', '4K'], [], undefined],
  [
    'openai/gpt-image-2.5-flare',
    'gpt_image_2_5_flare',
    imageOps,
    ['1K', '2K', '4K'],
    [],
    undefined,
  ],
  [
    'openai/gpt-image-2.5-sunburst',
    'gpt_image_2_5_sunburst',
    imageOps,
    ['1K', '2K', '4K'],
    [],
    undefined,
  ],
] as const) {
  route(
    modelId,
    'runway-undisclosed',
    upstream,
    runwayModelsUrl,
    [...ops],
    [...resolutions],
    [...allowedDurations],
    {
      adapter: 'runway',
      ...(upstream === 'gemini_omni_flash_1.1'
        ? {
            operationCapabilities: {
              'video-edit': { resolutions: [], durations: [] },
              'video-extend': { resolutions: [] },
            },
          }
        : {}),
      pricingSource: source(
        runwayPricingUrl,
        'Published Runway Dev credit tariff ($0.01/credit); managed billing quotes published credit rates and settles via verified-delivery tariff settlement.',
        recheckedAt,
      ),
      source: source(
        runwayModelsUrl,
        'Documented Runway Dev partner model with schema-verified adapter translation; live execution remains unverified.',
        recheckedAt,
      ),
      ...(providerModelName ? { providerModelName } : {}),
    },
  );
}

const qwen =
  'https://www.alibabacloud.com/help/en/model-studio/qwen-image-generation-and-editing-api-reference';
// All six Alibaba Cloud Model Studio regions explicitly document Qwen Image 2.1 Turbo/Pro and 3.0 Pro with workspace MaAS endpoints.
for (const region of regionalDefinitions) {
  const singapore = region.code === 'ap-southeast-1';
  for (const [modelId, upstream, sgPrices, globalPrices] of [
    ['qwen/image-2.1-turbo', 'qwen-image-2.1-turbo', [16_000, 16_000], [14_133, 14_133]],
    ['alibaba/qwen-image-2.1-pro', 'qwen-image-2.1-pro', [40_000, 40_000], [35_333, 35_333]],
    ['alibaba/qwen-image-3.0-pro', 'qwen-image-3.0-pro', [40_000, 75_000], [34_380, 68_761]],
  ] as const) {
    const prices = singapore ? sgPrices : globalPrices;
    route(
      modelId,
      `alibaba-model-studio-${region.code}`,
      upstream,
      qwen,
      ['text-to-image', 'image-edit'],
      ['1K', '2K'],
      [],
      {
        adapter: 'alibaba',
        rates: ['1K', '2K'].map((resolution, index) => ({
          resolution,
          operation: 'text-to-image',
          unit: 'image',
          usdMicros: prices[index]!,
          note: `${region.name} Model Studio standard output price for text-only generation. Image inputs, edits, exact sizes and thinking modes use bounded managed quotes.`,
        })),
        pricingSource: {
          url: 'https://www.alibabacloud.com/help/en/model-studio/billing-for-model-studio',
          checkedAt: '2026-11-13',
          note: singapore
            ? 'Standard Singapore International list prices, excluding account promotions and free quota. Qwen Image 3.0 Pro image inputs cost an additional USD 0.003 each; output-only rates do not price image edits. Actual upstream charges remain unknown until reconciled.'
            : `Standard ${region.name} Model Studio list prices, excluding account promotions and free quota. Qwen Image 3.0 Pro image inputs cost an additional USD 0.00275 each; output-only rates do not price image edits. Actual upstream charges remain unknown until reconciled.`,
        },
      },
    );
  }
}

// Phase 4 curated documented routes for image-upscale, background-remove, and text-to-speech.
route(
  'clarity/clarity-upscaler',
  'fal-undisclosed',
  'fal-ai/clarity-upscaler',
  'https://fal.ai/models/fal-ai/clarity-upscaler',
  ['image-upscale'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'documented',
    providerModelName: 'Clarity Upscaler',
    source: source(
      'https://fal.ai/models/fal-ai/clarity-upscaler',
      'Documented fal Clarity Upscaler endpoint. Live execution and settled megapixel billing remain unverified.',
      phase4CheckedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/fal-ai/clarity-upscaler',
      'Published fal list rate is $0.03 per output megapixel. Variable megapixel pricing is not quoted as a fixed flat per-image rate.',
      phase4CheckedAt,
    ),
  },
);

route(
  'bria/remove-background',
  'fal-undisclosed',
  'fal-ai/bria/background/remove',
  'https://fal.ai/models/fal-ai/bria/background/remove',
  ['background-remove'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'documented',
    providerModelName: 'Bria Background Remove',
    rates: [
      {
        resolution: '',
        operation: 'background-remove',
        unit: 'image',
        usdMicros: 18_000,
        note: 'Published fal flat list rate ($0.018 per output image without a prompt; $0.03 with a prompt).',
      },
    ],
    source: source(
      'https://fal.ai/models/fal-ai/bria/background/remove',
      'Documented fal BRIA RMBG 2.0 background removal endpoint. Live execution remains unverified.',
      phase4CheckedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/fal-ai/bria/background/remove',
      'Published fal list rate: $0.018 per output image without a prompt ($0.03 with a prompt). Live billing reconciliation remains unverified.',
      pricingAuditDate,
    ),
  },
);

route(
  'bria/remove-background',
  'replicate-undisclosed',
  'bria/remove-background',
  'https://replicate.com/bria/remove-background',
  ['background-remove'],
  [],
  [],
  {
    adapter: 'replicate',
    status: 'documented',
    providerModelName: 'bria/remove-background',
    rates: [
      {
        resolution: '',
        operation: 'background-remove',
        unit: 'image',
        usdMicros: 18_000,
        note: 'Published Replicate flat list rate ($0.018 per output image).',
      },
    ],
    source: source(
      'https://replicate.com/bria/remove-background',
      'Documented Replicate BRIA RMBG 2.0 background removal endpoint. Live execution remains unverified.',
      phase4CheckedAt,
    ),
    pricingSource: source(
      'https://replicate.com/bria/remove-background',
      'Published Replicate list rate: $0.018 per output image. Live billing reconciliation remains unverified.',
      phase4CheckedAt,
    ),
  },
);

route(
  'openai/gpt-4o-mini-tts',
  'openai-undisclosed',
  'gpt-4o-mini-tts',
  'https://developers.openai.com/api/docs/models/gpt-4o-mini-tts',
  ['text-to-speech'],
  [],
  [],
  {
    adapter: 'openai',
    status: 'documented',
    providerModelName: 'GPT-4o mini TTS',
    source: source(
      'https://developers.openai.com/api/docs/models/gpt-4o-mini-tts',
      'Documented OpenAI Audio Speech (/v1/audio/speech) model. Live execution remains unverified.',
      phase4CheckedAt,
    ),
    pricingSource: source(
      'https://developers.openai.com/api/docs/models/gpt-4o-mini-tts',
      'Token-billed ($0.60 / 1M text input tokens + $12.00 / 1M audio output tokens; estimated ~$0.015/minute). No flat per-request rate is qualified.',
      phase4CheckedAt,
    ),
  },
);

route(
  'minimax/speech-02-hd',
  'minimax-undisclosed',
  'speech-02-hd',
  'https://platform.minimax.io/docs/pricing/overview',
  ['text-to-speech'],
  [],
  [],
  {
    adapter: 'minimax',
    status: 'documented',
    providerModelName: 'MiniMax Speech-02 HD',
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 100_000,
        note: 'Published MiniMax Speech-02 HD tariff ($100 / 1M characters = $0.10 / 1,000 characters).',
      },
    ],
    source: source(
      'https://platform.minimax.io/docs/pricing/overview',
      'Documented MiniMax Speech-02 HD text-to-speech API. Live execution remains unverified.',
      phase4CheckedAt,
    ),
    pricingSource: source(
      'https://platform.minimax.io/docs/pricing/overview',
      'Published MiniMax Speech-02 HD list tariff: $100 / 1M characters ($0.10 / 1,000 characters). Live billing reconciliation remains unverified.',
      phase4CheckedAt,
    ),
  },
);

route(
  'minimax/speech-02-hd',
  'fal-undisclosed',
  'fal-ai/minimax/speech-02-hd',
  'https://fal.ai/models/fal-ai/minimax/speech-02-hd',
  ['text-to-speech'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'documented',
    providerModelName: 'MiniMax Speech-02 HD',
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 100_000,
        note: 'Published fal Speech-02 HD tariff ($0.10 / 1,000 characters).',
      },
    ],
    source: source(
      'https://fal.ai/models/fal-ai/minimax/speech-02-hd',
      'Documented fal MiniMax Speech-02 HD endpoint. Live execution remains unverified.',
      phase4CheckedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/fal-ai/minimax/speech-02-hd',
      'Published fal list tariff: $0.10 per 1,000 characters. Live billing reconciliation remains unverified.',
      phase4CheckedAt,
    ),
  },
);

// === Alibaba CosyVoice v3 (Singapore International WebSocket vs China Beijing HTTP) ===
const alibabaModelPricingUrl = 'https://www.alibabacloud.com/help/en/model-studio/model-pricing';
const alibabaCosyVoiceHttpUrl =
  'https://www.alibabacloud.com/help/en/model-studio/cosyvoice-tts-http-api';
const alibabaCosyVoiceWsUrl =
  'https://www.alibabacloud.com/help/en/model-studio/cosyvoice-websocket-api';
const alibabaQwenTtsApiUrl = 'https://www.alibabacloud.com/help/en/model-studio/qwen-tts-api';

for (const region of regionalDefinitions.filter(
  (entry) => entry.code === 'ap-southeast-1' || entry.code === 'cn-beijing',
)) {
  const sg = region.code === 'ap-southeast-1';
  const cosyVoiceApiUrl = sg ? alibabaCosyVoiceWsUrl : alibabaCosyVoiceHttpUrl;
  route(
    'alibaba/cosyvoice-v3-flash',
    `alibaba-model-studio-${region.code}`,
    'cosyvoice-v3-flash',
    cosyVoiceApiUrl,
    ['text-to-speech'],
    [],
    [],
    {
      adapter: 'alibaba',
      status: 'documented',
      providerModelName: 'CosyVoice-v3-Flash',
      rates: [
        {
          resolution: '',
          operation: 'text-to-speech',
          unit: 'character-1k',
          usdMicros: sg ? 13_000 : 14_335,
          note: sg
            ? 'Published Alibaba Cloud Model Studio Singapore International tariff ($0.13 / 10,000 characters = $0.013 / 1,000 characters).'
            : 'Published Alibaba Cloud Model Studio China (Beijing) tariff ($0.14335 / 10,000 characters = $0.014335 / 1,000 characters).',
        },
      ],
      source: source(
        'https://www.alibabacloud.com/help/en/model-studio/cosyvoice-v3-flash',
        sg
          ? 'Documented Alibaba Cloud Model Studio Singapore CosyVoice-v3-Flash WebSocket endpoint (/api-ws/v1/inference). Live execution remains unverified.'
          : 'Documented Alibaba Cloud Model Studio Beijing CosyVoice-v3-Flash HTTP endpoint (/services/audio/tts/SpeechSynthesizer). Live execution remains unverified.',
        ttsCatalogCheckedAt,
      ),
      pricingSource: source(
        alibabaModelPricingUrl,
        sg
          ? 'Published Model Studio Singapore International tariff: $0.13 per 10,000 input characters ($0.013 / 1,000 characters). Live billing reconciliation remains unverified.'
          : 'Published Model Studio China (Beijing) tariff: $0.14335 per 10,000 input characters ($0.014335 / 1,000 characters). Live billing reconciliation remains unverified.',
        ttsCatalogCheckedAt,
      ),
    },
  );
  route(
    'alibaba/cosyvoice-v3-plus',
    `alibaba-model-studio-${region.code}`,
    'cosyvoice-v3-plus',
    cosyVoiceApiUrl,
    ['text-to-speech'],
    [],
    [],
    {
      adapter: 'alibaba',
      status: 'documented',
      providerModelName: 'CosyVoice-v3-Plus',
      rates: [
        {
          resolution: '',
          operation: 'text-to-speech',
          unit: 'character-1k',
          usdMicros: sg ? 26_000 : 28_671,
          note: sg
            ? 'Published Alibaba Cloud Model Studio Singapore International tariff ($0.26 / 10,000 characters = $0.026 / 1,000 characters).'
            : 'Published Alibaba Cloud Model Studio China (Beijing) tariff ($0.286706 / 10,000 characters = $0.0286706 / 1,000 characters; rounded upward to 28,671 micro-USD).',
        },
      ],
      source: source(
        'https://www.alibabacloud.com/help/en/model-studio/cosyvoice-v3-plus',
        sg
          ? 'Documented Alibaba Cloud Model Studio Singapore CosyVoice-v3-Plus WebSocket endpoint (/api-ws/v1/inference). Live execution remains unverified.'
          : 'Documented Alibaba Cloud Model Studio Beijing CosyVoice-v3-Plus HTTP endpoint (/services/audio/tts/SpeechSynthesizer). Live execution remains unverified.',
        ttsCatalogCheckedAt,
      ),
      pricingSource: source(
        alibabaModelPricingUrl,
        sg
          ? 'Published Model Studio Singapore International tariff: $0.26 per 10,000 input characters ($0.026 / 1,000 characters). Live billing reconciliation remains unverified.'
          : 'Published Model Studio China (Beijing) tariff: $0.286706 per 10,000 input characters ($0.0286706 / 1,000 characters, rounded upward to integer micro-USD $0.028671). Live billing reconciliation remains unverified.',
        ttsCatalogCheckedAt,
      ),
    },
  );
  route(
    'qwen/qwen3-tts-flash',
    `alibaba-model-studio-${region.code}`,
    'qwen3-tts-flash',
    alibabaQwenTtsApiUrl,
    ['text-to-speech'],
    [],
    [],
    {
      adapter: 'alibaba',
      status: 'documented',
      providerModelName: 'Qwen3-TTS-Flash',
      rates: [
        {
          resolution: '',
          operation: 'text-to-speech',
          unit: 'character-1k',
          usdMicros: sg ? 10_000 : 11_469,
          note: sg
            ? 'Published Alibaba Cloud Model Studio Singapore International tariff ($0.10 / 10,000 characters = $0.01 / 1,000 characters).'
            : 'Published Alibaba Cloud Model Studio China (Beijing) tariff ($0.114682 / 10,000 characters = $0.0114682 / 1,000 characters; rounded upward to 11,469 micro-USD).',
        },
      ],
      source: source(
        alibabaQwenTtsApiUrl,
        `Documented Alibaba Cloud Model Studio ${region.name} Qwen3-TTS-Flash HTTP API. Live execution remains unverified.`,
        ttsCatalogCheckedAt,
      ),
      pricingSource: source(
        alibabaModelPricingUrl,
        sg
          ? 'Published Model Studio Singapore International tariff: $0.10 per 10,000 input characters ($0.01 / 1,000 characters). Live billing reconciliation remains unverified.'
          : 'Published Model Studio China (Beijing) tariff: $0.114682 per 10,000 input characters ($0.0114682 / 1,000 characters, rounded upward to integer micro-USD $0.011469). Live billing reconciliation remains unverified.',
        ttsCatalogCheckedAt,
      ),
    },
  );
}

// === Qwen3-TTS open-weights on Replicate ===
route(
  'qwen/qwen3-tts',
  'replicate-undisclosed',
  'qwen/qwen3-tts',
  'https://replicate.com/qwen/qwen3-tts',
  ['text-to-speech'],
  [],
  [],
  {
    adapter: 'replicate',
    status: 'documented',
    providerModelName: 'Qwen3-TTS',
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 20_000,
        note: 'Published Replicate Qwen3-TTS tariff ($0.02 / 1,000 input characters).',
      },
    ],
    source: source(
      'https://replicate.com/qwen/qwen3-tts',
      'Documented Replicate open-weights Qwen3-TTS deployment (custom_voice, voice_clone, voice_design). Live execution remains unverified.',
      ttsCatalogCheckedAt,
    ),
    pricingSource: source(
      'https://replicate.com/qwen/qwen3-tts',
      'Published Replicate per-unit tariff: $0.02 per 1,000 input characters. Live billing reconciliation remains unverified.',
      ttsCatalogCheckedAt,
    ),
  },
);

// === xAI Grok TTS (Official xAI vs fal) ===
route(
  'xai/grok-tts',
  'xai-undisclosed',
  'grok-tts',
  'https://docs.x.ai/developers/model-capabilities/audio/text-to-speech',
  ['text-to-speech'],
  [],
  [],
  {
    adapter: 'xai',
    status: 'documented',
    providerModelName: 'Grok TTS',
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 15_000,
        note: 'Published xAI Text to Speech tariff ($15.00 / 1M characters = $0.015 / 1,000 characters).',
      },
    ],
    source: source(
      'https://docs.x.ai/developers/model-capabilities/audio/text-to-speech',
      'Documented xAI POST /v1/tts endpoint (up to 60,000 characters per request). Live execution remains unverified.',
      ttsCatalogCheckedAt,
    ),
    pricingSource: source(
      'https://docs.x.ai/developers/pricing',
      'Published xAI Voice API Text to Speech tariff: $15.00 per 1M characters ($0.015 / 1,000 characters). Live billing reconciliation remains unverified.',
      ttsCatalogCheckedAt,
    ),
  },
);

route(
  'xai/grok-tts',
  'fal-undisclosed',
  'xai/tts/v1',
  'https://fal.ai/models/xai/tts/v1',
  ['text-to-speech'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'documented',
    providerModelName: 'xAI TTS v1',
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 15_000,
        note: 'Published fal xAI TTS tariff ($0.015 / 1,000 characters).',
      },
    ],
    source: source(
      'https://fal.ai/models/xai/tts/v1',
      'Documented fal partner xAI TTS v1 endpoint (up to 15,000 characters per request). Live execution remains unverified.',
      ttsCatalogCheckedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/xai/tts/v1',
      'Published fal list tariff: $0.015 per 1,000 characters. Live billing reconciliation remains unverified.',
      ttsCatalogCheckedAt,
    ),
  },
);

// === MiniMax Speech 2.8 HD & Turbo (MiniMax, fal, Pika, Replicate) ===
const minimaxT2aDocsUrl = 'https://platform.minimax.io/docs/api-reference/speech-t2a-http';
const minimaxPricingUrl = 'https://platform.minimax.io/docs/pricing/overview';

for (const [modelId, label, upstream, officialMicros, pikaMicros] of [
  ['minimax/speech-2.8-hd', 'MiniMax Speech 2.8 HD', 'speech-2.8-hd', 100_000, 85_000],
  ['minimax/speech-2.8-turbo', 'MiniMax Speech 2.8 Turbo', 'speech-2.8-turbo', 60_000, 51_000],
] as const) {
  const officialPer1k = officialMicros === 100_000 ? '$0.10' : '$0.06';
  const officialPer1M = officialMicros === 100_000 ? '$100' : '$60';
  const pikaPer1k = pikaMicros === 85_000 ? '$0.085' : '$0.051';
  const pikaSlug = `minimax/minimax-${upstream}/text-to-speech`;

  route(modelId, 'minimax-undisclosed', upstream, minimaxT2aDocsUrl, ['text-to-speech'], [], [], {
    adapter: 'minimax',
    status: 'documented',
    providerModelName: label,
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: officialMicros,
        note: `Published MiniMax ${label} tariff (${officialPer1M} / 1M characters = ${officialPer1k} / 1,000 characters).`,
      },
    ],
    source: source(
      minimaxT2aDocsUrl,
      `Documented MiniMax ${label} HTTP T2A (/v1/t2a_v2) endpoint. Live execution remains unverified.`,
      ttsCatalogCheckedAt,
    ),
    pricingSource: source(
      minimaxPricingUrl,
      `Published MiniMax ${label} list tariff: ${officialPer1M} / 1M characters (${officialPer1k} / 1,000 characters). Live billing reconciliation remains unverified.`,
      ttsCatalogCheckedAt,
    ),
  });

  route(
    modelId,
    'fal-undisclosed',
    `fal-ai/minimax/${upstream}`,
    `https://fal.ai/models/fal-ai/minimax/${upstream}`,
    ['text-to-speech'],
    [],
    [],
    {
      adapter: 'fal',
      status: 'documented',
      providerModelName: label,
      rates: [
        {
          resolution: '',
          operation: 'text-to-speech',
          unit: 'character-1k',
          usdMicros: officialMicros,
          note: `Published fal ${label} tariff (${officialPer1k} / 1,000 characters).`,
        },
      ],
      source: source(
        `https://fal.ai/models/fal-ai/minimax/${upstream}`,
        `Documented fal partner ${label} endpoint. Live execution remains unverified.`,
        ttsCatalogCheckedAt,
      ),
      pricingSource: source(
        `https://fal.ai/models/fal-ai/minimax/${upstream}`,
        `Published fal list tariff: ${officialPer1k} per 1,000 characters. Live billing reconciliation remains unverified.`,
        ttsCatalogCheckedAt,
      ),
    },
  );

  route(
    modelId,
    'pika-undisclosed',
    pikaSlug,
    `https://dev.pika.art/models/${pikaSlug}`,
    ['text-to-speech'],
    [],
    [],
    {
      adapter: 'pika',
      status: 'documented',
      providerModelName: label,
      rates: [
        {
          resolution: '',
          operation: 'text-to-speech',
          unit: 'character-1k',
          usdMicros: pikaMicros,
          note: `Published Pika ${label} tariff (${pikaPer1k} / 1,000 characters).`,
        },
      ],
      source: source(
        `https://dev.pika.art/models/${pikaSlug}`,
        `Documented Pika async ${label} endpoint. Live execution remains unverified.`,
        ttsCatalogCheckedAt,
      ),
      pricingSource: source(
        `https://dev.pika.art/models/${pikaSlug}/pricing`,
        `Published Pika list tariff: ${pikaPer1k} per 1,000 characters. Live billing reconciliation remains unverified.`,
        ttsCatalogCheckedAt,
      ),
    },
  );

  route(
    modelId,
    'replicate-undisclosed',
    `minimax/${upstream}`,
    `https://replicate.com/minimax/${upstream}`,
    ['text-to-speech'],
    [],
    [],
    {
      adapter: 'replicate',
      status: 'documented',
      providerModelName: label,
      rates: [
        {
          resolution: '',
          operation: 'text-to-speech',
          unit: 'character-1k',
          usdMicros: officialMicros,
          note: `Published Replicate ${label} tariff (${officialPer1k} / 1,000 input characters; labeled input tokens in Replicate billing metadata).`,
        },
      ],
      source: source(
        `https://replicate.com/minimax/${upstream}`,
        `Documented Replicate ${label} partner endpoint. Live execution remains unverified.`,
        ttsCatalogCheckedAt,
      ),
      pricingSource: source(
        `https://replicate.com/minimax/${upstream}`,
        `Published Replicate list tariff: ${officialPer1k} per 1,000 input characters (metered via MiniMax character units, displayed as input tokens on Replicate). Live billing reconciliation remains unverified.`,
        ttsCatalogCheckedAt,
      ),
    },
  );
}

// === ByteDance Seed TTS 3.0 (BytePlus Voice SG & EU + fal) ===
const byteplusSeedTtsHttpUrl =
  'https://docs.byteplus.com/en/docs/byteplusvoice/seed-tts-3-0-http-streaming';
const byteplusTtsBillingUrl = 'https://docs.byteplus.com/en/docs/byteplusvoice/TTS_Billing';

for (const [deploymentId, regionName] of [
  ['byteplus-voice-ap-southeast-1', 'Asia Pacific (Singapore)'],
  ['byteplus-voice-eu-west', 'Europe (EU)'],
] as const) {
  route(
    'bytedance/seed-tts-3.0',
    deploymentId,
    'dola-seed-tts-3.0',
    byteplusSeedTtsHttpUrl,
    ['text-to-speech'],
    [],
    [],
    {
      adapter: 'byteplus',
      status: 'documented',
      providerModelName: 'Seed TTS 3.0',
      rates: [
        {
          resolution: '',
          operation: 'text-to-speech',
          unit: 'character-1k',
          usdMicros: 20_000,
          note: 'Published BytePlus Voice TTS 3.0 pay-as-you-go tariff ($20 / 1M characters = $0.02 / 1,000 characters; Chinese characters count as 2 characters).',
        },
      ],
      source: source(
        byteplusSeedTtsHttpUrl,
        `Documented BytePlus Voice ${regionName} Seed TTS 3.0 HTTP streaming endpoint (POST /api/v3/text-to-speech/{voice_id}/streaming). Live execution remains unverified.`,
        ttsCatalogCheckedAt,
      ),
      pricingSource: source(
        byteplusTtsBillingUrl,
        'Published BytePlus Voice TTS 3.0 pay-as-you-go tariff: $20 per 1M characters ($0.02 / 1,000 characters); Chinese characters count as 2 characters and inline audio tags are billed. Live billing reconciliation remains unverified.',
        ttsCatalogCheckedAt,
      ),
    },
  );
}

route(
  'bytedance/seed-tts-3.0',
  'fal-undisclosed',
  'bytedance/seed-tts/v3',
  'https://fal.ai/models/bytedance/seed-tts/v3',
  ['text-to-speech'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'documented',
    providerModelName: 'Seed TTS 3.0',
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 20_000,
        note: 'Published fal Seed TTS 3.0 tariff ($0.02 / 1,000 input characters).',
      },
    ],
    source: source(
      'https://fal.ai/models/bytedance/seed-tts/v3',
      'Documented fal partner ByteDance Seed TTS 3.0 endpoint. Live execution remains unverified.',
      ttsCatalogCheckedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/bytedance/seed-tts/v3',
      'Published fal list tariff: $0.02 per 1,000 input text characters. Live billing reconciliation remains unverified.',
      ttsCatalogCheckedAt,
    ),
  },
);

// === ByteDance Seed Audio 1.5 (BytePlus ModelArk Singapore + fal) ===
const byteplusSeedAudioApiUrl = 'https://docs.byteplus.com/en/docs/ModelArk/generate-audio-api';
const byteplusModelArkPricingUrl = 'https://docs.byteplus.com/en/docs/modelark/model-pricing';

route(
  'bytedance/seed-audio-1.5',
  'byteplus-modelark-ap-southeast-1',
  'dola-seed-audio-1-5-261128',
  byteplusSeedAudioApiUrl,
  ['text-to-audio', 'text-to-speech'],
  [],
  [],
  {
    adapter: 'byteplus',
    status: 'documented',
    providerModelName: 'Seed Audio 1.5',
    rates: [
      {
        resolution: '',
        unit: 'output-second',
        usdMicros: 2_500,
        note: 'Published BytePlus ModelArk Seed Audio 1.5 tariff ($0.15 / output minute = $0.0025 / output-second) for text-to-audio and audio/image reference-to-audio (up to 6 minutes per request).',
      },
    ],
    source: source(
      byteplusSeedAudioApiUrl,
      'Documented official BytePlus ModelArk Singapore Seed Audio 1.5 synchronous Content Generation API (POST /api/v3/contents/generations) supporting text-to-audio and zero-shot reference vocal/image conditioning (up to 6 audio clips or 1 image). Live execution remains unverified.',
      seedAudioCheckedAt,
    ),
    pricingSource: source(
      byteplusModelArkPricingUrl,
      'Published BytePlus ModelArk Seed Audio 1.5 list tariff: $0.15 per minute ($0.0025 per output-second) for text-to-audio and non-video multimodal reference-to-audio, settled from usage.duration_ms (pre-speech-rate original output duration, max 360s = $0.90 ceiling). Live billing reconciliation remains unverified.',
      seedAudioCheckedAt,
    ),
  },
);

route(
  'bytedance/seed-audio-1.5',
  'fal-undisclosed',
  'bytedance/seed-audio-1.5/text-to-audio',
  'https://fal.ai/models/bytedance/seed-audio-1.5/text-to-audio',
  ['text-to-audio', 'text-to-speech'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'documented',
    providerModelName: 'Seed Audio 1.5',
    rates: [
      {
        resolution: '',
        unit: 'output-second',
        usdMicros: 2_500,
        note: 'Published fal Seed Audio 1.5 Text-to-Audio tariff ($0.15 / output minute = $0.0025 / output-second).',
      },
    ],
    source: source(
      'https://fal.ai/models/bytedance/seed-audio-1.5/text-to-audio',
      'Documented fal partner ByteDance Seed Audio 1.5 Text-to-Audio endpoint supporting prompt plus up to 6 reference audio clips or 1 reference image. Live execution remains unverified.',
      seedAudioCheckedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/bytedance/seed-audio-1.5/text-to-audio',
      'Published fal Seed Audio 1.5 list tariff: $0.15 per minute ($0.0025 per output-second; max 360s = $0.90 conservative reservation ceiling). Live billing reconciliation remains unverified.',
      seedAudioCheckedAt,
    ),
  },
);

// === ElevenLabs across official ElevenLabs API, Runway, fal, and Pika ===
const elevenLabsConvertUrl = 'https://elevenlabs.io/docs/api-reference/text-to-speech/convert';
const elevenLabsPricingUrl = 'https://elevenlabs.io/pricing/api';
for (const [modelId, upstreamModelId, providerModelName, usdMicros, maxChars, creditNote] of [
  ['elevenlabs/eleven-v4', 'eleven_v4', 'Eleven v4', 80_000, '100,000', '1 credit/character'],
  [
    'elevenlabs/eleven-v4-turbo',
    'eleven_v4_turbo',
    'Eleven v4 Turbo',
    40_000,
    '100,000',
    '0.5 credits/character',
  ],
  ['elevenlabs/eleven-v3', 'eleven_v3', 'Eleven v3', 80_000, '5,000', '1 credit/character'],
  [
    'elevenlabs/multilingual-v2',
    'eleven_multilingual_v2',
    'Eleven Multilingual v2',
    80_000,
    '10,000',
    '1 credit/character',
  ],
  [
    'elevenlabs/turbo-v2.5',
    'eleven_turbo_v2_5',
    'Eleven Turbo v2.5',
    40_000,
    '40,000',
    '0.5 credits/character',
  ],
  [
    'elevenlabs/flash-v2.5',
    'eleven_flash_v2_5',
    'Eleven Flash v2.5',
    40_000,
    '40,000',
    '0.5 credits/character',
  ],
] as const) {
  const usdPer1k = `$${(usdMicros / 1_000_000).toFixed(2)}`;
  route(
    modelId,
    'elevenlabs-undisclosed',
    upstreamModelId,
    elevenLabsConvertUrl,
    ['text-to-speech'],
    [],
    [],
    {
      adapter: 'elevenlabs',
      status: 'live-verified',
      liveVerification: {
        checkedAt: elevenLabsCheckedAt,
        operation: 'text-to-speech',
        resolution: '',
      },
      providerModelName,
      rates: [
        {
          resolution: '',
          operation: 'text-to-speech',
          unit: 'character-1k',
          usdMicros,
          note: `Published ElevenLabs API (ElevenAPI) ${providerModelName} tariff (${usdPer1k} / 1,000 characters; ${creditNote}).`,
        },
      ],
      source: source(
        elevenLabsConvertUrl,
        `Live-verified official ElevenLabs POST /v1/text-to-speech/{voice_id} ${providerModelName} route on ${elevenLabsCheckedAt} (text-to-speech MP3 44.1 kHz / 128 kbps via George preset; up to ${maxChars} characters per request).`,
        elevenLabsCheckedAt,
      ),
      pricingSource: source(
        elevenLabsPricingUrl,
        `Published ElevenLabs API (ElevenAPI) list tariff verified against elevenlabs.io/app/subscription/api on ${elevenLabsCheckedAt}: ${usdPer1k} per 1,000 characters (${creditNote}); verified MP3 delivery settles via published character tariff while supplier-invoice reconciliation remains independent.`,
        elevenLabsCheckedAt,
      ),
    },
  );
}
route(
  'elevenlabs/eleven-v4',
  'runway-undisclosed',
  'eleven_v4',
  runwayModelsUrl,
  ['text-to-speech'],
  [],
  [],
  {
    adapter: 'runway',
    status: 'documented',
    providerModelName: 'Eleven v4',
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 50_000,
        note: 'Published Runway Dev tariff: 5 credits / 1,000 characters ($0.05 / 1,000 characters at $0.01/credit; 1-credit minimum per generation).',
      },
    ],
    source: source(
      runwayModelsUrl,
      'Documented Runway Dev POST /v1/text_to_speech Eleven v4 route (up to 2,500 characters per request). Live execution remains unverified.',
      ttsCatalogCheckedAt,
    ),
    pricingSource: source(
      runwayPricingUrl,
      'Published Runway Dev Audio Generation Pricing: 5 credits per 1,000 characters ($0.05 / 1,000 characters, minimum 1 credit; post-Oct 12, 2026 standard rate). Live billing reconciliation remains unverified.',
      ttsCatalogCheckedAt,
    ),
  },
);

route(
  'elevenlabs/eleven-v4',
  'fal-undisclosed',
  'elevenlabs/tts/eleven-v4',
  'https://fal.ai/models/elevenlabs/tts/eleven-v4',
  ['text-to-speech'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'documented',
    providerModelName: 'Eleven v4',
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 80_000,
        note: 'Published fal Eleven v4 tariff ($0.08 / 1,000 characters).',
      },
    ],
    source: source(
      'https://fal.ai/models/elevenlabs/tts/eleven-v4',
      'Documented fal partner Eleven v4 endpoint (up to 5,000 characters per request). Live execution remains unverified.',
      ttsCatalogCheckedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/elevenlabs/tts/eleven-v4',
      'Published fal list tariff: $0.08 per 1,000 characters. Live billing reconciliation remains unverified.',
      ttsCatalogCheckedAt,
    ),
  },
);

route(
  'elevenlabs/eleven-v4',
  'pika-undisclosed',
  'elevenlabs/eleven-v4/text-to-speech',
  'https://dev.pika.art/models/elevenlabs/eleven-v4/text-to-speech',
  ['text-to-speech'],
  [],
  [],
  {
    adapter: 'pika',
    status: 'documented',
    providerModelName: 'Eleven v4',
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 84_000,
        note: 'Published Pika Eleven v4 tariff ($0.084 / 1,000 characters).',
      },
    ],
    source: source(
      'https://dev.pika.art/models/elevenlabs/eleven-v4/text-to-speech',
      'Documented Pika async Eleven v4 endpoint (up to 10,000 characters per request). Live execution remains unverified.',
      ttsCatalogCheckedAt,
    ),
    pricingSource: source(
      'https://dev.pika.art/models/elevenlabs/eleven-v4/text-to-speech/pricing',
      'Published Pika list tariff: $0.084 per 1,000 characters. Live billing reconciliation remains unverified.',
      ttsCatalogCheckedAt,
    ),
  },
);

route(
  'elevenlabs/eleven-v4-turbo',
  'runway-undisclosed',
  'eleven_v4_turbo',
  runwayModelsUrl,
  ['text-to-speech'],
  [],
  [],
  {
    adapter: 'runway',
    status: 'documented',
    providerModelName: 'Eleven v4 Turbo',
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 30_000,
        note: 'Published Runway Dev tariff: 3 credits / 1,000 characters ($0.03 / 1,000 characters at $0.01/credit; 1-credit minimum per generation).',
      },
    ],
    source: source(
      runwayModelsUrl,
      'Documented Runway Dev POST /v1/text_to_speech Eleven v4 Turbo route (up to 2,500 characters per request). Live execution remains unverified.',
      ttsCatalogCheckedAt,
    ),
    pricingSource: source(
      runwayPricingUrl,
      'Published Runway Dev Audio Generation Pricing: 3 credits per 1,000 characters ($0.03 / 1,000 characters, minimum 1 credit). Live billing reconciliation remains unverified.',
      ttsCatalogCheckedAt,
    ),
  },
);

route(
  'elevenlabs/eleven-v4-turbo',
  'fal-undisclosed',
  'elevenlabs/tts/eleven-v4-turbo',
  'https://fal.ai/models/elevenlabs/tts/eleven-v4-turbo',
  ['text-to-speech'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'documented',
    providerModelName: 'Eleven v4 Turbo',
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 40_000,
        note: 'Published fal Eleven v4 Turbo tariff ($0.04 / 1,000 characters).',
      },
    ],
    source: source(
      'https://fal.ai/models/elevenlabs/tts/eleven-v4-turbo',
      'Documented fal partner Eleven v4 Turbo endpoint (up to 5,000 characters per request). Live execution remains unverified.',
      ttsCatalogCheckedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/elevenlabs/tts/eleven-v4-turbo',
      'Published fal list tariff: $0.04 per 1,000 characters. Live billing reconciliation remains unverified.',
      ttsCatalogCheckedAt,
    ),
  },
);

route(
  'elevenlabs/eleven-v4-turbo',
  'pika-undisclosed',
  'elevenlabs/eleven-v4-turbo/text-to-speech',
  'https://dev.pika.art/models/elevenlabs/eleven-v4-turbo/text-to-speech',
  ['text-to-speech'],
  [],
  [],
  {
    adapter: 'pika',
    status: 'documented',
    providerModelName: 'Eleven v4 Turbo',
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 42_000,
        note: 'Published Pika Eleven v4 Turbo tariff ($0.042 / 1,000 characters).',
      },
    ],
    source: source(
      'https://dev.pika.art/models/elevenlabs/eleven-v4-turbo/text-to-speech',
      'Documented Pika async Eleven v4 Turbo endpoint (up to 10,000 characters per request). Live execution remains unverified.',
      ttsCatalogCheckedAt,
    ),
    pricingSource: source(
      'https://dev.pika.art/models/elevenlabs/eleven-v4-turbo/text-to-speech/pricing',
      'Published Pika list tariff: $0.042 per 1,000 characters. Live billing reconciliation remains unverified.',
      ttsCatalogCheckedAt,
    ),
  },
);

route(
  'elevenlabs/eleven-v3',
  'fal-undisclosed',
  'fal-ai/elevenlabs/tts/eleven-v3',
  'https://fal.ai/models/fal-ai/elevenlabs/tts/eleven-v3',
  ['text-to-speech'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'documented',
    providerModelName: 'Eleven v3',
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 100_000,
        note: 'Published fal Eleven v3 tariff ($0.10 / 1,000 characters).',
      },
    ],
    source: source(
      'https://fal.ai/models/fal-ai/elevenlabs/tts/eleven-v3',
      'Documented fal partner Eleven v3 endpoint (up to 5,000 characters per request). Live execution remains unverified.',
      ttsCatalogCheckedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/fal-ai/elevenlabs/tts/eleven-v3',
      'Published fal list tariff: $0.10 per 1,000 characters. Live billing reconciliation remains unverified.',
      ttsCatalogCheckedAt,
    ),
  },
);

route(
  'elevenlabs/eleven-v3',
  'runway-undisclosed',
  'eleven_v3',
  runwayModelsUrl,
  ['text-to-speech'],
  [],
  [],
  {
    adapter: 'runway',
    status: 'documented',
    providerModelName: 'Eleven v3',
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 200_000,
        note: 'Published Runway Dev tariff: 1 credit / 50 characters ($0.20 / 1,000 characters at $0.01/credit; 1-credit minimum).',
      },
    ],
    source: source(
      runwayModelsUrl,
      'Documented Runway Dev POST /v1/text_to_speech Eleven v3 route. Live execution remains unverified.',
      ttsCatalogCheckedAt,
    ),
    pricingSource: source(
      runwayPricingUrl,
      'Published Runway Dev Audio Generation Pricing: 1 credit per 50 characters ($0.20 / 1,000 characters, minimum 1 credit). Live billing reconciliation remains unverified.',
      ttsCatalogCheckedAt,
    ),
  },
);

route(
  'elevenlabs/multilingual-v2',
  'fal-undisclosed',
  'fal-ai/elevenlabs/tts/multilingual-v2',
  'https://fal.ai/models/fal-ai/elevenlabs/tts/multilingual-v2',
  ['text-to-speech'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'documented',
    providerModelName: 'Eleven Multilingual v2',
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 100_000,
        note: 'Published fal Eleven Multilingual v2 tariff ($0.10 / 1,000 characters).',
      },
    ],
    source: source(
      'https://fal.ai/models/fal-ai/elevenlabs/tts/multilingual-v2',
      'Documented fal partner Eleven Multilingual v2 endpoint. Live execution remains unverified.',
      ttsCatalogCheckedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/fal-ai/elevenlabs/tts/multilingual-v2',
      'Published fal list tariff: $0.10 per 1,000 characters. Live billing reconciliation remains unverified.',
      ttsCatalogCheckedAt,
    ),
  },
);

route(
  'elevenlabs/multilingual-v2',
  'pika-undisclosed',
  'elevenlabs/eleven-multilingual-v2/text-to-speech',
  'https://dev.pika.art/models/elevenlabs/eleven-multilingual-v2/text-to-speech',
  ['text-to-speech'],
  [],
  [],
  {
    adapter: 'pika',
    status: 'documented',
    providerModelName: 'Eleven Multilingual v2',
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 105_000,
        note: 'Published Pika Eleven Multilingual v2 tariff ($0.105 / 1,000 characters).',
      },
    ],
    source: source(
      'https://dev.pika.art/models/elevenlabs/eleven-multilingual-v2/text-to-speech',
      'Documented Pika async Eleven Multilingual v2 endpoint. Live execution remains unverified.',
      ttsCatalogCheckedAt,
    ),
    pricingSource: source(
      'https://dev.pika.art/models/elevenlabs/eleven-multilingual-v2/text-to-speech/pricing',
      'Published Pika list tariff: $0.105 per 1,000 characters. Live billing reconciliation remains unverified.',
      ttsCatalogCheckedAt,
    ),
  },
);

route(
  'elevenlabs/multilingual-v2',
  'runway-undisclosed',
  'eleven_multilingual_v2',
  runwayModelsUrl,
  ['text-to-speech'],
  [],
  [],
  {
    adapter: 'runway',
    status: 'documented',
    providerModelName: 'Eleven Multilingual v2',
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 200_000,
        note: 'Published Runway Dev tariff: 1 credit / 50 characters ($0.20 / 1,000 characters at $0.01/credit).',
      },
    ],
    source: source(
      runwayModelsUrl,
      'Documented Runway Dev POST /v1/text_to_speech Eleven Multilingual v2 route (up to 1,000 characters per request). Live execution remains unverified.',
      ttsCatalogCheckedAt,
    ),
    pricingSource: source(
      runwayPricingUrl,
      'Published Runway Dev Audio Generation Pricing: 1 credit per 50 characters ($0.20 / 1,000 characters). Live billing reconciliation remains unverified.',
      ttsCatalogCheckedAt,
    ),
  },
);

route(
  'elevenlabs/turbo-v2.5',
  'fal-undisclosed',
  'fal-ai/elevenlabs/tts/turbo-v2.5',
  'https://fal.ai/models/fal-ai/elevenlabs/tts/turbo-v2.5',
  ['text-to-speech'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'documented',
    providerModelName: 'Eleven Turbo v2.5',
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 50_000,
        note: 'Published fal Eleven Turbo v2.5 tariff ($0.05 / 1,000 characters).',
      },
    ],
    source: source(
      'https://fal.ai/models/fal-ai/elevenlabs/tts/turbo-v2.5',
      'Documented fal partner Eleven Turbo v2.5 endpoint. Live execution remains unverified.',
      ttsCatalogCheckedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/fal-ai/elevenlabs/tts/turbo-v2.5',
      'Published fal list tariff: $0.05 per 1,000 characters. Live billing reconciliation remains unverified.',
      ttsCatalogCheckedAt,
    ),
  },
);

route(
  'elevenlabs/turbo-v2.5',
  'pika-undisclosed',
  'elevenlabs/eleven-turbo-v2-5/text-to-speech',
  'https://dev.pika.art/models/elevenlabs/eleven-turbo-v2-5/text-to-speech',
  ['text-to-speech'],
  [],
  [],
  {
    adapter: 'pika',
    status: 'documented',
    providerModelName: 'Eleven Turbo v2.5',
    rates: [
      {
        resolution: '',
        operation: 'text-to-speech',
        unit: 'character-1k',
        usdMicros: 53_000,
        note: 'Published Pika Eleven Turbo v2.5 tariff ($0.053 / 1,000 characters).',
      },
    ],
    source: source(
      'https://dev.pika.art/models/elevenlabs/eleven-turbo-v2-5/text-to-speech',
      'Documented Pika async Eleven Turbo v2.5 endpoint. Live execution remains unverified.',
      ttsCatalogCheckedAt,
    ),
    pricingSource: source(
      'https://dev.pika.art/models/elevenlabs/eleven-turbo-v2-5/text-to-speech/pricing',
      'Published Pika list tariff: $0.053 per 1,000 characters. Live billing reconciliation remains unverified.',
      ttsCatalogCheckedAt,
    ),
  },
);

routes.push(...atlasCloudRoutes);

// Official Meta Model API Muse Video 2 (muse-video-2.0) across all five video operations.
route(
  'meta/muse-video-2',
  'meta-undisclosed',
  'muse-video-2.0',
  'https://dev.meta.ai/docs/muse-video',
  ['text-to-video', 'image-to-video', 'reference-to-video', 'video-edit', 'video-extend'],
  ['720p'],
  durations(4, 30),
  {
    adapter: 'meta',
    status: 'live-verified',
    liveVerification: {
      checkedAt: museVideoCheckedAt,
      operation: 'text-to-video',
      resolution: '720p',
      duration: 4,
    },
    providerModelName: 'Muse Video 2',
    rates: (['text-to-video', 'image-to-video'] as const).map((operation) => ({
      operation,
      resolution: '720p',
      unit: 'output-second' as const,
      usdMicros: 80_000,
      note: 'Official Meta Model API Muse Video 2 output-second list tariff ($0.08/sec at 720p; native audio, reference images, and reference audio included). Input video seconds on reference-to-video, video-edit, and video-extend are billed additionally at $0.08/sec.',
    })),
    pricingSource: source(
      'https://dev.meta.ai/docs/pricing-rate-limits',
      'Official Meta Model API Muse Video 2 (muse-video-2.0) list tariff: $0.08/sec generated video at 720p plus $0.08/sec input video (reference_videos or previous_video); native audio, reference images, and reference audio are included. Bounded managed reservations apply when input video is present.',
      museVideoCheckedAt,
    ),
    source: source(
      'https://dev.meta.ai/docs/api-reference/videos/create-video',
      'Official Meta Model API POST /v1/videos JSON endpoint for muse-video-2.0 (720p 24fps H.264/AAC MP4, 4–30s, up to 20 reference images, 5 reference videos <= 30s total, 5 reference audio clips). Live-verified for 720p 4s text-to-video on 2026-12-16; image-to-video, reference-to-video, video-edit, video-extend, and longer durations remain documented.',
      museVideoCheckedAt,
    ),
  },
);

// Documented and executable fal.ai Muse Video 2 routes across all five queue endpoints.
for (const [operation, suffix] of [
  ['text-to-video', 'text-to-video'],
  ['image-to-video', 'image-to-video'],
  ['reference-to-video', 'reference-to-video'],
  ['video-edit', 'video-to-video'],
  ['video-extend', 'continue-video'],
] as const) {
  const upstream = `meta/muse-video-2/${suffix}`;
  const isVerifiedFalMuse = operation === 'text-to-video';
  const priced =
    operation === 'text-to-video' ||
    operation === 'image-to-video' ||
    operation === 'reference-to-video';
  routes.push({
    id: `fal-undisclosed/${upstream}`,
    modelId: 'meta/muse-video-2',
    deploymentId: 'fal-undisclosed',
    upstreamModelId: upstream,
    providerModelName: 'Muse Video 2',
    operations: [operation],
    resolutions: ['720p'],
    durations: durations(4, 30),
    fidelity: 'unknown',
    adapter: 'fal',
    status: isVerifiedFalMuse ? 'live-verified' : 'documented',
    ...(isVerifiedFalMuse
      ? {
          liveVerification: {
            checkedAt: museVideoCheckedAt,
            operation: 'text-to-video' as const,
            resolution: '720p',
            duration: 4,
          },
        }
      : {}),
    rates: priced
      ? [
          {
            operation,
            resolution: '720p',
            unit: 'output-second' as const,
            usdMicros: 80_000,
            note: 'Published fal Muse Video 2 output-second list tariff ($0.08/sec at 720p; native audio, input frame, reference images, and reference audio unbilled).',
          },
        ]
      : [],
    pricingSource: source(
      `https://fal.ai/models/${upstream}`,
      priced
        ? 'Published fal Muse Video 2 list tariff: $0.08/sec generated video at 720p (4–30s); native audio, reference images, and reference audio incur no extra charge.'
        : 'Published fal Muse Video 2 video-to-video / continue-video list tariff: $0.08/sec of input video processed (up to 30s total) plus $0.08/sec of output video generated at 720p, quoted with conservative managed reservations.',
      museVideoCheckedAt,
    ),
    source: source(
      `https://fal.ai/models/${upstream}/api`,
      isVerifiedFalMuse
        ? 'Explicit fal Muse Video 2 queue endpoint OpenAPI schema checked (720p 4–30s, prompt up to 32,000 chars or 31,964 on image-to-video). Live-verified for 720p 4s text-to-video on 2026-12-16; image-to-video, reference-to-video, video-edit, video-extend, and longer durations remain documented.'
        : 'Explicit fal Muse Video 2 queue endpoint OpenAPI schema checked (720p 4–30s, prompt up to 32,000 chars or 31,964 on image-to-video); not live-verified.',
      museVideoCheckedAt,
    ),
  });
}

// Documented and executable Pika API Muse Video 2 routes across all five endpoints.
const pikaMuseVideoCheckedAt = '2026-12-17';
for (const [operation, suffix] of [
  ['text-to-video', 'text-to-video'],
  ['image-to-video', 'image-to-video'],
  ['reference-to-video', 'reference-to-video'],
  ['video-edit', 'video-to-video'],
  ['video-extend', 'video-extension'],
] as const) {
  const upstream = `meta/muse-video-2.0/${suffix}`;
  const priced =
    operation === 'text-to-video' ||
    operation === 'image-to-video' ||
    operation === 'reference-to-video';
  routes.push({
    id: `pika-undisclosed/${upstream}`,
    modelId: 'meta/muse-video-2',
    deploymentId: 'pika-undisclosed',
    upstreamModelId: upstream,
    providerModelName: 'Muse Video 2',
    operations: [operation],
    resolutions: ['720p'],
    durations: durations(4, 30),
    fidelity: 'unknown',
    adapter: 'pika',
    status: 'documented',
    rates: priced
      ? [
          {
            operation,
            resolution: '720p',
            unit: 'output-second' as const,
            usdMicros: 88_000,
            note: 'Published Pika Muse Video 2 output-second list tariff ($0.088/sec at 720p; native audio, input frame, reference images, and reference audio unbilled). Only successful runs are charged.',
          },
        ]
      : [],
    pricingSource: source(
      `https://dev.pika.art/models/${upstream}/pricing`,
      priced
        ? 'Published Pika Muse Video 2 list tariff: $0.088/sec generated video at 720p (4–30s); native audio, reference images, and reference audio incur no extra charge.'
        : 'Published Pika Muse Video 2 video-to-video / video-extension list tariff: $0.088/sec of input video processed (up to 30s total) plus $0.088/sec of output video generated at 720p, quoted with conservative managed reservations and settled against authoritative Pika billing.charge_micro_usd.',
      pikaMuseVideoCheckedAt,
    ),
    source: source(
      `https://dev.pika.art/models/${upstream}/api`,
      'Explicit Pika Muse Video 2 API schema checked (720p 4–30s, explicit aspect_ratio 16:9/9:16/4:3/3:4/1:1/21:9, up to 20 reference images and 5 audio clips; video_urls 1–5 on video-to-video, video_url on video-extension); not live-verified.',
      pikaMuseVideoCheckedAt,
    ),
  });
}

// === 3D Generation & Post-Processing Routes (verified 2026-12-16; 16 live-verified 2026-12-25) ===
route(
  'tripo/tripo-h3.5',
  'fal-undisclosed',
  'tripo3d/h3.5',
  'https://fal.ai/models/tripo3d/h3.5/text-to-3d',
  ['text-to-3d', 'image-to-3d'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'live-verified',
    liveVerification: {
      checkedAt: threeDWorldVerifiedAt,
      operation: 'text-to-3d',
      resolution: '',
    },
    providerModelName: 'Tripo H3.5',
    upstreamEndpoints: {
      'text-to-3d': 'tripo3d/h3.5/text-to-3d',
      'image-to-3d': 'tripo3d/h3.5/image-to-3d',
    },
    rates: [
      {
        resolution: '',
        unit: 'model',
        usdMicros: 400_000,
        note: 'Published fal Tripo H3.5 standard textured default ($0.40 / model; $0.30 untextured, $0.50 detailed 2K, $0.60 extreme 8K, +$0.15 detailed geometry).',
      },
    ],
    source: source(
      'https://fal.ai/models/tripo3d/h3.5/text-to-3d',
      'fal Tripo H3.5 endpoints (text-to-3d, image-to-3d, and 2–4 view multiview-to-3d); hosted live-verified on 2026-12-25 for standard textured text-to-3d .glb delivery ($0.40 settled). image-to-3d and multiview remain documented.',
      threeDWorldVerifiedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/tripo3d/h3.5/llms.txt',
      'Published fal Tripo H3.5 additive tariff ($0.30–$0.75 / model; $0.40 standard textured default).',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'tripo/tripo-h3.1',
  'fal-undisclosed',
  'tripo3d/h3.1',
  'https://fal.ai/models/tripo3d/h3.1/text-to-3d',
  ['text-to-3d', 'image-to-3d'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'live-verified',
    liveVerification: {
      checkedAt: threeDWorldVerifiedAt,
      operation: 'text-to-3d',
      resolution: '',
    },
    providerModelName: 'Tripo H3.1',
    upstreamEndpoints: {
      'text-to-3d': 'tripo3d/h3.1/text-to-3d',
      'image-to-3d': 'tripo3d/h3.1/image-to-3d',
    },
    rates: [
      {
        resolution: '',
        operation: 'text-to-3d',
        unit: 'model',
        usdMicros: 200_000,
        note: 'Published fal Tripo H3.1 text-to-3d standard textured default ($0.20 / model; $0.10 untextured, $0.30 HD, +$0.20 detailed geometry).',
      },
      {
        resolution: '',
        operation: 'image-to-3d',
        unit: 'model',
        usdMicros: 300_000,
        note: 'Published fal Tripo H3.1 image-to-3d / multiview standard textured default ($0.30 / model; $0.20 untextured, $0.40 HD, +$0.20 detailed geometry).',
      },
    ],
    source: source(
      'https://fal.ai/models/tripo3d/h3.1/text-to-3d',
      'fal Tripo H3.1 endpoints (text-to-3d, image-to-3d, and 2–4 view multiview-to-3d; quad gated off so output remains .glb); hosted live-verified on 2026-12-25 for standard textured text-to-3d .glb delivery ($0.20 settled). image-to-3d and multiview remain documented.',
      threeDWorldVerifiedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/tripo3d/h3.1/text-to-3d/llms.txt',
      'Published fal Tripo H3.1 tariff ($0.10–$0.50 text-to-3d; $0.20–$0.60 image-to-3d without FBX quad).',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'tripo/tripo-h3.1',
  'runway-undisclosed',
  'tripo3d_h3_1',
  runwayModelsUrl,
  ['text-to-3d', 'image-to-3d'],
  [],
  [],
  {
    adapter: 'runway',
    status: 'documented',
    providerModelName: 'Tripo H3.1',
    rates: [
      {
        resolution: '',
        operation: 'text-to-3d',
        unit: 'model',
        usdMicros: 200_000,
        note: 'Published Runway Dev tripo3d_h3_1 text-to-3d standard default: 20 credits ($0.20; 10 cr untextured, 30 cr HD, +20 cr detailed geometry).',
      },
      {
        resolution: '',
        operation: 'image-to-3d',
        unit: 'model',
        usdMicros: 300_000,
        note: 'Published Runway Dev tripo3d_h3_1 image-to-3d / multiview standard default: 30 credits ($0.30; 20 cr untextured, 40 cr HD, +20 cr detailed geometry).',
      },
    ],
    source: source(
      runwayModelsUrl,
      'Documented Runway Dev POST /v1/text_to_mesh and POST /v1/image_to_mesh tripo3d_h3_1 route (1–4 views, direct .glb output). Live execution remains unverified.',
      threeDWorldCheckedAt,
    ),
    pricingSource: source(
      runwayPricingUrl,
      'Published Runway Dev 3D Mesh Pricing: $0.01/credit (10–50 credits text-to-3d; 20–60 credits image-to-3d).',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'meshy/meshy-7.5',
  'fal-undisclosed',
  'meshy/v7.5',
  'https://fal.ai/models/meshy/v7.5/text-to-3d',
  ['text-to-3d', 'image-to-3d'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'live-verified',
    liveVerification: {
      checkedAt: threeDWorldVerifiedAt,
      operation: 'text-to-3d',
      resolution: '',
    },
    providerModelName: 'Meshy 7.5',
    upstreamEndpoints: {
      'text-to-3d': 'meshy/v7.5/text-to-3d',
      'image-to-3d': 'meshy/v7.5/image-to-3d',
    },
    rates: [
      {
        resolution: '',
        unit: 'model',
        usdMicros: 1_200_000,
        note: 'Published fal Meshy 7.5 textured 2K/4K default ($1.20 / model; $0.80 untextured, $1.40 8K, +$0.20 high geometry; PBR included).',
      },
    ],
    source: source(
      'https://fal.ai/models/meshy/v7.5/text-to-3d',
      'fal Meshy 7.5 endpoints (text-to-3d, image-to-3d, and 2–4 view multi-image-to-3d); hosted live-verified on 2026-12-25 for textured 2K text-to-3d .glb delivery ($1.20 settled). image-to-3d and multi-image remain documented.',
      threeDWorldVerifiedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/meshy/v7.5/text-to-3d/llms.txt',
      'Published fal Meshy 7.5 tariff ($0.80 untextured, $1.20 textured 2K/4K, $1.40 8K, +$0.20 Ultra geometry).',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'meshy/meshy-7-retexture',
  'fal-undisclosed',
  'meshy/v7/retexture',
  'https://fal.ai/models/meshy/v7/retexture',
  ['3d-retexture'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'live-verified',
    liveVerification: {
      checkedAt: threeDWorldVerifiedAt,
      operation: '3d-retexture',
      resolution: '',
    },
    providerModelName: 'Meshy 7 Retexture',
    rates: [
      {
        resolution: '',
        operation: '3d-retexture',
        unit: 'model',
        usdMicros: 300_000,
        note: 'Published fal Meshy 7 Retexture 2K/4K default ($0.30 / model; $0.45 at 8K; PBR included).',
      },
    ],
    source: source(
      'https://fal.ai/models/meshy/v7/retexture',
      'fal Meshy 7 Retexture 3D-to-3D endpoint; hosted live-verified on 2026-12-25 for 2K PBR 3d-retexture .glb delivery ($0.30 settled). 8K mode remains documented.',
      threeDWorldVerifiedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/meshy/v7/retexture/llms.txt',
      'Published fal Meshy 7 Retexture tariff: $0.30 (2K/4K) or $0.45 (8K) per model.',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'meshy/meshy-rigging',
  'fal-undisclosed',
  'meshy/rigging',
  'https://fal.ai/models/meshy/rigging',
  ['3d-rig'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'live-verified',
    liveVerification: {
      checkedAt: threeDWorldVerifiedAt,
      operation: '3d-rig',
      resolution: '',
    },
    providerModelName: 'Meshy Rigging',
    rates: [
      {
        resolution: '',
        operation: '3d-rig',
        unit: 'model',
        usdMicros: 200_000,
        note: 'Published fal Meshy Rigging tariff ($0.20 / rigged .glb model).',
      },
    ],
    source: source(
      'https://fal.ai/models/meshy/rigging',
      'fal Meshy Rigging 3D-to-3D endpoint; hosted live-verified on 2026-12-25 for humanoid 3d-rig .glb delivery (24 skeleton joints + animation clip, $0.20 settled).',
      threeDWorldVerifiedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/meshy/rigging/llms.txt',
      'Published fal Meshy Rigging tariff: $0.20 flat per rigged model.',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'bytedance/seed3d-3.0',
  'fal-undisclosed',
  'bytedance/seed3d/v3',
  'https://fal.ai/models/bytedance/seed3d/v3',
  ['image-to-3d', '3d-retexture'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'live-verified',
    liveVerification: {
      checkedAt: threeDWorldVerifiedAt,
      operation: 'image-to-3d',
      resolution: '',
    },
    providerModelName: 'Seed3D 3.0',
    upstreamEndpoints: {
      'image-to-3d': 'bytedance/seed3d/v3',
      '3d-retexture': 'bytedance/seed3d/v3/texture',
    },
    rates: [],
    source: source(
      'https://fal.ai/models/bytedance/seed3d/v3',
      'fal ByteDance Seed3D 3.0 image-to-3d (1–6 views) and 3d-retexture endpoints; hosted live-verified on 2026-12-25 for single-view textured 4K image-to-3d .glb delivery ($0.456 settled via FAL_BILLING_KEY). Multi-view and 3d-retexture remain documented.',
      threeDWorldVerifiedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/bytedance/seed3d/v3/llms.txt',
      'Published fal Seed3D 3.0 token tariff: $0.012 / 1K tokens (~$0.504 standard+4K image-to-3d; ~$0.288 4K / ~$0.432 8K retexture; 15% conservative hold settled via FAL_BILLING_KEY).',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'tencent/hunyuan-3d-3.6',
  'fal-undisclosed',
  'hunyuan-3d/v3.6',
  'https://fal.ai/models/hunyuan-3d/v3.6/text-to-3d',
  ['text-to-3d', 'image-to-3d'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'documented',
    providerModelName: 'Hunyuan 3D 3.6',
    upstreamEndpoints: {
      'text-to-3d': 'hunyuan-3d/v3.6/text-to-3d',
      'image-to-3d': 'hunyuan-3d/v3.6/image-to-3d',
    },
    rates: [
      {
        resolution: '',
        operation: 'text-to-3d',
        unit: 'model',
        usdMicros: 1_400_000,
        note: 'Published fal Hunyuan 3D 3.6 text-to-3d Normal default ($1.40 / model; $0.60 Geometry untextured; 8K textures +$0.10).',
      },
      {
        resolution: '',
        operation: 'image-to-3d',
        unit: 'model',
        usdMicros: 1_300_000,
        note: 'Published fal Hunyuan 3D 3.6 single-view image-to-3d Normal default ($1.30 / model; $0.50 Geometry; multi-view $1.70 Normal / $0.50 Geometry; 8K textures +$0.10).',
      },
    ],
    source: source(
      'https://fal.ai/models/hunyuan-3d/v3.6/text-to-3d',
      'Documented fal Hunyuan 3D 3.6 endpoints (text-to-3d and 1–8 view image-to-3d up to 2M faces / 8K textures). Live execution remains unverified.',
      threeDWorldCheckedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/hunyuan-3d/v3.6/text-to-3d/llms.txt',
      'Published fal Hunyuan 3D 3.6 tariff ($0.50–$1.80 / model).',
      falHunyuan3dCheckedAt,
    ),
  },
);

route(
  'tencent/hunyuan-3d-3.6',
  'replicate-undisclosed',
  'tencent/hunyuan-3d-3.6',
  'https://replicate.com/tencent/hunyuan-3d-3.6',
  ['text-to-3d', 'image-to-3d'],
  [],
  [],
  {
    adapter: 'replicate',
    status: 'live-verified',
    liveVerification: {
      checkedAt: threeDWorldVerifiedAt,
      operation: 'text-to-3d',
      resolution: '',
    },
    providerModelName: 'Hunyuan 3D 3.6',
    rates: [
      {
        resolution: '',
        unit: 'model',
        usdMicros: 500_000,
        note: 'Published official Replicate Hunyuan 3D 3.6 Normal default ($0.50 / model; $0.30 Geometry; +$0.20 PBR; +$0.20 custom faceCount).',
      },
    ],
    source: source(
      'https://replicate.com/tencent/hunyuan-3d-3.6',
      'Official Replicate tencent/hunyuan-3d-3.6 route (text-to-3d or single-image image-to-3d); hosted live-verified on 2026-12-25 for Normal textured text-to-3d .glb delivery ($0.50 settled). image-to-3d and custom faceCount remain documented.',
      threeDWorldVerifiedAt,
    ),
    pricingSource: source(
      'https://replicate.com/tencent/hunyuan-3d-3.6',
      'Published official Replicate Hunyuan 3D 3.6 tiered tariff ($0.30–$0.90 / model).',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'tencent/hunyuan-3d-3.1-pro',
  'fal-undisclosed',
  'fal-ai/hunyuan-3d/v3.1/pro',
  'https://fal.ai/models/fal-ai/hunyuan-3d/v3.1/pro/text-to-3d',
  ['text-to-3d', 'image-to-3d'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'live-verified',
    liveVerification: {
      checkedAt: threeDWorldVerifiedAt,
      operation: 'text-to-3d',
      resolution: '',
    },
    providerModelName: 'Hunyuan 3D 3.1 Pro',
    upstreamEndpoints: {
      'text-to-3d': 'fal-ai/hunyuan-3d/v3.1/pro/text-to-3d',
      'image-to-3d': 'fal-ai/hunyuan-3d/v3.1/pro/image-to-3d',
    },
    rates: [
      {
        resolution: '',
        unit: 'model',
        usdMicros: 500_000,
        note: 'Published fal Hunyuan 3D 3.1 Pro base ($0.50 / model; $0.30 Geometry; +$0.20 PBR, +$0.20 multi-view, +$0.20 custom faceCount).',
      },
    ],
    source: source(
      'https://fal.ai/models/fal-ai/hunyuan-3d/v3.1/pro/text-to-3d',
      'fal Hunyuan 3D 3.1 Pro endpoints (text-to-3d and 1–8 view image-to-3d); hosted live-verified on 2026-12-25 for textured text-to-3d .glb delivery ($0.375 settled). image-to-3d and PBR add-on remain documented.',
      threeDWorldVerifiedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/fal-ai/hunyuan-3d/v3.1/pro/text-to-3d/llms.txt',
      'Published fal Hunyuan 3D 3.1 Pro additive tariff ($0.30–$1.10 / model).',
      falHunyuan3dCheckedAt,
    ),
  },
);

route(
  'tencent/hunyuan-3d-3.1-pro',
  'runway-undisclosed',
  'hunyuan_3d_3_1_pro',
  runwayModelsUrl,
  ['text-to-3d', 'image-to-3d'],
  [],
  [],
  {
    adapter: 'runway',
    status: 'documented',
    providerModelName: 'Hunyuan 3D 3.1 Pro',
    rates: [
      {
        resolution: '',
        unit: 'model',
        usdMicros: 380_000,
        note: 'Published Runway Dev hunyuan_3d_3_1_pro base: 38 credits ($0.38; +15 cr each for PBR, multi-view, custom faceCount, rounded up once to 38/53/68/83 cr).',
      },
    ],
    source: source(
      runwayModelsUrl,
      'Documented Runway Dev POST /v1/text_to_mesh and POST /v1/image_to_mesh hunyuan_3d_3_1_pro route (1–8 views, direct .glb). Live execution remains unverified.',
      threeDWorldCheckedAt,
    ),
    pricingSource: source(
      runwayPricingUrl,
      'Published Runway Dev 3D Mesh Pricing: 38–83 credits ($0.38–$0.83 / model).',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'tencent/hunyuan-3d-3.1-pro',
  'replicate-undisclosed',
  'tencent/hunyuan-3d-3.1',
  'https://replicate.com/tencent/hunyuan-3d-3.1',
  ['text-to-3d', 'image-to-3d'],
  [],
  [],
  {
    adapter: 'replicate',
    status: 'documented',
    providerModelName: 'Hunyuan 3D 3.1',
    rates: [
      {
        resolution: '',
        unit: 'model',
        usdMicros: 500_000,
        note: 'Published official Replicate Hunyuan 3D 3.1 base tariff ($0.50 / model; PBR and custom faceCount gated pending multiplier documentation).',
      },
    ],
    source: source(
      'https://replicate.com/tencent/hunyuan-3d-3.1',
      'Documented official Replicate tencent/hunyuan-3d-3.1 route (text-to-3d or single-image image-to-3d; PBR/custom faceCount gated). Live execution remains unverified.',
      threeDWorldCheckedAt,
    ),
    pricingSource: source(
      'https://replicate.com/tencent/hunyuan-3d-3.1',
      'Published official Replicate Hunyuan 3D 3.1 base unit tariff ($0.50 / model).',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'tencent/hunyuan-3d-3.1-rapid',
  'fal-undisclosed',
  'fal-ai/hunyuan-3d/v3.1/rapid',
  'https://fal.ai/models/fal-ai/hunyuan-3d/v3.1/rapid/text-to-3d',
  ['text-to-3d', 'image-to-3d'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'live-verified',
    liveVerification: {
      checkedAt: threeDWorldVerifiedAt,
      operation: 'text-to-3d',
      resolution: '',
    },
    providerModelName: 'Hunyuan 3D 3.1 Rapid',
    upstreamEndpoints: {
      'text-to-3d': 'fal-ai/hunyuan-3d/v3.1/rapid/text-to-3d',
      'image-to-3d': 'fal-ai/hunyuan-3d/v3.1/rapid/image-to-3d',
    },
    rates: [
      {
        resolution: '',
        unit: 'model',
        usdMicros: 300_000,
        note: 'Published fal Hunyuan 3D 3.1 Rapid flat geometry-only GLB tariff ($0.30 / model).',
      },
    ],
    source: source(
      'https://fal.ai/models/fal-ai/hunyuan-3d/v3.1/rapid/text-to-3d',
      'fal Hunyuan 3D 3.1 Rapid endpoints (geometry-only GLB mode via enable_geometry: true; text-to-3d returns model_urls.glb, image-to-3d returns model_glb); hosted live-verified on 2026-12-25 for geometry-only (texture: false, prompt <= 200 chars) text-to-3d .glb delivery ($0.225 settled). image-to-3d remains documented.',
      threeDWorldVerifiedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/fal-ai/hunyuan-3d/v3.1/rapid/text-to-3d/llms.txt',
      'Published fal Hunyuan 3D 3.1 Rapid tariff ($0.30 / model in geometry-only GLB mode).',
      falHunyuan3dCheckedAt,
    ),
  },
);

route(
  'hyper3d/rodin-2.5',
  'fal-undisclosed',
  'fal-ai/hyper3d/rodin/v2.5',
  'https://fal.ai/models/fal-ai/hyper3d/rodin/v2.5/text-to-3d',
  ['text-to-3d', 'image-to-3d'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'live-verified',
    liveVerification: {
      checkedAt: threeDWorldVerifiedAt,
      operation: 'text-to-3d',
      resolution: '',
    },
    providerModelName: 'Rodin V2.5',
    upstreamEndpoints: {
      'text-to-3d': 'fal-ai/hyper3d/rodin/v2.5/text-to-3d',
      'image-to-3d': 'fal-ai/hyper3d/rodin/v2.5',
    },
    rates: [
      {
        resolution: '',
        unit: 'model',
        usdMicros: 400_000,
        note: 'Published fal Rodin V2.5 base ($0.40 / model; $1.20 with geometryQuality "ultra" / HighPack).',
      },
    ],
    source: source(
      'https://fal.ai/models/fal-ai/hyper3d/rodin/v2.5/text-to-3d',
      'fal Hyper3D Rodin V2.5 endpoints (text-to-3d and 1–5 view image-to-3d); hosted live-verified on 2026-12-25 for base text-to-3d .glb delivery ($0.40 settled). image-to-3d and HighPack remain documented.',
      threeDWorldVerifiedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/fal-ai/hyper3d/rodin/v2.5/llms.txt',
      'Published fal Rodin V2.5 tariff: $0.40 base or $1.20 with HighPack.',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'hyper3d/rodin-2.5-fast',
  'fal-undisclosed',
  'fal-ai/hyper3d/rodin/v2.5/fast',
  'https://fal.ai/models/fal-ai/hyper3d/rodin/v2.5/text-to-3d/fast',
  ['text-to-3d', 'image-to-3d'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'live-verified',
    liveVerification: {
      checkedAt: threeDWorldVerifiedAt,
      operation: 'text-to-3d',
      resolution: '',
    },
    providerModelName: 'Rodin V2.5 Fast',
    upstreamEndpoints: {
      'text-to-3d': 'fal-ai/hyper3d/rodin/v2.5/text-to-3d/fast',
      'image-to-3d': 'fal-ai/hyper3d/rodin/v2.5/fast',
    },
    rates: [
      {
        resolution: '',
        unit: 'model',
        usdMicros: 100_000,
        note: 'Published fal Rodin V2.5 Fast flat tariff ($0.10 / model; capped at 20K faces).',
      },
    ],
    source: source(
      'https://fal.ai/models/fal-ai/hyper3d/rodin/v2.5/text-to-3d/fast',
      'fal Hyper3D Rodin V2.5 Fast endpoints (text-to-3d and 1–5 view image-to-3d); hosted live-verified on 2026-12-25 for text-to-3d .glb delivery ($0.10 settled). image-to-3d remains documented.',
      threeDWorldVerifiedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/fal-ai/hyper3d/rodin/v2.5/fast/llms.txt',
      'Published fal Rodin V2.5 Fast flat tariff: $0.10 per model.',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'hyper3d/rodin-2',
  'fal-undisclosed',
  'fal-ai/hyper3d/rodin/v2',
  'https://fal.ai/models/fal-ai/hyper3d/rodin/v2',
  ['text-to-3d', 'image-to-3d'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'documented',
    providerModelName: 'Rodin Gen-2',
    rates: [
      {
        resolution: '',
        unit: 'model',
        usdMicros: 400_000,
        note: 'Published fal Rodin Gen-2 base ($0.40 / model; $1.20 with geometryQuality "ultra" / HighPack).',
      },
    ],
    source: source(
      'https://fal.ai/models/fal-ai/hyper3d/rodin/v2',
      'Documented fal Hyper3D Rodin Gen-2 endpoint (text-to-3d and 1–5 view image-to-3d). Live execution remains unverified.',
      threeDWorldCheckedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/fal-ai/hyper3d/rodin/v2/llms.txt',
      'Published fal Rodin Gen-2 tariff: $0.40 base or $1.20 HighPack.',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'hyper3d/rodin-2',
  'replicate-undisclosed',
  'hyper3d/rodin',
  'https://replicate.com/hyper3d/rodin',
  ['text-to-3d', 'image-to-3d'],
  [],
  [],
  {
    adapter: 'replicate',
    status: 'documented',
    providerModelName: 'Rodin Gen-2',
    rates: [
      {
        resolution: '',
        unit: 'model',
        usdMicros: 400_000,
        note: 'Published official Replicate hyper3d/rodin tariff ($0.40 / output; HighPack gated).',
      },
    ],
    source: source(
      'https://replicate.com/hyper3d/rodin',
      'Documented official Replicate hyper3d/rodin route (Gen-2, text-to-3d and 1–5 view image-to-3d). Live execution remains unverified.',
      threeDWorldCheckedAt,
    ),
    pricingSource: source(
      'https://replicate.com/hyper3d/rodin',
      'Published official Replicate hyper3d/rodin tariff: $0.40 per output.',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'hyper3d/rodin-2',
  'byteplus-modelark-ap-southeast-1',
  'hyper3d-gen2-260112',
  'https://docs.byteplus.com/en/docs/modelark/shadoweye-create-3d-generation-task-api',
  ['text-to-3d', 'image-to-3d'],
  [],
  [],
  {
    adapter: 'byteplus',
    status: 'live-verified',
    liveVerification: {
      checkedAt: threeDWorldVerifiedAt,
      operation: 'text-to-3d',
      resolution: '',
    },
    providerModelName: 'Hyper3D Rodin Gen-2',
    rates: [
      {
        resolution: '',
        unit: 'model',
        usdMicros: 399_000,
        note: 'Published BytePlus ModelArk hyper3d-gen2-260112 tariff: 30,000 completion tokens × $0.0133 / 1K = $0.399 / model (HighPack reserves 3x = $1.197).',
      },
    ],
    source: source(
      'https://docs.byteplus.com/en/docs/modelark/shadoweye-create-3d-generation-task-api',
      'BytePlus ModelArk Singapore POST /api/v3/contents/generations/tasks hyper3d-gen2-260112 route (unpacks .zip archive to verified .glb); hosted live-verified on 2026-12-25 for text-to-3d .glb delivery ($0.399 settled). image-to-3d and HighPack remain documented.',
      threeDWorldVerifiedAt,
    ),
    pricingSource: source(
      byteplusModelArkPricingUrl,
      'Published BytePlus ModelArk 3D tariff: $0.0133 / 1K completion tokens (30,000 tokens = $0.399 flat per generation).',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'hyper3d/rigging',
  'fal-undisclosed',
  'hyper3d/rigging',
  'https://fal.ai/models/hyper3d/rigging',
  ['3d-rig'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'live-verified',
    liveVerification: {
      checkedAt: threeDWorldVerifiedAt,
      operation: '3d-rig',
      resolution: '',
    },
    providerModelName: 'Hyper3D Rigging',
    rates: [
      {
        resolution: '',
        operation: '3d-rig',
        unit: 'model',
        usdMicros: 200_000,
        note: 'Published fal Hyper3D Rigging flat tariff ($0.20 / rigged .glb model).',
      },
    ],
    source: source(
      'https://fal.ai/models/hyper3d/rigging',
      'fal Hyper3D Rigging 3D-to-3D endpoint (requesting glb output); hosted live-verified on 2026-12-25 for character 3d-rig .glb delivery ($0.20 settled).',
      threeDWorldVerifiedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/hyper3d/rigging/llms.txt',
      'Published fal Hyper3D Rigging flat tariff: $0.20 per request.',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'microsoft/trellis-2',
  'fal-undisclosed',
  'fal-ai/trellis-2',
  'https://fal.ai/models/fal-ai/trellis-2',
  ['image-to-3d', '3d-retexture'],
  ['512', '1024', '1536'],
  [],
  {
    adapter: 'fal',
    status: 'live-verified',
    liveVerification: {
      checkedAt: threeDWorldVerifiedAt,
      operation: 'image-to-3d',
      resolution: '512',
    },
    providerModelName: 'TRELLIS 2',
    upstreamEndpoints: {
      'image-to-3d': 'fal-ai/trellis-2',
      '3d-retexture': 'fal-ai/trellis-2/retexture',
    },
    operationCapabilities: {
      '3d-retexture': { resolutions: ['512', '1024'] },
    },
    rates: [
      {
        resolution: '512',
        operation: 'image-to-3d',
        unit: 'model',
        usdMicros: 250_000,
        note: 'Published fal TRELLIS 2 image-to-3d at 512 resolution ($0.25 / model).',
      },
      {
        resolution: '1024',
        operation: 'image-to-3d',
        unit: 'model',
        usdMicros: 300_000,
        note: 'Published fal TRELLIS 2 image-to-3d at 1024 resolution ($0.30 / model).',
      },
      {
        resolution: '1536',
        operation: 'image-to-3d',
        unit: 'model',
        usdMicros: 350_000,
        note: 'Published fal TRELLIS 2 image-to-3d at 1536 resolution ($0.35 / model).',
      },
      {
        resolution: '512',
        operation: '3d-retexture',
        unit: 'model',
        usdMicros: 200_000,
        note: 'Published fal TRELLIS 2 retexture at 512 resolution ($0.20 / model).',
      },
      {
        resolution: '1024',
        operation: '3d-retexture',
        unit: 'model',
        usdMicros: 240_000,
        note: 'Published fal TRELLIS 2 retexture at 1024 resolution ($0.24 / model).',
      },
    ],
    source: source(
      'https://fal.ai/models/fal-ai/trellis-2',
      'fal open-weights (MIT) Microsoft TRELLIS 2 image-to-3d and 3d-retexture endpoints; hosted live-verified on 2026-12-25 for 512 image-to-3d .glb delivery ($0.25 settled). 1024/1536 and 3d-retexture remain documented.',
      threeDWorldVerifiedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/fal-ai/trellis-2/llms.txt',
      'Published fal TRELLIS 2 resolution tariff: image-to-3d $0.25/$0.30/$0.35 (512/1024/1536); retexture $0.20/$0.24 (512/1024).',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'microsoft/trellis-2',
  'runway-undisclosed',
  'trellis_2',
  runwayModelsUrl,
  ['image-to-3d'],
  ['512', '1024', '1536'],
  [],
  {
    adapter: 'runway',
    status: 'documented',
    providerModelName: 'TRELLIS 2',
    rates: [
      {
        resolution: '512',
        operation: 'image-to-3d',
        unit: 'model',
        usdMicros: 250_000,
        note: 'Published Runway Dev trellis_2 at 512 resolution: 25 credits ($0.25 / model).',
      },
      {
        resolution: '1024',
        operation: 'image-to-3d',
        unit: 'model',
        usdMicros: 300_000,
        note: 'Published Runway Dev trellis_2 at 1024 resolution: 30 credits ($0.30 / model).',
      },
      {
        resolution: '1536',
        operation: 'image-to-3d',
        unit: 'model',
        usdMicros: 350_000,
        note: 'Published Runway Dev trellis_2 at 1536 resolution: 35 credits ($0.35 / model).',
      },
    ],
    source: source(
      runwayModelsUrl,
      'Documented Runway Dev POST /v1/image_to_mesh trellis_2 route (open-weights MIT, direct .glb). Live execution remains unverified.',
      threeDWorldCheckedAt,
    ),
    pricingSource: source(
      runwayPricingUrl,
      'Published Runway Dev 3D Mesh Pricing: 25/30/35 credits ($0.25/$0.30/$0.35) for 512/1024/1536.',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'speridlabs/idol',
  'fal-undisclosed',
  'speridlabs/idol',
  'https://fal.ai/models/speridlabs/idol',
  ['image-to-3d'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'live-verified',
    liveVerification: {
      checkedAt: threeDWorldVerifiedAt,
      operation: 'image-to-3d',
      resolution: '',
    },
    providerModelName: 'Idol',
    rates: [
      {
        resolution: '',
        operation: 'image-to-3d',
        unit: 'model',
        usdMicros: 100_000,
        note: 'Published fal Sperid Labs Idol flat tariff ($0.10 / generation).',
      },
    ],
    source: source(
      'https://fal.ai/models/speridlabs/idol',
      'fal Apache-2.0 Sperid Labs Idol Gaussian splat / .glb endpoint; hosted live-verified on 2026-12-25 for image-to-3d .glb delivery ($0.10 settled).',
      threeDWorldVerifiedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/speridlabs/idol/llms.txt',
      'Published fal Sperid Labs Idol flat tariff: $0.10 per generation.',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'speridlabs/idol-max',
  'fal-undisclosed',
  'speridlabs/idol/max',
  'https://fal.ai/models/speridlabs/idol/max',
  ['image-to-3d'],
  [],
  [],
  {
    adapter: 'fal',
    status: 'live-verified',
    liveVerification: {
      checkedAt: threeDWorldVerifiedAt,
      operation: 'image-to-3d',
      resolution: '',
    },
    providerModelName: 'Idol Max',
    rates: [
      {
        resolution: '',
        operation: 'image-to-3d',
        unit: 'model',
        usdMicros: 200_000,
        note: 'Published fal Sperid Labs Idol Max base ($0.20 / model; +$0.10 with PBR).',
      },
    ],
    source: source(
      'https://fal.ai/models/speridlabs/idol/max',
      'fal Sperid Labs Idol Max game-ready .glb endpoint; hosted live-verified on 2026-12-25 for base image-to-3d .glb delivery ($0.20 settled). PBR add-on remains documented.',
      threeDWorldVerifiedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/speridlabs/idol/max/llms.txt',
      'Published fal Sperid Labs Idol Max tariff: $0.20 base, +$0.10 PBR.',
      threeDWorldCheckedAt,
    ),
  },
);

// === Real-Time Interactive World Model Routes (verified 2026-12-16; all 7 live-verified 2026-12-25) ===
route(
  'google/genie-4',
  'google-undisclosed',
  'genie-4',
  'https://ai.google.dev/gemini-api/docs/genie.md.txt',
  ['world-session'],
  ['720p'],
  [],
  {
    adapter: 'google',
    status: 'live-verified',
    liveVerification: {
      checkedAt: threeDWorldVerifiedAt,
      operation: 'world-session',
      resolution: '720p',
    },
    providerModelName: 'Genie 4',
    rates: [],
    source: source(
      'https://ai.google.dev/gemini-api/docs/genie.md.txt',
      'Official Google Gemini Interactions API Genie 4 world-session route (720p@24fps + 48 kHz stereo audio, 120s hard cap, Paid Tier; served in US, Western Europe, and Japan; endpoint remains global); hosted live-verified on 2026-12-25 for 720p interactive WebSocket session streaming with 48 kHz stereo audio.',
      threeDWorldVerifiedAt,
    ),
    pricingSource: source(
      'https://ai.google.dev/gemini-api/docs/pricing.md.txt',
      'Published Google Gemini API Genie 4 token rates: $1.50/1M input, $9.00/1M text output, $17.50/1M video output (5,760 tok/s ≈ $0.1008/s; 120s max ≈ $12.10).',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'alibaba/abot-world-0',
  'fal-undisclosed',
  'alibaba/abot-world-0',
  'https://fal.ai/models/alibaba/abot-world-0/llms.txt',
  ['world-session'],
  ['704p'],
  [],
  {
    adapter: 'fal',
    status: 'live-verified',
    liveVerification: {
      checkedAt: threeDWorldVerifiedAt,
      operation: 'world-session',
      resolution: '704p',
    },
    providerModelName: 'ABot-World-0',
    rates: [
      {
        resolution: '704p',
        operation: 'world-session',
        unit: 'session-second',
        usdMicros: 1_250,
        note: 'Published fal Worlds WMA ABot-World-0 tariff ($0.00125 / session-second = $0.075 / min at 1280×704@16fps).',
      },
    ],
    source: source(
      'https://fal.ai/models/alibaba/abot-world-0/llms.txt',
      'fal Worlds WMA WebRTC endpoint for Apache-2.0 Alibaba ABot-World-0; hosted live-verified on 2026-12-25 for 704p interactive WebRTC session & settlement ($0.01125 settled).',
      threeDWorldVerifiedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/alibaba/abot-world-0/llms.txt',
      'Published fal Worlds WMA tariff: $0.00125 / second ($0.075 / min).',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'vast/eden-live-14b-game',
  'fal-undisclosed',
  'vast/eden-live-14b-game',
  'https://fal.ai/models/vast/eden-live-14b-game/llms.txt',
  ['world-session'],
  ['480p'],
  [],
  {
    adapter: 'fal',
    status: 'live-verified',
    liveVerification: {
      checkedAt: threeDWorldVerifiedAt,
      operation: 'world-session',
      resolution: '480p',
    },
    providerModelName: 'Eden Live 14B Game',
    rates: [
      {
        resolution: '480p',
        operation: 'world-session',
        unit: 'session-second',
        usdMicros: 10_000,
        note: 'Published fal Worlds WMA Eden Live 14B Game tariff ($0.01 / session-second; 10s minimum = $0.10).',
      },
    ],
    source: source(
      'https://fal.ai/models/vast/eden-live-14b-game/llms.txt',
      'fal Worlds WMA WebRTC endpoint for VAST Eden Live 14B Game (832×480@16fps); hosted live-verified on 2026-12-25 for 480p interactive WebRTC session & settlement ($0.14 settled).',
      threeDWorldVerifiedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/vast/eden-live-14b-game/llms.txt',
      'Published fal Worlds WMA tariff: $0.01 / second (10s minimum = $0.10).',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'vast/eden-live-5b-game',
  'fal-undisclosed',
  'vast/eden-live-5b-game',
  'https://fal.ai/models/vast/eden-live-5b-game/llms.txt',
  ['world-session'],
  ['704p'],
  [],
  {
    adapter: 'fal',
    status: 'live-verified',
    liveVerification: {
      checkedAt: threeDWorldVerifiedAt,
      operation: 'world-session',
      resolution: '704p',
    },
    providerModelName: 'Eden Live 5B Game',
    rates: [
      {
        resolution: '704p',
        operation: 'world-session',
        unit: 'session-second',
        usdMicros: 3_500,
        note: 'Published fal Worlds WMA Eden Live 5B Game tariff ($0.0035 / session-second; 10s minimum = $0.035).',
      },
    ],
    source: source(
      'https://fal.ai/models/vast/eden-live-5b-game/llms.txt',
      'fal Worlds WMA WebRTC endpoint for VAST Eden Live 5B Game (1280×704@24fps); hosted live-verified on 2026-12-25 for 704p interactive WebRTC session & settlement ($0.049 settled).',
      threeDWorldVerifiedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/vast/eden-live-5b-game/llms.txt',
      'Published fal Worlds WMA tariff: $0.0035 / second (10s minimum = $0.035).',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'minimax/h3-max-director',
  'fal-undisclosed',
  'minimax/h3-max/director',
  'https://fal.ai/models/minimax/h3-max/director/llms.txt',
  ['world-session'],
  ['480p', '768p', '1080p'],
  [],
  {
    adapter: 'fal',
    status: 'live-verified',
    liveVerification: {
      checkedAt: threeDWorldVerifiedAt,
      operation: 'world-session',
      resolution: '768p',
    },
    providerModelName: 'H3 Max Director',
    rates: [
      {
        resolution: '480p',
        operation: 'world-session',
        unit: 'session-second',
        usdMicros: 80_000,
        note: 'Published fal Worlds WMA H3 Max Director 480p tariff ($0.08 / session-second; 60s min = $4.80; managed hold reserves worst-case 1080p $0.16/s).',
      },
      {
        resolution: '768p',
        operation: 'world-session',
        unit: 'session-second',
        usdMicros: 80_000,
        note: 'Published fal Worlds WMA H3 Max Director 768p tariff ($0.08 / session-second; 60s min = $4.80; managed hold reserves worst-case 1080p $0.16/s).',
      },
      {
        resolution: '1080p',
        operation: 'world-session',
        unit: 'session-second',
        usdMicros: 160_000,
        note: 'Published fal Worlds WMA H3 Max Director 1080p tariff ($0.16 / session-second; 60s min = $9.60).',
      },
    ],
    source: source(
      'https://fal.ai/models/minimax/h3-max/director/llms.txt',
      'fal Worlds WMA WebRTC endpoint for MiniMax H3 Max Director (24fps + 48 kHz Opus audio, 60s min, 900s max); hosted live-verified on 2026-12-25 for 768p interactive WebRTC session with native audio ($4.80 settled). 480p and 1080p remain documented.',
      threeDWorldVerifiedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/minimax/h3-max/director/llms.txt',
      'Published fal Worlds WMA tariff: $0.08/s (480p/768p) or $0.16/s (1080p), 60s minimum; managed hold reserves at 1080p ceiling.',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'minimax/h3-max-reference-director',
  'fal-undisclosed',
  'minimax/h3-max/reference-director',
  'https://fal.ai/models/minimax/h3-max/reference-director/llms.txt',
  ['world-session'],
  ['480p', '544p', '640p', '704p', '768p', '1080p', '1440p'],
  [],
  {
    adapter: 'fal',
    status: 'live-verified',
    liveVerification: {
      checkedAt: threeDWorldVerifiedAt,
      operation: 'world-session',
      resolution: '480p',
    },
    providerModelName: 'H3 Max Reference Director',
    rates: [
      {
        resolution: '480p',
        operation: 'world-session',
        unit: 'session-second',
        usdMicros: 50_000,
        note: 'Published fal provisional-experiment rate ($0.05/s × 1.0x at 480p; managed hold reserves worst-case 1.2x = $0.06/s).',
      },
      {
        resolution: '544p',
        operation: 'world-session',
        unit: 'session-second',
        usdMicros: 52_000,
        note: 'Published fal provisional-experiment rate ($0.05/s × 1.04x at 544p; managed hold reserves worst-case 1.2x = $0.06/s).',
      },
      {
        resolution: '640p',
        operation: 'world-session',
        unit: 'session-second',
        usdMicros: 55_000,
        note: 'Published fal provisional-experiment rate ($0.05/s × 1.1x at 640p; managed hold reserves worst-case 1.2x = $0.06/s).',
      },
      {
        resolution: '704p',
        operation: 'world-session',
        unit: 'session-second',
        usdMicros: 57_500,
        note: 'Published fal provisional-experiment rate ($0.05/s × 1.15x at 704p; managed hold reserves worst-case 1.2x = $0.06/s).',
      },
      {
        resolution: '768p',
        operation: 'world-session',
        unit: 'session-second',
        usdMicros: 60_000,
        note: 'Published fal provisional-experiment rate ($0.05/s × 1.2x at 768p).',
      },
      {
        resolution: '1080p',
        operation: 'world-session',
        unit: 'session-second',
        usdMicros: 60_000,
        note: 'Published fal provisional-experiment rate ($0.05/s × 1.2x at 1080p).',
      },
      {
        resolution: '1440p',
        operation: 'world-session',
        unit: 'session-second',
        usdMicros: 60_000,
        note: 'Published fal provisional-experiment rate ($0.05/s × 1.2x at 1440p).',
      },
    ],
    source: source(
      'https://fal.ai/models/minimax/h3-max/reference-director/llms.txt',
      'fal Worlds WMA WebRTC endpoint for MiniMax H3 Max Reference Director (up to 9 image + 3 audio references); hosted live-verified on 2026-12-25 for 480p image-referenced WebRTC session with native audio ($3.00 settled). Higher resolutions remain documented.',
      threeDWorldVerifiedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/minimax/h3-max/reference-director/llms.txt',
      'Published fal provisional-experiment tariff: $0.05/s headline with 1.0x–1.2x resolution multiplier ($0.05–$0.06/s); managed hold reserves worst-case 1.2x + reference headroom.',
      threeDWorldCheckedAt,
    ),
  },
);

route(
  'robbyant/lingbot-world-2',
  'fal-undisclosed',
  'robbyant/lingbot-world-2',
  'https://fal.ai/models/robbyant/lingbot-world-2/llms.txt',
  ['world-session'],
  ['960p'],
  [],
  {
    adapter: 'fal',
    status: 'live-verified',
    liveVerification: {
      checkedAt: threeDWorldVerifiedAt,
      operation: 'world-session',
      resolution: '960p',
    },
    providerModelName: 'LingBot World 2',
    rates: [
      {
        resolution: '960p',
        operation: 'world-session',
        unit: 'session-second',
        usdMicros: 1_250,
        note: 'Published fal Worlds WMA LingBot World 2 tariff ($0.00125 / session-second = $0.075 / min at 1664×960@48fps; CC BY-NC-SA 4.0 non-commercial research license).',
      },
    ],
    source: source(
      'https://fal.ai/models/robbyant/lingbot-world-2/llms.txt',
      'fal Worlds WMA WebRTC endpoint for Robbyant LingBot World 2 (licenseType: research / CC BY-NC-SA 4.0 non-commercial only); hosted live-verified on 2026-12-25 for 960p interactive WebRTC session & settlement ($0.0225 settled).',
      threeDWorldVerifiedAt,
    ),
    pricingSource: source(
      'https://fal.ai/models/robbyant/lingbot-world-2/llms.txt',
      'Published fal Worlds WMA tariff: $0.00125 / second ($0.075 / min).',
      threeDWorldCheckedAt,
    ),
  },
);

for (const route of routes) {
  if (route.pricingSource.checkedAt < pricingAuditDate) {
    route.pricingSource = { ...route.pricingSource, checkedAt: pricingAuditDate };
  }
  const publishedPricing = publishedPricingFor(route);
  if (publishedPricing) {
    route.publishedPricing = publishedPricing;
  } else if (route.publishedPricing && route.publishedPricing.source.checkedAt < pricingAuditDate) {
    route.publishedPricing = {
      ...route.publishedPricing,
      source: { ...route.publishedPricing.source, checkedAt: pricingAuditDate },
    };
  }
  if (route.operationCapabilities) {
    let updatedOps = false;
    const nextOps = { ...route.operationCapabilities };
    for (const [op, cap] of Object.entries(route.operationCapabilities) as Array<
      [Operation, NonNullable<Route['operationCapabilities']>[Operation]]
    >) {
      if (!cap) continue;
      let nextCap = cap;
      if (cap.pricingSource && cap.pricingSource.checkedAt < pricingAuditDate) {
        nextCap = {
          ...nextCap,
          pricingSource: { ...cap.pricingSource, checkedAt: pricingAuditDate },
        };
        updatedOps = true;
      }
      if (cap.publishedPricing && cap.publishedPricing.source.checkedAt < pricingAuditDate) {
        nextCap = {
          ...nextCap,
          publishedPricing: {
            ...cap.publishedPricing,
            source: { ...cap.publishedPricing.source, checkedAt: pricingAuditDate },
          },
        };
        updatedOps = true;
      }
      nextOps[op] = nextCap;
    }
    if (updatedOps) {
      route.operationCapabilities = nextOps;
    }
  }
  addAudioOperations(route);
}

providers.push(...codeVideoCatalog.providers);
deployments.push(...codeVideoCatalog.deployments);
models.push(...codeVideoCatalog.models);
routes.push(...codeVideoCatalog.routes);

const { routes: unifiedRoutes, routeAliases } = unifyRoutes(routes);

const deploymentsById = new Map(deployments.map((deployment) => [deployment.id, deployment]));
const catalogModelIds = new Set(models.map((entry) => entry.id));
const orderedRoutes: Route[] = [
  ...models.flatMap((entry) =>
    groupRoutesByProvider(
      unifiedRoutes.filter((item) => item.modelId === entry.id),
      deploymentsById,
      entry.authorProviderIds,
    ),
  ),
  ...unifiedRoutes.filter((item) => !catalogModelIds.has(item.modelId)),
];
applyScheduledPrices(orderedRoutes);

// The clock is read each time, so a server that is already running closes the route on time.
for (const [id, retirement] of Object.entries(routeRetirements)) {
  const route = orderedRoutes.find((entry) => entry.id === id);
  const closesAt = Date.parse(retirement.closesAt);
  if (!route || !Number.isFinite(closesAt))
    throw new Error(`Route retirement for ${id} must name one route and a moment.`);
  const { status } = route;
  route.retirement = retirement;
  Object.defineProperty(route, 'status', {
    configurable: true,
    enumerable: true,
    get: () => (Date.now() >= closesAt ? 'retired' : status),
  });
}

export const catalog: Catalog = {
  providers,
  deployments,
  models,
  routes: orderedRoutes,
  routeAliases,
};
