import type { InputMediaRule } from '../input-media-rules.js';
import { megabyte } from '../units.js';

const checkedAt = '2026-12-23';
const docs = 'https://www.alibabacloud.com/help/en/model-studio';

const videoTypes = ['video/mp4', 'video/quicktime'];
const audioTypes = ['audio/wav', 'audio/mpeg'];
/** Neither side more than eight times the other. */
const eightToOne = [1 / 8, 8] as const;

export const alibabaMediaRules: readonly InputMediaRule[] = [
  {
    modelIds: ['alibaba/happy-wan', 'alibaba/happy-wan-prime'],
    source: { url: `${docs}/happywan-video-generation-api-reference`, checkedAt },
    image: { maxBytes: 30 * megabyte, minSide: 240, maxSide: 8000, ratio: eightToOne },
    video: {
      mediaTypes: videoTypes,
      minSide: 240,
      maxSide: 4096,
      ratio: eightToOne,
      minSeconds: 2,
      maxSeconds: 45,
      totalSeconds: 45,
    },
    audio: {
      mediaTypes: audioTypes,
      maxBytes: 15 * megabyte,
      minSeconds: 2,
      maxSeconds: 45,
      totalSeconds: 45,
    },
  },
  {
    modelIds: ['alibaba/wan-3.0', 'alibaba/wan-3.0-prime'],
    source: { url: `${docs}/wan3-video-generation-api-reference`, checkedAt },
    image: { maxBytes: 20 * megabyte, minSide: 240, maxSide: 8000, ratio: eightToOne },
    video: {
      mediaTypes: videoTypes,
      minSide: 240,
      maxSide: 4096,
      ratio: eightToOne,
      minSeconds: 1,
      maxSeconds: 15,
      totalSeconds: 15,
    },
    audio: {
      mediaTypes: audioTypes,
      maxBytes: 15 * megabyte,
      minSeconds: 1,
      maxSeconds: 15,
      totalSeconds: 15,
    },
  },
  {
    modelIds: ['alibaba/wan-3.0', 'alibaba/wan-3.0-prime'],
    operations: ['reference-to-video'],
    source: {
      url: `${docs}/wan3-video-generation-api-reference`,
      checkedAt,
      note: 'Input and output video together are at most 30 seconds.',
    },
    check: (manifest, { duration }) => {
      const clips = manifest.filter(({ type }) => type === 'video');
      const seconds = clips.reduce((sum, { durationSeconds = 0 }) => sum + durationSeconds, 0);
      // Encoders often add a frame or some padding to a clip.
      const longest = Math.floor(30 + 0.2 * clips.length - seconds);
      return seconds && typeof duration === 'number' && duration > longest
        ? {
            path: clips[0]!.path,
            message: `Alibaba Cloud takes at most 30 seconds of input and output video together. The reference videos have ${seconds.toFixed(1)} seconds. Set duration to ${longest} or less.`,
          }
        : undefined;
    },
  },
  {
    modelIds: ['qwen/image-2.1-turbo', 'alibaba/qwen-image-2.1-pro', 'alibaba/qwen-image-3.0-pro'],
    source: { url: `${docs}/qwen-image-generation-and-editing-api-reference`, checkedAt },
    image: { maxBytes: 10 * megabyte, maxSide: 8000, ratio: [1 / 10, 10] },
  },
  {
    modelIds: ['alibaba/happy-horse-1.1'],
    operations: ['image-to-video'],
    source: { url: `${docs}/happyhorse-image-to-video-api-reference`, checkedAt },
    image: { maxBytes: 20 * megabyte, minSide: 300, ratio: [0.4, 2.5] },
  },
  {
    modelIds: ['alibaba/happy-horse-1.1'],
    operations: ['reference-to-video'],
    source: { url: `${docs}/happyhorse-reference-to-video-api-reference`, checkedAt },
    image: { maxBytes: 20 * megabyte, minSide: 400 },
  },
  {
    modelIds: ['alibaba/cosyvoice-v3-flash', 'alibaba/cosyvoice-v3-plus'],
    source: { url: `${docs}/voice-cloning-user-guide`, checkedAt },
    audio: {
      mediaTypes: ['audio/wav', 'audio/mpeg', 'audio/mp4'],
      maxBytes: 10 * megabyte,
      maxSeconds: 60,
    },
  },
];
