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

// One image to finish on. A zero cap means a copied prompt can never spend credit:
// the gateway only accepts it when this workspace has a free image to use.
export const firstImage = {
  modelId: 'kling/kling-image-4.0',
  operation: 'text-to-image',
  billing: 'managed',
  input: { prompt: setupEstimate.input.prompt },
  maxCostMicros: 0,
} as const;

/** Who gets the free images. For the hosted site only. The estimate decides, never this text. */
export const freeImages =
  'New accounts opened with Google or GitHub get 2 free Kling Image 4.0 generations, only on Kling’s official route. Accounts opened with an emailed code get none. Check that the estimate is $0 before you generate.';

// SWITCH: set to true once @opengen-dev/cli 0.1.5 is on npm. The CLI guide then offers the free
// image. Until then npm has 0.1.4, which refuses Kling Image 4.0 before it asks the server.
export const cliFreeImage = { published: false };

export function firstImageStep(): string {
  const { modelId, operation, billing, maxCostMicros } = firstImage;
  return `run estimate_cost for ${modelId} (${billing} ${operation}, same prompt, maxCostMicros ${maxCostMicros}). If it costs $0, ask to make that image and generate it once after I say yes. If it costs anything, tell me the price and stop.`;
}

// Keep the first click synchronous and independent of the lazy client picker.
export function publicSetupPrompt(origin: string): string {
  return `Reuse OpenGen MCP or use ${origin}/mcp/readonly. ${publicPriceCheck()} Then offer to connect ${origin}/mcp so I can make images here. Ask before changing settings and wait while I approve access in my browser. Once connected, ${firstImageStep()} Never ask for passwords or keys. If blocked, give one recovery step. For extra help see ${origin}/setup.md`;
}
