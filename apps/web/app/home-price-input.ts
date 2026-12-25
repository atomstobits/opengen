import type { GenerateInput } from '@media-router/contracts';

// Each prefix ends on a complete sentence at 100, 500, and 1,000 ASCII characters.
// The quote, agent prompt, HTTP request and Playground all use the very same text.
const narration = [
  'The first ferry leaves the wharf at daybreak, just as the lights along the waterfront begin to fade.',
  'From the upper deck, you can see the fishing boats heading out and the first train crossing the bridge. The city looks different from the water. Street names disappear, and familiar buildings turn into a single line of windows. Near the breakwater, the captain slows down to let a tiny sailboat pass. A little boy in a red jacket waves from the bow, and everyone on our side of the ferry waves back.',
  'The crossing takes twenty minutes. Most passengers spend that time reading or catching up on messages, but nearly everyone is looking out over the rail. Two dolphins have appeared beside the boat. For a few seconds they swim with us, rising and dipping in the green water before turning toward the open sea. By the time we reach the island, the bakery near the landing is open. The smell of warm bread follows us up the hill, past the bike shop and the garden gate, to the start of the forest trail.',
].join(' ');

export interface SampleSettings {
  resolution?: string;
  duration?: number;
  maxDurationSeconds?: number;
  characters?: number;
  quality?: string;
}

export function homePriceInput(
  sample: GenerateInput['input'] & { prompt: string },
  { resolution, duration, maxDurationSeconds, characters, quality }: SampleSettings,
) {
  if (characters) return { ...sample, prompt: narration.slice(0, characters) };
  return {
    ...sample,
    ...(resolution ? { resolution } : {}),
    ...(duration ? { duration } : {}),
    ...(maxDurationSeconds ? { maxDurationSeconds } : {}),
    ...(quality ? { quality } : {}),
  };
}

// A stable public preset reference, never the prompt, credentials or a draft.
export function priceSampleId({
  resolution,
  duration,
  maxDurationSeconds,
  quality,
  characters,
}: SampleSettings) {
  const base = ['v1', resolution, duration, quality, characters].join(':');
  return maxDurationSeconds !== undefined ? `${base}:w${maxDurationSeconds}` : base;
}
