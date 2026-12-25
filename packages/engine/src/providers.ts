import type { CaptureProviderOutputs } from './adapter-output.js';
import { createAlibabaAdapter, type ProviderAdapter } from './adapters.js';
import type { PublicResolver } from './public-network.js';
import type { PublicWebSocketConnector } from './public-websocket.js';
import { createBytePlusAdapter } from './byteplus.js';
import {
  byteplusVoiceApiKey,
  createBytePlusTtsAdapter,
  isBytePlusTtsModel,
} from './byteplus-tts.js';
import { createBytePlusAudioAdapter, isBytePlusAudioModel } from './byteplus-audio.js';
import {
  createBytePlus3dAdapter,
  extractGlbFromZip,
  isBytePlus3dModel,
  settledBytePlus3dCostMicros,
} from './byteplus-3d.js';
import { isFal3dEndpoint } from './fal-3d.js';
import { isRunway3dModel } from './runway-3d.js';
import { inspectGlbHeader, isValidGlb } from './glb.js';
import {
  alibabaCosyVoiceWebSocketUrl,
  createAlibabaTtsAdapter,
  isAlibabaTtsModel,
} from './alibaba-tts.js';
import { createMiniMaxTtsAdapter, isMiniMaxTtsModel } from './minimax-tts.js';
import {
  createFalAdapter,
  observedFalBillingEventCostMicros,
  observedFalBillingEventCosts,
} from './fal.js';
import {
  createOpenAIAdapter,
  type StoreProviderImage,
  type StoreProviderOutput,
} from './openai.js';
import { createXaiAdapter } from './xai.js';
import { createMiniMaxAdapter } from './minimax.js';
import {
  createMiniMaxImageAdapter,
  isMiniMaxImageModel,
  observedMiniMaxImageCostMicros,
} from './minimax-image.js';
import { createGoogleImageAdapter } from './google.js';
import { createQwenImageAdapter, isQwenImageModel, observedQwenImageCostMicros } from './qwen.js';
import { createHappyHorseAdapter, isHappyHorseModel } from './happyhorse.js';
import { createHappyWanAdapter, isHappyWanModel } from './happywan.js';
import { createReplicateAdapter } from './replicate.js';
import { createGoogleVideoAdapter } from './google-video.js';
import { createRunwayAdapter } from './runway.js';
import { createPikaAdapter } from './pika.js';
import { createKlingAdapter } from './kling.js';
import { createBflAdapter } from './bfl.js';
import { createElevenLabsAdapter, isElevenLabsTtsModel } from './elevenlabs.js';
import { createAtlasCloudAdapter } from './atlascloud.js';
import { createMetaAdapter, isMetaVideoModel } from './meta.js';
import { createCodeVideoAdapter } from './code-video.js';

export {
  alibabaCosyVoiceWebSocketUrl,
  createAlibabaTtsAdapter,
  isAlibabaTtsModel,
  byteplusVoiceApiKey,
  createBytePlusTtsAdapter,
  isBytePlusTtsModel,
  createBytePlusAudioAdapter,
  isBytePlusAudioModel,
  createBytePlus3dAdapter,
  isBytePlus3dModel,
  extractGlbFromZip,
  settledBytePlus3dCostMicros,
  isFal3dEndpoint,
  isRunway3dModel,
  isValidGlb,
  inspectGlbHeader,
  createFalAdapter,
  observedFalBillingEventCostMicros,
  observedFalBillingEventCosts,
  createOpenAIAdapter,
  createXaiAdapter,
  createMiniMaxAdapter,
  createMiniMaxImageAdapter,
  createMiniMaxTtsAdapter,
  isMiniMaxTtsModel,
  observedMiniMaxImageCostMicros,
  createGoogleImageAdapter,
  createQwenImageAdapter,
  observedQwenImageCostMicros,
  createHappyHorseAdapter,
  createHappyWanAdapter,
  createReplicateAdapter,
  createGoogleVideoAdapter,
  createRunwayAdapter,
  createPikaAdapter,
  createKlingAdapter,
  createBflAdapter,
  createElevenLabsAdapter,
  isElevenLabsTtsModel,
  createAtlasCloudAdapter,
  createMetaAdapter,
  isMetaVideoModel,
  createCodeVideoAdapter,
};
export {
  openAIImageMaxBytes,
  openAIImageSize,
  openAIImageTimeoutMs,
  type StoreProviderImage,
  type StoreProviderOutput,
} from './openai.js';

