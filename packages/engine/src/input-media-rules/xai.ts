import type { InputMediaRule } from '../input-media-rules.js';

const mediaTypes = ['video/mp4'];

export const xaiMediaRules: readonly InputMediaRule[] = [
  {
    modelIds: ['xai/grok-imagine-video'],
    operations: ['video-edit'],
    paths: ['sourceVideo'],
    source: {
      url: 'https://docs.x.ai/developers/model-capabilities/video/editing',
      checkedAt: '2026-12-23',
    },
    video: { mediaTypes, maxSeconds: 8.7 },
  },
  {
    modelIds: ['xai/grok-imagine-video'],
    operations: ['video-extend'],
    paths: ['sourceVideo'],
    source: {
      url: 'https://docs.x.ai/openapi.json',
      checkedAt: '2026-12-23',
      note: 'ExtendVideoRequest.video',
    },
    video: { mediaTypes, minSeconds: 2, maxSeconds: 15 },
  },
];
