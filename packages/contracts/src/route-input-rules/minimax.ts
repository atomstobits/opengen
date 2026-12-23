import type { RouteInputRule } from '../route-input-rules';

const source = {
  url: 'https://platform.minimax.io/docs/api-reference/video-generation-v2-create',
  checkedAt: '2026-12-23',
};
const h3 = ['minimax/h3', 'minimax/h3-highspeed', 'minimax/h3-lite', 'minimax/h3-max'];

export const minimaxInputRules: readonly RouteInputRule[] = [
  {
    modelIds: h3,
    operations: ['image-to-video', 'reference-to-video'],
    source: { ...source, note: 'Every request needs a text item that is not empty.' },
    prompt: { required: true },
  },
  {
    modelIds: h3,
    operations: ['reference-to-video'],
    source: { ...source, note: 'At most 12 reference files, on top of the limit for each type.' },
    references: { total: 12 },
  },
];
