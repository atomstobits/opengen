import type { InputMediaRule } from '../input-media-rules.js';
import { megabyte } from '../units.js';

export const opengenMediaRules: readonly InputMediaRule[] = [
  {
    modelIds: ['anthropic/claude-opus-5.6', 'openai/gpt-6.3-astra', 'openai/gpt-6.2-astra'],
    source: {
      url: 'https://platform.claude.com/docs/en/build-with-claude/vision',
      checkedAt: '2026-12-25',
      note: 'Claude takes 10 MB for a picture after encoding, which is 7.5 MB as a file. The same limit is used for GPT.',
    },
    image: {
      mediaTypes: ['image/png', 'image/jpeg', 'image/webp'],
      maxBytes: 7 * megabyte,
      maxSide: 8000,
    },
  },
];
