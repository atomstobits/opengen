import type { RouteInputRule } from '../route-input-rules';
import { klingPromptBudget } from './kling-prompt';

export const klingInputRules: readonly RouteInputRule[] = [
  {
    modelIds: ['kling/kling-4.0', 'kling/kling-4.0-flash'],
    source: {
      url: 'https://kling.ai/document-api/api/video/4-0/text-to-video',
      checkedAt: '2026-12-23',
      note: 'English characters / 26000 + other characters / 11000 may not be more than 1.',
    },
    check: klingPromptBudget('Kling AI'),
  },
];
