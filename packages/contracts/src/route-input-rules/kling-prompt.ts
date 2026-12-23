import type { RouteInputRule } from '../route-input-rules';

const otherAlphabet = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/gu;

/**
 * Kling 4.0 counts a prompt in two languages against one budget: English characters / 26,000 plus
 * other characters / 11,000 may be at most 1. The model's own limit covers a prompt in English.
 */
export const klingPromptBudget =
  (supplier: string): NonNullable<RouteInputRule['check']> =>
  ({ prompt = '' }) => {
    const characters = [...prompt].length;
    const other = prompt.match(otherAlphabet)?.length ?? 0;
    // In whole numbers, so that a prompt of exactly the budget passes.
    return other && (characters - other) * 11 + other * 26 > 26 * 11_000
      ? {
          code: 'invalid_value',
          field: 'input.prompt',
          message: `${supplier} takes Kling 4.0 prompts of up to 26,000 characters in English or 11,000 in other languages. A prompt with both shares that limit. Shorten the prompt.`,
          limit: 11_000,
          received: characters,
        }
      : undefined;
  };