/** One public Alibaba adapter ID, with explicit Wan-video, HappyWan-video, HappyHorse-video, Qwen-image, and TTS protocol branches. */
export function createAlibabaMediaAdapter(
  options: {
    env?: NodeJS.ProcessEnv;
    fetch?: typeof fetch;
    connectWebSocket?: PublicWebSocketConnector;
    resolve?: PublicResolver;
    storeOutput?: StoreProviderOutput;
    captureOutputs?: CaptureProviderOutputs;
    voiceEnrollmentDeadlineMs?: number;
    voiceEnrollmentPollIntervalMs?: number;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
  } = {},
): ProviderAdapter {
  const wan = createAlibabaAdapter(options);
  const happyWan = createHappyWanAdapter(options);
  const happyHorse = createHappyHorseAdapter(options);
  const qwen = createQwenImageAdapter(options);
  const tts = createAlibabaTtsAdapter(options);
  const forRoute = (route: Parameters<ProviderAdapter['isConfigured']>[0]) =>
    isAlibabaTtsModel(route.upstreamModelId)
      ? tts
      : isQwenImageModel(route.upstreamModelId)
        ? qwen
        : isHappyWanModel(route.upstreamModelId)
          ? happyWan
          : isHappyHorseModel(route.upstreamModelId)
            ? happyHorse
            : wan;
  return {
    id: 'alibaba',
    supportedOperations: [
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
      'text-to-image',
      'image-edit',
      'text-to-speech',
      'voice-cloning',
    ],
    isConfigured: (route, deployment) => forRoute(route).isConfigured(route, deployment),
    inputFields: (context) => forRoute(context.route).inputFields?.(context) ?? [],
    preflight: (context) => forRoute(context.route).preflight!(context),
    submit: (context) => forRoute(context.route).submit(context),
    poll: (context) => forRoute(context.route).poll(context),
    cleanupAssets: async (context) =>
      (await forRoute(context.route).cleanupAssets?.(context)) ?? [],
  };
}

export function createGoogleMediaAdapter(
  options: {
    env?: NodeJS.ProcessEnv;
    fetch?: typeof fetch;
    storeOutput?: StoreProviderOutput;
    captureOutputs?: CaptureProviderOutputs;
  } = {},
): ProviderAdapter {
  const image = createGoogleImageAdapter(options);
  const video = createGoogleVideoAdapter(options);
  const forRoute = (route: Parameters<ProviderAdapter['isConfigured']>[0]) =>
    route.upstreamModelId === 'gemini-omni-1.1-flash' ||
    route.upstreamModelId === 'gemini-omni-1.2-flash'
      ? video
      : image;
  return {
    id: 'google',
    supportedOperations: [
      'text-to-image',
      'image-edit',
      'image-upscale',
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
    ],
    isConfigured: (route, deployment) => forRoute(route).isConfigured(route, deployment),
    inputFields: (context) => forRoute(context.route).inputFields?.(context) ?? [],
    preflight: (context) => forRoute(context.route).preflight!(context),
    submit: (context) => forRoute(context.route).submit(context),
    poll: (context) => forRoute(context.route).poll(context),
  };
}

export function createMiniMaxMediaAdapter(
  options: {
    env?: NodeJS.ProcessEnv;
    fetch?: typeof fetch;
    captureOutputs?: CaptureProviderOutputs;
  } = {},
): ProviderAdapter {
  const video = createMiniMaxAdapter(options);
  const image = createMiniMaxImageAdapter(options);
  const tts = createMiniMaxTtsAdapter(options);
  const forRoute = (route: Parameters<ProviderAdapter['isConfigured']>[0]) =>
    isMiniMaxTtsModel(route.upstreamModelId)
      ? tts
      : isMiniMaxImageModel(route.upstreamModelId)
        ? image
        : video;
  return {
    id: 'minimax',
    supportedOperations: [
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
      'text-to-image',
      'image-edit',
      'text-to-speech',
    ],
    isConfigured: (route, deployment) => forRoute(route).isConfigured(route, deployment),
    inputFields: (context) => forRoute(context.route).inputFields?.(context) ?? [],
    preflight: (context) => forRoute(context.route).preflight!(context),
    submit: (context) => forRoute(context.route).submit(context),
    poll: (context) => forRoute(context.route).poll(context),
  };
}

export function createDefaultAdapters(
  options: {
    env?: NodeJS.ProcessEnv;
    fetch?: typeof fetch;
    connectWebSocket?: PublicWebSocketConnector;
    resolve?: PublicResolver;
    storeOutput?: StoreProviderImage;
    captureOutputs?: CaptureProviderOutputs;
  } = {},
): ProviderAdapter[] {
  return [
    createAlibabaMediaAdapter(options),
    createBytePlusAdapter(options),
    createFalAdapter(options),
    createOpenAIAdapter(options),
    createXaiAdapter(options),
    createMiniMaxMediaAdapter(options),
    createGoogleMediaAdapter(options),
    createReplicateAdapter(options),
    createRunwayAdapter(options),
    createPikaAdapter(options),
    createKlingAdapter(options),
    createBflAdapter(options),
    createElevenLabsAdapter(options),
    createAtlasCloudAdapter(options),
    createMetaAdapter(options),
    createCodeVideoAdapter(options),
  ];
}
