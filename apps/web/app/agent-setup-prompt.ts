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

// Agents without web access can still run the exact same check as the API tab.
export function publicPriceCheck(): string {
  const { modelId, operation, billing, input } = setupEstimate;
  return `Run get_model and estimate_cost for ${modelId} (${billing} ${operation}, ${input.duration}s, ${input.resolution}, ${input.aspectRatio}, audio ${input.audio ? 'on' : 'off'}, prompt “${input.prompt}”). Report the cheapest ties and one alternative in USD.`;
}

// Keep the first click synchronous and independent of the lazy client picker.
export function publicSetupPrompt(origin: string): string {
  return `Reuse OpenGen MCP or use ${origin}/mcp/readonly. ${publicPriceCheck()} Ask before changing settings. Stop before login or generation. If blocked, give one recovery step. For extra help see ${origin}/setup.md`;
}
