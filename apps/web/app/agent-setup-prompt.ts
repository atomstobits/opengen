// Keep the first click synchronous and independent of the lazy client picker.
export function publicSetupPrompt(origin: string): string {
  return `Use ${origin}/setup.md to connect OpenGen MCP and compare providers for the sample clip. Stop before login or generation.`;
}

export const setupEstimate = {
  modelId: 'bytedance/seedance-2.5',
  operation: 'text-to-video',
  billing: 'managed',
  input: {
    prompt: 'A paper boat drifts across a sunlit pond.',
    duration: 5,
    resolution: '720p',
    aspectRatio: '16:9',
    audio: false,
  },
} as const;
