import type { RouteInputRule } from '../route-input-rules';

const source = { url: 'https://docs.x.ai/openapi.json', checkedAt: '2026-12-23' };

export const xaiInputRules: readonly RouteInputRule[] = [
  {
    modelIds: ['xai/grok-imagine-video-1.5'],
    operations: ['reference-to-video'],
    source: { ...source, note: 'prompt is optional for image-to-video only.' },
    prompt: { required: true },
  },
  {
    modelIds: ['xai/grok-imagine-image-2.0'],
    operations: ['image-edit'],
    source: { ...source, note: 'EditImageRequest: do not set aspect_ratio to edit one image.' },
    check({ aspectRatio }) {
      if (!aspectRatio || aspectRatio === 'source' || aspectRatio === 'auto') return undefined;
      return {
        code: 'unsupported_aspect_ratio',
        field: 'input.aspectRatio',
        message: 'xAI keeps the shape of the image that it edits. Leave aspectRatio out.',
        received: aspectRatio,
      };
    },
  },
];
