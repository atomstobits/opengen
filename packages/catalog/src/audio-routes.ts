import {
  audioTasksFor,
  audioTaskSources,
  isFalAudioTask,
  type Route,
  type Rate,
} from '@media-router/contracts';

const falMedia = {
  'video-translation': {
    path: 'video-translation',
    rate: 15000,
    summary: '$0.90 per source minute. Chinese or English speech to a supported target language.',
  },
  'video-dubbing': {
    path: 'video-dubbing',
    rate: 10000,
    summary: '$0.60 per minute of the longer of the video and resulting audio.',
  },
  'audio-separation': {
    path: 'stem-separation',
    rate: null,
    summary: '$0.05 per audio minute per returned stem. Stem count varies.',
  },
} as const;

// Augment the existing exact regional routes. A new task never inherits live
// verification or a tariff from an unrelated endpoint.
export function addAudioOperations(route: Route) {
  const tasks = audioTasksFor(route.modelId, route.adapter);
  if (!tasks.length) return;
  const previous = route.operations;
  const prices = route.rates;
  function expand<T extends Rate>(rates: T[]): T[] {
    if (!tasks.some(isFalAudioTask)) return rates.map(({ operation: _, ...rate }) => rate as T);
    return rates.flatMap((r) => {
      const ops = r.operation ? [r.operation] : previous;
      return [...ops, ...tasks.filter((t) => !isFalAudioTask(t))].map((operation) => ({
        ...r,
        operation,
      }));
    });
  }
  route.operations = [...previous, ...tasks];
  route.rates = expand(prices);
  if (route.publishedPricing?.outputRates)
    route.publishedPricing = {
      ...route.publishedPricing,
      outputRates: expand(route.publishedPricing.outputRates),
    };
  if (tasks.some(isFalAudioTask))
    route.upstreamEndpoints = {
      ...Object.fromEntries(previous.map((op) => [op, route.upstreamModelId])),
      ...route.upstreamEndpoints,
    };
  for (const task of tasks) {
    const primary = route.upstreamEndpoints?.['text-to-speech'] ?? route.upstreamModelId;
    if (route.upstreamEndpoints || isFalAudioTask(task))
      route.upstreamEndpoints = {
        ...route.upstreamEndpoints,
        [task]: isFalAudioTask(task) ? 'bytedance/seed-audio-1.5/' + falMedia[task].path : primary,
      };
    if (isFalAudioTask(task)) {
      const { summary, rate } = falMedia[task];
      const source = { url: audioTaskSources[task], checkedAt: '2026-12-22', note: summary };
      const rateRows: Rate[] = rate
        ? [
            {
              resolution: '',
              operation: task,
              unit: 'output-second',
              usdMicros: rate,
              note: summary,
            },
          ]
        : [];
      route.rates.push(...rateRows);
      route.operationCapabilities = {
        ...route.operationCapabilities,
        [task]: {
          source,
          pricingSource: source,
          publishedPricing: { source, summary, conditions: [summary], outputRates: rateRows },
        },
      };
    } else if (task === 'text-to-dialogue' || task === 'voice-design') {
      route.operationCapabilities = {
        ...route.operationCapabilities,
        [task]: { source: { url: audioTaskSources[task], checkedAt: '2026-12-22' } },
      };
    }
  }
}
