import {
  isFalAudioTask,
  seedMediaCost,
  seedMediaLimits,
  maxStemOutputs,
  routePricingSourceForOperation,
  type GenerateInput,
  type Rate,
  type Route,
} from '@media-router/contracts';
import { getGenerationDefinition } from '@media-router/contracts/generation';
import { codeVideoQuote } from './code-video';
import {
  boundedVideoInputSeconds,
  maxTextTokens,
  resolveAtlasCloudGptImageSize,
  resolveAtlasCloudMiniMaxImageSize,
  typicalTextTokens,
  type BoundedTokenEstimate,
  type InputMediaHints,
  type ManagedQuoteOptions,
} from './token-pricing';

/**
 * Resolves the billed Atlas Cloud pixel tier for `openai/gpt-image-2.5-{sunburst,flare}-developer`
 * (`<=2 MP` -> `1K` $0.03, `<=5 MP` -> `2K` $0.05, `<=8.29 MP` -> `4K` $0.08).
 * Uses `resolveAtlasCloudGptImageSize()` so `2K` + `4:3` (`2880x2160`) / `3:4` (`2160x2880`)
 * (6.22 MP) and `aspectRatio: "auto" | "source"` (`size: "auto"`, up to 4K) reserve and settle
 * consistently with the exact wire dimensions submitted.
 */
export function resolveAtlasCloudGptImage25DeveloperTier(
  args: GenerateInput['input'],
): { tier: '1K' | '2K' | '4K'; dynamic: boolean } | null {
  const resolved = resolveAtlasCloudGptImageSize(args, false);
  if (!resolved) return null;
  if (resolved.dynamic) return { tier: '4K', dynamic: true };
  const pixels = (resolved.width ?? 0) * (resolved.height ?? 0);
  if (pixels <= 0) return null;
  if (pixels <= 2_000_000) return { tier: '1K', dynamic: false };
  if (pixels <= 5_000_000) return { tier: '2K', dynamic: false };
  if (pixels <= 8_294_400) return { tier: '4K', dynamic: false };
  return null;
}

function safeIntegerMicros(value: number): number | null {
  if (!Number.isFinite(value) || value < 0) return null;
  const rounded = Math.ceil(Number(value.toFixed(6)));
  return Number.isSafeInteger(rounded) ? rounded : null;
}

function findRate(
  route: Route,
  resolution: string | undefined,
  unit: Rate['unit'],
  operation?: GenerateInput['operation'],
): Rate | undefined {
  const target = (resolution ?? '').toLowerCase();
  if (operation) {
    const exact = route.rates.find(
      (r) =>
        r.unit === unit &&
        r.operation === operation &&
        (r.resolution ?? '').toLowerCase() === target,
    );
    if (exact) return exact;
  }
  const generic = route.rates.find(
    (r) => r.unit === unit && !r.operation && (r.resolution ?? '').toLowerCase() === target,
  );
  if (generic) return generic;
  return route.rates.find((r) => r.unit === unit && (r.resolution ?? '').toLowerCase() === target);
}

function countImageReferences(input: GenerateInput): number {
  const args = input.input;
  let count = 0;
  if (args.firstFrame) count += 1;
  if (args.lastFrame) count += 1;
  if (args.keyframes?.length) count += args.keyframes.length;
  for (const ref of args.references ?? []) {
    if (ref.type === 'image') count += 1;
  }
  return count;
}

function computeInputVideoSeconds(
  input: GenerateInput,
  inputMedia: InputMediaHints | undefined,
  maxPerClipSeconds: number,
  maxTotalSeconds?: number,
): {
  sourceSeconds: number;
  refSeconds: number;
  totalSeconds: number;
  hasVideoInput: boolean;
  allMeasured: boolean;
} {
  const args = input.input;
  let sourceSeconds = 0;
  let refSeconds = 0;
  let allMeasured = true;
  let hasVideoInput = false;

  if (args.sourceVideo) {
    hasVideoInput = true;
    const bound = boundedVideoInputSeconds(
      inputMedia?.sourceVideoDurationSeconds,
      maxPerClipSeconds,
    );
    sourceSeconds = bound.seconds;
    if (!bound.measured) allMeasured = false;
  }

  let videoRefIdx = 0;
  for (const ref of args.references ?? []) {
    if (ref.type === 'video') {
      hasVideoInput = true;
      const bound = boundedVideoInputSeconds(
        inputMedia?.referenceVideoDurationsSeconds?.[videoRefIdx],
        maxPerClipSeconds,
      );
      refSeconds += bound.seconds;
      if (!bound.measured) allMeasured = false;
      videoRefIdx += 1;
    }
  }

  let elementVideoIdx = 0;
  for (const el of args.elements ?? []) {
    if (el.video !== undefined) {
      hasVideoInput = true;
      const bound = boundedVideoInputSeconds(
        inputMedia?.elementVideoDurationsSeconds?.[elementVideoIdx],
        maxPerClipSeconds,
      );
      refSeconds += bound.seconds;
      if (!bound.measured) allMeasured = false;
      elementVideoIdx += 1;
    }
  }

  let totalSeconds = sourceSeconds + refSeconds;
  if (!allMeasured && maxTotalSeconds !== undefined) {
    totalSeconds = Math.min(totalSeconds, maxTotalSeconds);
  }
  return { sourceSeconds, refSeconds, totalSeconds, hasVideoInput, allMeasured };
}

/**
 * Sums exact measured billable input video durations (`Math.ceil(measured)` per clip, without the
 * `+1s` reservation headroom added by `boundedVideoInputSeconds`). Returns `allMeasured: false`
 * whenever any accepted video input lacks a verified positive container duration.
 */
function computeExactMeasuredInputVideoSeconds(
  input: GenerateInput,
  inputMedia: InputMediaHints | undefined,
  maxTotalSeconds?: number,
): {
  totalSeconds: number;
  hasVideoInput: boolean;
  allMeasured: boolean;
} {
  const args = input.input;
  let totalSeconds = 0;
  let hasVideoInput = false;
  let allMeasured = true;
  const addClip = (measured: number | null | undefined) => {
    hasVideoInput = true;
    if (typeof measured === 'number' && Number.isFinite(measured) && measured > 0) {
      totalSeconds += Math.ceil(measured);
    } else {
      allMeasured = false;
    }
  };

  if (args.sourceVideo) {
    addClip(inputMedia?.sourceVideoDurationSeconds);
  }
  let videoRefIdx = 0;
  for (const ref of args.references ?? []) {
    if (ref.type === 'video') {
      addClip(inputMedia?.referenceVideoDurationsSeconds?.[videoRefIdx]);
      videoRefIdx += 1;
    }
  }
  let elementVideoIdx = 0;
  for (const el of args.elements ?? []) {
    if (el.video !== undefined) {
      addClip(inputMedia?.elementVideoDurationsSeconds?.[elementVideoIdx]);
      elementVideoIdx += 1;
    }
  }

  if (maxTotalSeconds !== undefined) {
    totalSeconds = Math.min(totalSeconds, maxTotalSeconds);
  }
  return { totalSeconds, hasVideoInput, allMeasured };
}

function resolveOutputDuration(
  input: GenerateInput,
  inputMedia: InputMediaHints | undefined,
  minSeconds: number,
  maxSeconds: number,
  allowAutoOrOmitted: boolean,
): { seconds: number; bounded: boolean } | null {
  const raw = input.input.duration;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < minSeconds || raw > maxSeconds) return null;
    return { seconds: raw, bounded: false };
  }
  if (input.operation === 'video-edit' && raw === undefined) {
    const bound = boundedVideoInputSeconds(inputMedia?.sourceVideoDurationSeconds, maxSeconds);
    return { seconds: Math.max(minSeconds, bound.seconds), bounded: true };
  }
  if (allowAutoOrOmitted && (raw === 'auto' || raw === undefined)) {
    return { seconds: maxSeconds, bounded: true };
  }
  return null;
}

function makeEstimate(
  route: Route,
  input: GenerateInput,
  estimatedCostMicros: number | null,
  notice: string,
): BoundedTokenEstimate | null {
  if (estimatedCostMicros === null || !Number.isSafeInteger(estimatedCostMicros)) return null;
  return {
    estimatedCostMicros,
    source: routePricingSourceForOperation(route, input.operation),
    notices: [notice],
  };
}

function sizeToPixelTier(
  args: GenerateInput['input'],
  tiers: ReadonlyArray<readonly [tier: string, maxPixels: number]>,
  fallbackTier: string,
): string | null {
  if (args.size) {
    const { width, height } = args.size;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0)
      return null;
    const area = width * height;
    for (const [tier, maxPx] of tiers) {
      if (area <= maxPx) return tier;
    }
    return tiers[tiers.length - 1]?.[0] ?? null;
  }
  return args.resolution ?? fallbackTier;
}

function alibabaManagedQuote(
  route: Route,
  input: GenerateInput,
  options?: ManagedQuoteOptions,
): BoundedTokenEstimate | null {
  if (route.adapter !== 'alibaba') return null;
  const args = input.input;
  const count = args.count ?? 1;
  if (!Number.isInteger(count) || count < 1) return null;

  // 1. Qwen Image (2.1 Turbo, 2.1 Pro, 3.0 Pro)
  if (route.upstreamModelId.startsWith('qwen-image-')) {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const tier = sizeToPixelTier(
      args,
      [
        ['1K', 1024 * 1024],
        ['2K', 2048 * 2048],
      ],
      '1K',
    );
    if (!tier) return null;
    const rate = findRate(route, tier, 'image', 'text-to-image');
    if (!rate) return null;
    const refImages = (args.references ?? []).filter((r) => r.type === 'image').length;
    const isSingapore = route.deploymentId === 'alibaba-model-studio-ap-southeast-1';
    const perInputImageMicros =
      route.upstreamModelId === 'qwen-image-3.0-pro' ? (isSingapore ? 3_000 : 2_750) : 0;
    const total = safeIntegerMicros(rate.usdMicros * count + refImages * perInputImageMicros);
    return makeEstimate(
      route,
      input,
      total,
      `Published Alibaba Model Studio ${tier} tariff (${count} output image${count === 1 ? '' : 's'}${refImages > 0 && perInputImageMicros > 0 ? ` + ${refImages} input image surcharge` : ''}); settled against reported usage on completion.`,
    );
  }

  // 2. HappyHorse 1.1 (t2v, i2v, r2v — input media is unbilled)
  if (route.upstreamModelId === 'happyhorse-1.1') {
    if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(input.operation))
      return null;
    const rate = findRate(route, args.resolution, 'output-second');
    const dur = resolveOutputDuration(input, options?.inputMedia, 3, 15, false);
    if (!rate || !dur) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(rate.usdMicros * dur.seconds * count),
      `Published Alibaba Model Studio HappyHorse 1.1 tariff (${dur.seconds}s at ${args.resolution}; reference images unbilled).`,
    );
  }

  // 3. HappyWan & HappyWan Prime (t2v, i2v, r2v, video-edit, video-extend)
  if (route.upstreamModelId === 'happywan' || route.upstreamModelId === 'happywan-prime') {
    if (
      ![
        'text-to-video',
        'image-to-video',
        'reference-to-video',
        'video-edit',
        'video-extend',
      ].includes(input.operation)
    )
      return null;
    const rate = findRate(route, args.resolution, 'output-second', 'text-to-video');
    const dur = resolveOutputDuration(input, options?.inputMedia, 2, 45, true);
    if (!rate || !dur) return null;
    const isPrime = route.upstreamModelId === 'happywan-prime';
    const isSingapore = route.deploymentId === 'alibaba-model-studio-ap-southeast-1';
    const inputVideoRate = isPrime
      ? isSingapore
        ? ({ '480p': 40_800, '720p': 84_000, '1080p': 168_000 }[
            (args.resolution ?? '').toLowerCase()
          ] ?? Math.ceil(rate.usdMicros * 0.6))
        : ({ '480p': 38_160, '720p': 76_319, '1080p': 152_639 }[
            (args.resolution ?? '').toLowerCase()
          ] ?? Math.ceil(rate.usdMicros * 0.6))
      : rate.usdMicros;
    const videoIn = computeInputVideoSeconds(input, options?.inputMedia, 45);
    const total = safeIntegerMicros(
      (dur.seconds * rate.usdMicros + videoIn.totalSeconds * inputVideoRate) * count,
    );
    return makeEstimate(
      route,
      input,
      total,
      `Bounded Alibaba ${isPrime ? 'HappyWan Prime' : 'HappyWan'} reservation (${dur.seconds}s output${videoIn.hasVideoInput ? ` + ${videoIn.totalSeconds}s input video` : ''} at ${args.resolution}${videoIn.hasVideoInput && !videoIn.allMeasured ? '; bounded by max clip length until uploaded video is inspected' : ''}); settled against reported DashScope durations and unused credit is released.`,
    );
  }

  // 4. Wan 3.0 & Wan 3.0 Prime (t2v, i2v, r2v)
  if (route.upstreamModelId === 'wan3.0-video' || route.upstreamModelId === 'wan3.0-video-prime') {
    if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(input.operation))
      return null;
    const rate = findRate(route, args.resolution, 'output-second', 'text-to-video');
    const dur = resolveOutputDuration(input, options?.inputMedia, 2, 30, true);
    if (!rate || !dur) return null;
    const videoIn = computeInputVideoSeconds(input, options?.inputMedia, 30);
    const total = safeIntegerMicros((dur.seconds + videoIn.totalSeconds) * rate.usdMicros * count);
    return makeEstimate(
      route,
      input,
      total,
      `Bounded Alibaba Wan 3.0 reservation (${dur.seconds}s output${videoIn.hasVideoInput ? ` + ${videoIn.totalSeconds}s reference video` : ''} at ${args.resolution}); settled against reported durations on completion.`,
    );
  }

  return null;
}

function byteplusSeedreamManagedQuote(
  route: Route,
  input: GenerateInput,
): BoundedTokenEstimate | null {
  if (route.adapter !== 'byteplus' || !route.modelId.startsWith('bytedance/seedream-')) return null;
  if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;

  const args = input.input;
  const count = args.count ?? 1;
  if (!Number.isInteger(count) || count < 1) return null;

  const tier =
    route.modelId === 'bytedance/seedream-5.0-lite' || route.modelId === 'bytedance/seedream-4.5'
      ? sizeToPixelTier(
          args,
          [
            ['2K', 4_500_000],
            ['3K', 10_000_000],
            ['4K', 20_000_000],
          ],
          '2K',
        )
      : route.modelId === 'bytedance/seedream-5.5'
        ? sizeToPixelTier(
            args,
            [
              ['1K', 1_100_000],
              ['1.5K', 2_601_123],
              ['2K', 4_624_220],
              ['4K', 8_294_400],
            ],
            route.resolutions[0] ?? '1K',
          )
        : sizeToPixelTier(
            args,
            [
              ['1K', 1_100_000],
              ['1.5K', 2_610_000],
              ['2K', 4_500_000],
              ['4K', 20_000_000],
            ],
            route.resolutions[0] ?? '2K',
          );
  if (!tier) return null;
  const seedream55Custom4k =
    route.modelId === 'bytedance/seedream-5.5' && tier.toUpperCase() === '4K';
  const rate = seedream55Custom4k
    ? null
    : (findRate(route, tier, 'image', 'text-to-image') ??
      findRate(route, route.resolutions[route.resolutions.length - 1], 'image', 'text-to-image'));
  const baseOutputMicros = seedream55Custom4k ? 79_000 : (rate?.usdMicros ?? null);
  if (baseOutputMicros === null) return null;

  const refImages = (args.references ?? []).filter((r) => r.type === 'image').length;
  const perInputImageMicros =
    route.modelId === 'bytedance/seedream-5.5'
      ? 8_000
      : route.modelId === 'bytedance/seedream-5.0-pro'
        ? 3_000
        : 0;
  const layers = args.layers ?? 0;
  const perLayerMicros =
    route.modelId === 'bytedance/seedream-5.0-pro' && layers > 0
      ? tier.toUpperCase() === '2K'
        ? 45_000
        : 22_500
      : 0;
  const total = safeIntegerMicros(
    baseOutputMicros * count + refImages * perInputImageMicros + layers * perLayerMicros,
  );
  return makeEstimate(
    route,
    input,
    total,
    `Published BytePlus ModelArk ${tier} Seedream tariff (${count} output image${count === 1 ? '' : 's'}${refImages > 0 && perInputImageMicros > 0 ? ` + ${refImages} input image surcharge` : ''}${layers > 0 ? ` + ${layers} layers` : ''}).`,
  );
}

function bflManagedQuote(
  route: Route,
  input: GenerateInput,
  options?: ManagedQuoteOptions,
): BoundedTokenEstimate | null {
  if (route.adapter !== 'bfl') return null;
  const args = input.input;
  const count = args.count ?? 1;
  if (!Number.isInteger(count) || count < 1) return null;

  if (route.upstreamModelId === 'flux-3-image' || route.upstreamModelId === 'flux-3-image-klein') {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const tier = sizeToPixelTier(
      args,
      [
        ['768sq', 768 * 768],
        ['1K', 1024 * 1024],
        ['1.5K', 1536 * 1536],
        ['2K', 2048 * 2048],
        ['4K', 4096 * 4096],
      ],
      '1K',
    );
    if (!tier) return null;
    const rate = findRate(route, tier, 'image', 'text-to-image');
    if (!rate) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(rate.usdMicros * count),
      `Published BFL FLUX 3 ${tier} output-tier tariff (${count} output image${count === 1 ? '' : 's'}; multi-reference inputs add no extra fee).`,
    );
  }

  if (route.upstreamModelId === 'flux-3-video') {
    if (input.operation === 'video-edit') {
      if (args.duration !== undefined) return null;
      const dur = resolveOutputDuration(
        { ...input, input: { ...args, duration: undefined } },
        options?.inputMedia,
        1,
        15,
        true,
      );
      if (!dur) return null;
      // FLUX Video Edit [fast]: $0.03 / output second (sources above 720p downscaled to 720p).
      return makeEstimate(
        route,
        input,
        safeIntegerMicros(30_000 * dur.seconds * count),
        `Bounded BFL FLUX 3 Video Edit reservation ($0.03/s × ${dur.seconds}s); settled against reported BFL credits on completion.`,
      );
    }
    if (input.operation === 'video-extend') {
      const dur = resolveOutputDuration(input, options?.inputMedia, 5, 15, true);
      if (!dur) return null;
      const res = (args.resolution ?? '720p').toLowerCase();
      const extendRates: Record<string, number> = {
        '720p': 210_000,
        '1080p': 270_000,
        '1440p': 310_000,
        '2160p': 450_000,
      };
      const perSecond = args.draft ? 120_000 : extendRates[res];
      if (!perSecond) return null;
      return makeEstimate(
        route,
        input,
        safeIntegerMicros(perSecond * dur.seconds * count),
        `Published BFL FLUX 3 Video continuation tariff (${dur.seconds}s at ${args.draft ? 'draft' : res}); settled against reported BFL credits.`,
      );
    }
    if (input.operation === 'text-to-video' || input.operation === 'image-to-video') {
      const dur = resolveOutputDuration(input, options?.inputMedia, 5, 20, true);
      if (!dur) return null;
      const rate = findRate(route, args.resolution ?? '720p', 'output-second');
      if (!rate) return null;
      const perSecond = args.draft ? 60_000 : rate.usdMicros;
      return makeEstimate(
        route,
        input,
        safeIntegerMicros(perSecond * dur.seconds * count),
        `Bounded BFL FLUX 3 Video reservation (${dur.seconds}s at ${args.draft ? 'draft' : (args.resolution ?? '720p')}); settled against reported BFL credits.`,
      );
    }
  }

  return null;
}

function klingManagedQuote(
  route: Route,
  input: GenerateInput,
  options?: ManagedQuoteOptions,
): BoundedTokenEstimate | null {
  if (
    route.modelId === 'kling/kling-image-4.0' &&
    (route.adapter === 'kling' || route.adapter === 'fal')
  ) {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const args = input.input;
    const count = args.count ?? 1;
    if (!Number.isInteger(count) || count < 1 || count > 9) return null;
    const res = (args.resolution ?? '2K').toUpperCase();
    const outputRate = ({ '2K': 63_000, '4K': 94_000, '8K': 157_000 } as Record<string, number>)[
      res
    ];
    if (!outputRate) return null;
    const refCount = countImageReferences(input);
    const totalMicros = refCount * 3_000 + outputRate * count;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(totalMicros),
      refCount > 0
        ? `Published ${route.adapter === 'fal' ? 'fal ' : ''}Kling Image 4.0 tariff (${count} × ${res} output + ${refCount} reference image${refCount === 1 ? '' : 's'} at $0.003 each).`
        : `Published ${route.adapter === 'fal' ? 'fal ' : ''}Kling Image 4.0 tariff (${count} × ${res} output).`,
    );
  }

  if (route.modelId === 'kling/kling-4.5-preview') {
    if (
      route.adapter !== 'kling' &&
      route.adapter !== 'fal' &&
      route.adapter !== 'pika' &&
      route.adapter !== 'runway' &&
      route.adapter !== 'replicate'
    ) {
      return null;
    }
    if (input.operation !== 'text-to-video' && input.operation !== 'image-to-video') return null;
    const args = input.input;
    const count = args.count ?? 1;
    if (!Number.isInteger(count) || count !== 1) return null;

    if (args.draftJobId) {
      if (route.adapter === 'replicate' || args.draft) return null;
      if (args.resolution && args.resolution.toLowerCase() !== '1080p') return null;
      const rawDraftOut = options?.inputMedia?.draftOutputDurationSeconds;
      const hasKnownDuration =
        typeof rawDraftOut === 'number' && Number.isFinite(rawDraftOut) && rawDraftOut > 0;
      if (route.adapter === 'runway') {
        const runwaySeconds = hasKnownDuration ? Math.min(45, Math.max(3, rawDraftOut)) : 45;
        const credits = Math.max(74, Math.ceil(24.6 * runwaySeconds));
        return makeEstimate(
          route,
          input,
          safeIntegerMicros(credits * 10_000),
          hasKnownDuration
            ? `Published Runway Kling 4.5 Preview 1080p draft-enhancement tariff (${credits} credits = $${(credits / 100).toFixed(2)} for ${runwaySeconds}s inherited from draft, 74-credit minimum).`
            : `Bounded Runway Kling 4.5 Preview 1080p draft-enhancement reservation (${credits} credits = $${(credits / 100).toFixed(2)} covering up to 45s at 24.6 credits/s, rounded up); settled at actual draft duration.`,
        );
      }
      const seconds = hasKnownDuration ? Math.min(45, Math.max(3, Math.round(rawDraftOut))) : 45;
      const draftRate = findRate(route, '1080p', 'output-second', input.operation)?.usdMicros;
      if (!draftRate) return null;
      const totalMicros = draftRate * seconds;
      const rateUsd = `$${(draftRate / 1_000_000).toFixed(3)}/s`;
      return makeEstimate(
        route,
        input,
        safeIntegerMicros(totalMicros),
        hasKnownDuration
          ? `Published ${route.adapter === 'kling' ? 'Kling AI' : route.adapter} Kling 4.5 Preview 1080p draft-to-video tariff (${seconds}s inherited from draft at ${rateUsd}).`
          : `Bounded ${route.adapter === 'kling' ? 'Kling AI' : route.adapter} Kling 4.5 Preview 1080p draft-to-video reservation (up to 45s at ${rateUsd}); settled against actual draft duration and unused credit is released.`,
      );
    }

    const res = (args.resolution ?? '1080p').toLowerCase();
    if (res !== '480p' && res !== '1080p') return null;
    if (args.draft) {
      if (route.adapter === 'replicate' || res !== '480p') return null;
    }

    const allowAuto =
      route.adapter === 'kling' || route.adapter === 'fal' || route.adapter === 'runway';
    let seconds: number;
    let runwaySeconds: number;
    let bounded = false;
    if (typeof args.duration === 'number') {
      if (!Number.isInteger(args.duration) || args.duration < 3 || args.duration > 45) return null;
      seconds = args.duration;
      runwaySeconds = args.duration;
    } else if (allowAuto && (args.duration === 'auto' || args.duration === undefined)) {
      const rawDelivered = options?.inputMedia?.deliveredOutputDurationSeconds;
      if (typeof rawDelivered === 'number' && Number.isFinite(rawDelivered) && rawDelivered > 0) {
        runwaySeconds = Math.min(45, Math.max(3, rawDelivered));
        seconds = Math.min(45, Math.max(3, Math.round(rawDelivered)));
      } else {
        seconds = 45;
        runwaySeconds = 45;
        bounded = true;
      }
    } else {
      return null;
    }

    if (route.adapter === 'runway') {
      const rateCredits = res === '480p' ? 6.6 : 24.6;
      const minCredits = res === '480p' ? 20 : 74;
      const credits = Math.max(minCredits, Math.ceil(rateCredits * runwaySeconds));
      return makeEstimate(
        route,
        input,
        safeIntegerMicros(credits * 10_000),
        bounded
          ? `Bounded Runway Kling 4.5 Preview auto-duration reservation (${credits} credits = $${(credits / 100).toFixed(2)} covering up to 45s at ${res}, ${rateCredits} credits/s rounded up); settled on actual delivered output length.`
          : `Published Runway Kling 4.5 Preview tariff (${credits} credits = $${(credits / 100).toFixed(2)} for ${runwaySeconds}s at ${res}, ${minCredits}-credit minimum).`,
      );
    }

    const unitRate = findRate(route, res, 'output-second', input.operation)?.usdMicros;
    if (!unitRate) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(unitRate * seconds),
      bounded
        ? `Bounded Kling 4.5 Preview auto-duration reservation (up to 45s at ${res}, $${(unitRate / 1_000_000).toFixed(3)}/s); settled against actual output duration and unused credit is released.`
        : `Published Kling 4.5 Preview tariff (${seconds}s at ${res}${args.draft ? ', Draft Mode' : ''}).`,
    );
  }

  if (
    route.adapter !== 'kling' &&
    !(route.adapter === 'fal' && route.modelId.startsWith('kling/kling-4.0')) &&
    !(route.adapter === 'runway' && route.modelId.startsWith('kling/kling-4.0')) &&
    !(route.adapter === 'pika' && route.modelId === 'kling/kling-4.0') &&
    !(route.adapter === 'replicate' && route.modelId === 'kling/kling-4.0')
  )
    return null;

  const args = input.input;
  const count = args.count ?? 1;
  if (!Number.isInteger(count) || count < 1) return null;

  const isFlash = route.modelId === 'kling/kling-4.0-flash';
  const maxDuration = isFlash ? 20 : 30;
  const res = (args.resolution ?? '720p').toLowerCase();
  const isRunwayStandardKlingEdit =
    route.adapter === 'runway' &&
    route.upstreamModelId === 'kling_4' &&
    input.operation === 'video-edit';
  if (isRunwayStandardKlingEdit && args.duration !== undefined) return null;
  const allowAutoEditDuration =
    isRunwayStandardKlingEdit || (route.adapter === 'fal' && input.operation === 'video-edit');
  const dur = resolveOutputDuration(
    input,
    options?.inputMedia,
    3,
    maxDuration,
    allowAutoEditDuration,
  );
  if (!dur) return null;

  // Kling bills across every active input video clip (sourceVideo, reference videos, and up to
  // 3 video elements, each up to 10s); never clamp multi-clip totals to a single output cap.
  const videoIn = computeInputVideoSeconds(input, options?.inputMedia, 10);

  // Runway Kling 4.0 Flash has whole-credit rounding + 29-credit ($0.29) minimum.
  if (route.adapter === 'runway' && isFlash) {
    if (res !== '720p') return null;
    const credits = videoIn.hasVideoInput
      ? Math.max(29, Math.ceil(6.3 * (dur.seconds + Math.max(videoIn.totalSeconds, dur.seconds))))
      : Math.max(29, Math.ceil(9.4 * dur.seconds));
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(credits * 10_000 * count),
      `Published Runway Kling 4.0 Flash tariff (${credits} credits = $${(credits / 100).toFixed(2)} for ${dur.seconds}s${videoIn.hasVideoInput ? ` + ${videoIn.totalSeconds}s input video` : ''}, 29-credit minimum).`,
    );
  }

  const withoutVideoRate = isFlash
    ? res === '720p'
      ? 94_000
      : null
    : route.adapter === 'pika'
      ? ({ '720p': 125_600, '1080p': 188_000 }[res] ?? null)
      : ({ '720p': 157_000, '1080p': 235_000, '4k': 549_000 }[res] ?? null);
  const withVideoRate = isFlash
    ? res === '720p'
      ? 63_000
      : null
    : route.adapter === 'pika'
      ? ({ '720p': 75_200, '1080p': 112_800 }[res] ?? null)
      : ({ '720p': 94_000, '1080p': 141_000, '4k': 329_000 }[res] ?? null);
  if (withoutVideoRate === null || withVideoRate === null) return null;
  if (res === '4k' && route.adapter !== 'kling') return null;

  const totalMicros = videoIn.hasVideoInput
    ? withVideoRate * (dur.seconds + Math.max(videoIn.totalSeconds, dur.seconds)) * count
    : withoutVideoRate * dur.seconds * count;

  return makeEstimate(
    route,
    input,
    safeIntegerMicros(totalMicros),
    videoIn.hasVideoInput
      ? `Bounded Kling ${isFlash ? '4.0 Flash' : '4.0'} video-input reservation (${dur.seconds}s output + max(${videoIn.totalSeconds}s input, ${dur.seconds}s output) at ${res}); settled against authoritative provider usage and unused credit is released.`
      : `Published Kling ${isFlash ? '4.0 Flash' : '4.0'} tariff (${dur.seconds}s at ${res}).`,
  );
}

function minimaxVideoManagedQuote(
  route: Route,
  input: GenerateInput,
  options?: ManagedQuoteOptions,
): BoundedTokenEstimate | null {
  const isDirect = route.adapter === 'minimax' && !route.modelId.includes('image');
  const isFal =
    route.adapter === 'fal' &&
    (route.modelId === 'minimax/h3' ||
      route.modelId === 'minimax/h3-max' ||
      route.modelId === 'fal/h3-max-turbo');
  if (!isDirect && !isFal) return null;
  if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(input.operation))
    return null;

  const args = input.input;
  const count = args.count ?? 1;
  if (!Number.isInteger(count) || count < 1) return null;

  const res = (args.resolution ?? '').toLowerCase();
  const isH3MaxFamily = route.modelId === 'minimax/h3-max' || route.modelId === 'fal/h3-max-turbo';
  const minDur = isH3MaxFamily ? 0.92 : 4;
  const dur = resolveOutputDuration(input, options?.inputMedia, minDur, 15, false);
  if (!dur) return null;

  const imageCount = countImageReferences(input);
  const videoIn = computeInputVideoSeconds(input, options?.inputMedia, 15);

  if (isDirect) {
    const rate = findRate(route, res, 'output-second');
    if (!rate) return null;
    let inputVideoRate = rate.usdMicros;
    let freeImages = 5;
    let extraImageMicros = 40_000;
    if (route.modelId === 'minimax/h3-highspeed') {
      extraImageMicros = 30_000;
    } else if (route.modelId === 'minimax/h3-lite') {
      extraImageMicros = 20_000;
    } else if (route.modelId === 'minimax/h3-max') {
      freeImages = 2;
      extraImageMicros = 74_000;
      inputVideoRate = res === '480p' ? 55_300 : 143_000;
    }
    const extraImages = Math.max(0, imageCount - freeImages);
    const total =
      (dur.seconds * rate.usdMicros +
        videoIn.totalSeconds * inputVideoRate +
        extraImages * extraImageMicros) *
      count;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(total),
      `Bounded MiniMax ${route.modelId} reservation (${dur.seconds}s at ${args.resolution}${extraImages > 0 ? ` + ${extraImages} billable reference image(s)` : ''}${videoIn.hasVideoInput ? ` + ${videoIn.totalSeconds}s input video` : ''}).`,
    );
  }

  // fal MiniMax H3 / H3 Max / H3 Max Turbo
  if (route.modelId === 'minimax/h3') {
    const rate = findRate(route, res, 'output-second', 'text-to-video');
    if (!rate) return null;
    const extraImages = Math.max(0, imageCount - 5);
    const total =
      ((dur.seconds + videoIn.totalSeconds) * rate.usdMicros + extraImages * 80_000) * count;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(total),
      `Bounded fal MiniMax H3 reservation (${dur.seconds}s at ${args.resolution}${extraImages > 0 ? ` + ${extraImages} extra reference image(s)` : ''}${videoIn.hasVideoInput ? ` + ${videoIn.totalSeconds}s input video` : ''}).`,
    );
  }

  // fal H3 Max / H3 Max Turbo: output can run ~0.7s longer than requested -> +1s ceiling on media/expanded modes.
  // fal H3 Max Turbo reference-to-video bills at H3 Max per-second rates ($0.05/$0.08/$0.16) + $0.02/1K excess ref tokens,
  // while text-to-video and image-to-video remain $0.025/$0.04/$0.08 per second.
  const isTurbo = route.modelId === 'fal/h3-max-turbo';
  const useTurboBaseRates = isTurbo && input.operation !== 'reference-to-video';
  const baseRates: Record<string, number> = useTurboBaseRates
    ? { '480p': 25_000, '768p': 40_000, '1080p': 80_000 }
    : { '480p': 50_000, '768p': 80_000, '1080p': 160_000 };
  const perSecond = baseRates[res];
  if (!perSecond) return null;

  const billedDuration = dur.seconds + 1;
  let refTokenSurchargeMicros = 0;
  if (input.operation === 'reference-to-video') {
    const estimatedRefTokens = imageCount * 2_048 + videoIn.totalSeconds * 1_024;
    const billableRefTokens = Math.max(0, estimatedRefTokens - 4_096);
    const per1kMicros = 20_000;
    refTokenSurchargeMicros = Math.ceil((billableRefTokens * per1kMicros) / 1_000);
    if (imageCount === 0 && !videoIn.hasVideoInput) {
      // Auto-generated reference image ceiling (~$0.04) when refs omitted.
      refTokenSurchargeMicros += 40_000;
    }
  }
  const total = (billedDuration * perSecond + refTokenSurchargeMicros) * count;
  return makeEstimate(
    route,
    input,
    safeIntegerMicros(total),
    `Bounded fal ${isTurbo ? 'H3 Max Turbo' : 'MiniMax H3 Max'} reservation (${billedDuration}s duration ceiling at ${args.resolution}${refTokenSurchargeMicros > 0 ? ' + reference-token ceiling' : ''}); settled against fal billing events when configured.`,
  );
}

function pikaManagedQuote(
  route: Route,
  input: GenerateInput,
  options?: ManagedQuoteOptions,
): BoundedTokenEstimate | null {
  if (route.adapter !== 'pika') return null;
  const args = input.input;
  const count = args.count ?? 1;
  if (!Number.isInteger(count) || count < 1) return null;

  // 1. Pika H3 Flex
  if (route.modelId === 'pika/h3-flex') {
    if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(input.operation))
      return null;
    const rate = findRate(route, args.resolution, 'output-second', input.operation);
    const dur = resolveOutputDuration(input, options?.inputMedia, 5, 15, false);
    if (!rate || !dur) return null;
    const videoIn = computeInputVideoSeconds(input, options?.inputMedia, 15);
    const rewriteMicros =
      args.promptExpansion !== undefined &&
      args.promptExpansion !== false &&
      args.promptExpansion !== 'none' &&
      args.promptExpansion !== 'disabled'
        ? 20_000
        : 0;
    const audioStemMicros = args.targetAudio ? 1_000 * dur.seconds : 0;
    const total =
      ((dur.seconds + videoIn.totalSeconds) * rate.usdMicros + rewriteMicros + audioStemMicros) *
      count;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(total),
      `Bounded Pika H3 Flex reservation (${dur.seconds}s${videoIn.hasVideoInput ? ` + ${videoIn.totalSeconds}s input video` : ''} at ${args.resolution}); settled against authoritative Pika billing.charge_micro_usd.`,
    );
  }

  // 2. Pika HappyWan & HappyWan Prime
  if (route.modelId === 'alibaba/happy-wan' || route.modelId === 'alibaba/happy-wan-prime') {
    if (
      ![
        'text-to-video',
        'image-to-video',
        'reference-to-video',
        'video-edit',
        'video-extend',
      ].includes(input.operation)
    )
      return null;
    const rate = findRate(route, args.resolution, 'output-second', 'text-to-video');
    const dur = resolveOutputDuration(input, options?.inputMedia, 2, 45, true);
    if (!rate || !dur) return null;
    const isPrime = route.modelId === 'alibaba/happy-wan-prime';
    const res = (args.resolution ?? '').toLowerCase();
    const inputVideoRate = isPrime
      ? ({ '480p': 40_800, '720p': 84_000, '1080p': 168_000 }[res] ??
        Math.ceil(rate.usdMicros * 0.6))
      : rate.usdMicros;
    const videoIn = computeInputVideoSeconds(input, options?.inputMedia, 45);
    const total = (dur.seconds * rate.usdMicros + videoIn.totalSeconds * inputVideoRate) * count;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(total),
      `Bounded Pika ${isPrime ? 'HappyWan Prime' : 'HappyWan'} reservation (${dur.seconds}s output${videoIn.hasVideoInput ? ` + ${videoIn.totalSeconds}s input video` : ''} at ${args.resolution}); settled against authoritative Pika billing.charge_micro_usd and unused credit is released.`,
    );
  }

  // 3. Pika Alibaba Wan 3.0 & Wan 3.0 Prime
  if (route.modelId === 'alibaba/wan-3.0' || route.modelId === 'alibaba/wan-3.0-prime') {
    if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(input.operation))
      return null;
    const isPrime = route.modelId === 'alibaba/wan-3.0-prime';
    const res = (args.resolution ?? '').toLowerCase();
    const rate = isPrime
      ? ({ '480p': 51_000, '720p': 105_000, '1080p': 210_000 }[res] ?? null)
      : ({ '480p': 32_500, '720p': 65_000, '1080p': 130_000 }[res] ?? null);
    const dur = resolveOutputDuration(input, options?.inputMedia, 2, 30, true);
    if (!rate || !dur) return null;
    const videoIn = computeInputVideoSeconds(input, options?.inputMedia, 30);
    const total = (dur.seconds + videoIn.totalSeconds) * rate * count;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(total),
      `Bounded Pika ${isPrime ? 'Wan 3.0 Prime' : 'Wan 3.0'} reservation (${dur.seconds}s output${videoIn.hasVideoInput ? ` + ${videoIn.totalSeconds}s input video` : ''} at ${args.resolution}); settled against authoritative Pika billing.charge_micro_usd.`,
    );
  }

  // 4. Pika MiniMax H3
  if (route.modelId === 'minimax/h3') {
    if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(input.operation))
      return null;
    const res = (args.resolution ?? '').toLowerCase();
    const rate = { '768p': 80_000, '2k': 130_000 }[res] ?? null;
    const dur = resolveOutputDuration(input, options?.inputMedia, 4, 15, false);
    if (!rate || !dur) return null;
    const videoIn = computeInputVideoSeconds(input, options?.inputMedia, 15);
    const extraImages = Math.max(0, countImageReferences(input) - 5);
    const total = ((dur.seconds + videoIn.totalSeconds) * rate + extraImages * 40_000) * count;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(total),
      `Bounded Pika MiniMax H3 reservation (${dur.seconds}s at ${args.resolution}${extraImages > 0 ? ` + ${extraImages} extra image(s)` : ''}${videoIn.hasVideoInput ? ` + ${videoIn.totalSeconds}s input video` : ''}); settled against authoritative Pika billing.charge_micro_usd.`,
    );
  }

  // 5. Pika xAI Grok Imagine Video 1.5 (i2v) & Grok Imagine Video (video-edit)
  if (route.modelId === 'xai/grok-imagine-video-1.5') {
    if (input.operation !== 'image-to-video') return null;
    const res = (args.resolution ?? '720p').toLowerCase();
    const rate = { '480p': 84_000, '720p': 147_000 }[res] ?? null;
    const dur = resolveOutputDuration(input, options?.inputMedia, 1, 15, false);
    if (!rate || !dur) return null;
    const images = countImageReferences(input);
    const total = (dur.seconds * rate + images * 10_500) * count;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(total),
      `Published Pika Grok Imagine Video 1.5 tariff (${dur.seconds}s at ${res}${images > 0 ? ` + ${images} input image` : ''}); settled against authoritative Pika billing.charge_micro_usd.`,
    );
  }
  if (route.modelId === 'xai/grok-imagine-video') {
    if (input.operation !== 'video-edit') return null;
    if (args.duration !== undefined) return null;
    const dur = resolveOutputDuration(
      { ...input, input: { ...args, duration: undefined } },
      options?.inputMedia,
      1,
      15,
      true,
    );
    if (!dur) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(dur.seconds * 84_000 * count),
      `Bounded Pika Grok Imagine Video edit reservation ($0.084/s × ${dur.seconds}s); settled against authoritative Pika billing.charge_micro_usd.`,
    );
  }

  // 6. Pika xAI Grok Imagine Image 2.0
  if (route.modelId === 'xai/grok-imagine-image-2.0') {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const tier = (args.resolution ?? '1K').toUpperCase();
    const effectiveQuality =
      args.quality === undefined
        ? input.operation === 'image-edit'
          ? 'medium'
          : 'low'
        : args.quality === 'auto'
          ? 'medium'
          : args.quality;
    const table: Record<string, Record<string, number>> = {
      low: { '1K': 42_000, '2K': 63_000 },
      medium: { '1K': 63_000, '2K': 84_000 },
    };
    const perImage = table[effectiveQuality]?.[tier];
    if (!perImage) return null;
    const refImages = (args.references ?? []).filter((r) => r.type === 'image').length;
    const total = (perImage + refImages * 10_500) * count;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(total),
      `Published Pika Grok Imagine Image 2.0 ${effectiveQuality} ${tier} tariff (${count} output${refImages > 0 ? ` + ${refImages} input image surcharge` : ''}); settled against authoritative Pika billing.charge_micro_usd.`,
    );
  }

  // 7. Pika ByteDance Seedream 5.0 Pro
  if (route.modelId === 'bytedance/seedream-5.0-pro') {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const tier = (args.resolution ?? '1K').toUpperCase();
    const base = { '1K': 38_250, '1.5K': 38_250, '2K': 76_500 }[tier] ?? null;
    if (!base) return null;
    const refImages = (args.references ?? []).filter((r) => r.type === 'image').length;
    const total = (base + refImages * 2_550) * count;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(total),
      `Published Pika Seedream 5.0 Pro ${tier} tariff (${count} output${refImages > 0 ? ` + ${refImages} input image surcharge` : ''}); settled against authoritative Pika billing.charge_micro_usd.`,
    );
  }

  // 8. Pika Meta Muse Video 2 (720p 4–30s: $0.088/s output + $0.088/s input video on video-edit and video-extend)
  if (route.modelId === 'meta/muse-video-2') {
    if (
      ![
        'text-to-video',
        'image-to-video',
        'reference-to-video',
        'video-edit',
        'video-extend',
      ].includes(input.operation)
    )
      return null;
    if ((args.resolution ?? '720p').toLowerCase() !== '720p') return null;
    const dur = resolveOutputDuration(input, options?.inputMedia, 4, 30, false);
    if (!dur) return null;
    const perSecond = 88_000;
    const hasVideoInputs =
      input.operation === 'video-edit' ||
      input.operation === 'video-extend' ||
      Boolean(args.sourceVideo) ||
      (args.references ?? []).some((ref) => ref.type === 'video');
    if (!hasVideoInputs) {
      return makeEstimate(
        route,
        input,
        safeIntegerMicros(perSecond * dur.seconds * count),
        `Published Pika Muse Video 2 tariff ($0.088/s at 720p × ${dur.seconds}s; native audio, reference images, and reference audio unbilled); settled against authoritative Pika billing.charge_micro_usd.`,
      );
    }
    const reserveVideoIn = computeInputVideoSeconds(input, options?.inputMedia, 30, 30);
    const reserveInputSeconds = Math.min(30, reserveVideoIn.totalSeconds);
    const measuredVideoIn = computeExactMeasuredInputVideoSeconds(input, options?.inputMedia, 30);
    const exactInputSeconds = measuredVideoIn.allMeasured
      ? Math.min(30, measuredVideoIn.totalSeconds)
      : reserveInputSeconds;
    const estimatedMicros = safeIntegerMicros(
      (dur.seconds + exactInputSeconds) * perSecond * count,
    );
    const reservationMicros = safeIntegerMicros(
      (dur.seconds + reserveInputSeconds) * perSecond * count,
    );
    if (estimatedMicros === null || reservationMicros === null) return null;
    return {
      estimatedCostMicros: estimatedMicros,
      ...(reservationMicros > estimatedMicros ? { reservationMicros } : {}),
      source: routePricingSourceForOperation(route, input.operation),
      notices: [
        measuredVideoIn.allMeasured
          ? `Published Pika Muse Video 2 tariff (${dur.seconds}s output + ${exactInputSeconds}s measured input video at $0.088/s, 720p; settled against authoritative Pika billing.charge_micro_usd).`
          : `Bounded Pika Muse Video 2 reservation (${dur.seconds}s output + up to ${reserveInputSeconds}s input video ceiling at $0.088/s, 720p; settled against authoritative Pika billing.charge_micro_usd and unused credit is released).`,
      ],
    };
  }

  return null;
}

function replicateManagedQuote(
  route: Route,
  input: GenerateInput,
  options?: ManagedQuoteOptions,
): BoundedTokenEstimate | null {
  if (route.adapter !== 'replicate') return null;
  const args = input.input;
  const count = args.count ?? 1;
  if (!Number.isInteger(count) || count < 1) return null;

  if (route.modelId === 'google/nano-banana-3') {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const tier = (args.resolution ?? '1K').toUpperCase();
    const prices: Record<string, number> = {
      '1K': 33_600,
      '2K': 50_400,
      '4K': 113_400,
      '8K': 340_200,
    };
    const perImage = prices[tier];
    if (!perImage) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(perImage * count),
      `Published Replicate Nano Banana 3 ${tier} tariff (${count} output image${count === 1 ? '' : 's'}).`,
    );
  }

  if (route.modelId === 'bytedance/seedream-5.0-pro') {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const tier = sizeToPixelTier(
      args,
      [
        ['1K', 1_100_000],
        ['2K', 4_500_000],
      ],
      '1K',
    );
    if (!tier) return null;
    const perImage =
      tier.toUpperCase() === '2K' ? 90_000 : tier.toUpperCase() === '1K' ? 45_000 : null;
    if (!perImage) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(perImage * count),
      `Published Replicate Seedream 5.0 Pro ${tier} tariff (${count} output image${count === 1 ? '' : 's'}).`,
    );
  }

  if (route.modelId === 'bytedance/seedance-2.5') {
    if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(input.operation))
      return null;
    const res = (args.resolution ?? '').toLowerCase();
    const dur = resolveOutputDuration(input, options?.inputMedia, 4, 30, true);
    if (!dur) return null;
    const hasVideoInput = Boolean(
      args.sourceVideo || (args.references ?? []).some((r) => r.type === 'video'),
    );
    const perSecond = hasVideoInput
      ? ({ '480p': 430_400, '720p': 967_600 }[res] ?? null)
      : ({ '480p': 102_800, '720p': 231_200 }[res] ?? null);
    if (!perSecond) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(perSecond * dur.seconds * count),
      `Published Replicate Seedance 2.5 ${hasVideoInput ? 'video-input' : 'standard'} tariff (${dur.seconds}s at ${args.resolution}).`,
    );
  }

  // Seedance 2.0 / 2.0 Fast / 2.0 Mini
  if (
    route.modelId === 'bytedance/seedance-2.0' ||
    route.modelId === 'bytedance/seedance-2.0-fast' ||
    route.modelId === 'bytedance/seedance-2.0-mini'
  ) {
    if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(input.operation))
      return null;
    const res = (args.resolution ?? '720p').toLowerCase();
    const dur = resolveOutputDuration(input, options?.inputMedia, 4, 15, true);
    if (!dur) return null;
    const hasVideoInput = Boolean(
      args.sourceVideo || (args.references ?? []).some((r) => r.type === 'video'),
    );
    const perSecond =
      route.modelId === 'bytedance/seedance-2.0'
        ? hasVideoInput
          ? ({ '480p': 100_000, '720p': 220_000, '1080p': 550_000, '4k': 1_250_000 }[res] ?? null)
          : ({ '480p': 80_000, '720p': 180_000, '1080p': 450_000, '4k': 1_000_000 }[res] ?? null)
        : route.modelId === 'bytedance/seedance-2.0-fast'
          ? hasVideoInput
            ? ({ '480p': 80_000, '720p': 170_000 }[res] ?? null)
            : ({ '480p': 70_000, '720p': 150_000 }[res] ?? null)
          : hasVideoInput
            ? ({ '480p': 50_000, '720p': 110_000 }[res] ?? null)
            : ({ '480p': 40_000, '720p': 90_000 }[res] ?? null);
    if (!perSecond) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(perSecond * dur.seconds * count),
      `Published Replicate ${route.modelId} ${hasVideoInput ? 'video-input' : 'standard'} tariff (${dur.seconds}s at ${res}).`,
    );
  }

  // Alibaba Wan 3.0 & Wan 3.0 Prime
  if (route.modelId === 'alibaba/wan-3.0' || route.modelId === 'alibaba/wan-3.0-prime') {
    if (input.operation !== 'text-to-video' && input.operation !== 'image-to-video') return null;
    const isPrime = route.modelId === 'alibaba/wan-3.0-prime';
    const res = (args.resolution ?? '1080p').toLowerCase();
    const perSecond = isPrime
      ? ({ '480p': 68_000, '720p': 140_000, '1080p': 280_000 }[res] ?? null)
      : ({ '480p': 50_000, '720p': 100_000, '1080p': 200_000 }[res] ?? null);
    const dur = resolveOutputDuration(input, options?.inputMedia, 2, 30, false);
    if (!perSecond || !dur) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(perSecond * dur.seconds * count),
      `Published Replicate ${route.modelId} tariff (${dur.seconds}s at ${res}).`,
    );
  }

  // MiniMax H3 / H3 Highspeed / H3 Lite
  if (
    route.modelId === 'minimax/h3' ||
    route.modelId === 'minimax/h3-highspeed' ||
    route.modelId === 'minimax/h3-lite'
  ) {
    if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(input.operation))
      return null;
    const res = (args.resolution ?? '768p').toLowerCase();
    // Read from the route, so a job that is settled later keeps the price it was submitted at.
    const perSecond = route.publishedPricing?.outputRates?.find(
      (rate) => rate.unit === 'output-second' && rate.resolution?.toLowerCase() === res,
    )?.usdMicros;
    const dur = resolveOutputDuration(input, options?.inputMedia, 4, 15, false);
    if (!perSecond || !dur) return null;
    const videoIn = computeInputVideoSeconds(input, options?.inputMedia, 15);
    return makeEstimate(
      route,
      input,
      safeIntegerMicros((dur.seconds + videoIn.totalSeconds) * perSecond * count),
      `Published Replicate ${route.modelId} tariff (${dur.seconds}s output${videoIn.hasVideoInput ? ` + ${videoIn.totalSeconds}s input video` : ''} at ${res}).`,
    );
  }

  // Google Gemini Omni 1.1 Flash
  if (route.modelId === 'google/gemini-omni-1.1-flash') {
    if (
      !['text-to-video', 'image-to-video', 'reference-to-video', 'video-edit'].includes(
        input.operation,
      )
    )
      return null;
    const res = (args.resolution ?? '720p').toLowerCase();
    const perSecond = { '360p': 50_000, '720p': 150_000, '1080p': 230_000, '4k': 450_000 }[res];
    // Replicate google/gemini-omni-1.1 never sends duration upstream; output length is always
    // model-determined up to 10s. Always reserve the full 10s ceiling regardless of any accepted
    // 5s default placeholder so neither reservations nor fallback settlements understate usage.
    if (
      input.operation !== 'video-edit' &&
      args.duration !== undefined &&
      args.duration !== 'auto' &&
      args.duration !== 5
    ) {
      return null;
    }
    const seconds =
      input.operation === 'video-edit'
        ? (resolveOutputDuration(
            { ...input, input: { ...args, duration: undefined } },
            options?.inputMedia,
            3,
            10,
            true,
          )?.seconds ?? 10)
        : 10;
    if (!perSecond) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(perSecond * seconds * count),
      `Published Replicate Gemini Omni 1.1 Flash tariff (${seconds}s ${input.operation === 'video-edit' ? 'edit' : 'dynamic-duration ceiling'} at ${res}).`,
    );
  }

  // xAI Grok Imagine Video 1.5 (i2v) & Grok Imagine Video (edit / extend)
  if (route.modelId === 'xai/grok-imagine-video-1.5') {
    if (input.operation !== 'image-to-video') return null;
    const res = (args.resolution ?? '720p').toLowerCase();
    if (res !== '480p' && res !== '720p') return null;
    const dur = resolveOutputDuration(input, options?.inputMedia, 1, 15, false);
    if (!dur) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(80_000 * dur.seconds * count),
      `Published Replicate Grok Imagine Video 1.5 tariff ($0.08/s × ${dur.seconds}s at ${res}).`,
    );
  }
  if (route.modelId === 'xai/grok-imagine-video') {
    if (input.operation === 'video-edit') {
      const dur = resolveOutputDuration(input, options?.inputMedia, 1, 15, true);
      if (!dur) return null;
      return makeEstimate(
        route,
        input,
        safeIntegerMicros(50_000 * dur.seconds * count),
        `Published Replicate Grok Imagine Video edit tariff ($0.05/s × ${dur.seconds}s).`,
      );
    }
    if (input.operation === 'video-extend') {
      const extSec = args.duration === undefined ? 6 : args.duration;
      if (typeof extSec !== 'number' || !Number.isInteger(extSec) || extSec < 2 || extSec > 10) {
        return null;
      }
      // Replicate xai/grok-imagine-video-extension bills $0.05/s across the complete stitched
      // output (source clip + extension). Use measured source duration when available (with +1s
      // conservative hold headroom), or the provider's 15s maximum source clip bound when unmeasured.
      const rawSource = options?.inputMedia?.sourceVideoDurationSeconds;
      const hasMeasuredSource =
        typeof rawSource === 'number' && Number.isFinite(rawSource) && rawSource > 0;
      const exactSourceSec = hasMeasuredSource ? Math.ceil(rawSource) : 15;
      const reserveSourceSec = hasMeasuredSource
        ? boundedVideoInputSeconds(rawSource, 15).seconds
        : 15;
      const estimatedMicros = safeIntegerMicros(50_000 * (exactSourceSec + extSec) * count);
      const reservationMicros = safeIntegerMicros(50_000 * (reserveSourceSec + extSec) * count);
      if (estimatedMicros === null || reservationMicros === null) return null;
      return {
        estimatedCostMicros: estimatedMicros,
        ...(reservationMicros > estimatedMicros ? { reservationMicros } : {}),
        source: routePricingSourceForOperation(route, input.operation),
        notices: [
          `Published Replicate Grok Imagine Video extension tariff ($0.05/s × ${exactSourceSec + extSec}s complete stitched output: ${exactSourceSec}s ${hasMeasuredSource ? 'measured source' : 'max source ceiling'} + ${extSec}s extension).`,
        ],
      };
    }
    return null;
  }

  // OpenAI GPT Image 2 / 2.5 Flare / 2.5 Sunburst
  if (
    route.modelId === 'openai/gpt-image-2.5-sunburst' ||
    route.modelId === 'openai/gpt-image-2.5-flare' ||
    route.modelId === 'openai/gpt-image-2'
  ) {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    if (
      args.resolution?.toUpperCase() === '4K' &&
      args.aspectRatio !== '16:9' &&
      args.aspectRatio !== '9:16'
    ) {
      return null;
    }
    const is2 = route.modelId === 'openai/gpt-image-2';
    const quality = args.quality ?? 'auto';
    const perImage = is2
      ? ({ low: 12_000, medium: 47_000, high: 128_000, auto: 128_000 }[quality] ?? null)
      : ({
          low: 12_000,
          medium: 47_000,
          high: 128_000,
          xhigh: 250_000,
          auto: 250_000,
          max: 500_000,
        }[quality] ?? null);
    if (!perImage) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(perImage * count),
      `Published Replicate ${route.modelId} ${quality} tariff (${count} output image${count === 1 ? '' : 's'}).`,
    );
  }

  // Google Nano Banana 2.1
  if (route.modelId === 'google/nano-banana-2.1') {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const tier = (args.resolution ?? '1K').toUpperCase();
    const perImage = { '1K': 33_600, '2K': 50_400, '4K': 113_400 }[tier];
    if (!perImage) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(perImage * count),
      `Published Replicate Nano Banana 2.1 ${tier} tariff (${count} output image${count === 1 ? '' : 's'}).`,
    );
  }

  // xAI Grok Imagine Image 2.0
  if (route.modelId === 'xai/grok-imagine-image-2.0') {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const tier = (args.resolution ?? '1K').toUpperCase();
    const isLow = args.quality === 'low';
    const perImage = isLow
      ? { '1K': 40_000, '2K': 60_000 }[tier]
      : { '1K': 60_000, '2K': 80_000 }[tier];
    if (!perImage) return null;
    // Replicate adds $0.01 per input MP on image-edit. Use container-probed input image dimensions
    // when available; otherwise reserve the 40 MP maximum input ceiling enforced at admission.
    let inputMp = 0;
    if (input.operation === 'image-edit') {
      const dims = options?.inputMedia?.referenceImageDimensions?.[0];
      if (
        dims &&
        Number.isFinite(dims.width) &&
        dims.width > 0 &&
        Number.isFinite(dims.height) &&
        dims.height > 0
      ) {
        inputMp = Math.max(1, Math.ceil((dims.width * dims.height) / 1_000_000));
      } else {
        inputMp = 40;
      }
    }
    const inputMpMicros = inputMp * 10_000;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros((perImage + inputMpMicros) * count),
      `Published Replicate Grok Imagine Image 2.0 ${isLow ? 'low' : 'medium'} ${tier} tariff (${count} output${inputMp ? ` + ${inputMp} MP input` : ''}).`,
    );
  }

  // Alibaba Qwen Image 3.0 Pro (Replicate exposes native 1K only; route via Alibaba Model Studio for 2K)
  if (route.modelId === 'alibaba/qwen-image-3.0-pro') {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    if ((args.resolution ?? '1K').toUpperCase() !== '1K') return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(40_000 * count),
      `Published Replicate Qwen Image 3.0 Pro flat 1K tariff ($0.04 × ${count} output).`,
    );
  }

  return null;
}

function xaiManagedQuote(
  route: Route,
  input: GenerateInput,
  options?: ManagedQuoteOptions,
): BoundedTokenEstimate | null {
  const isDirect = route.adapter === 'xai';
  const isFal = route.adapter === 'fal' && route.modelId.startsWith('xai/grok-imagine-');
  if (!isDirect && !isFal) return null;

  const args = input.input;
  const count = args.count ?? 1;
  if (!Number.isInteger(count) || count < 1) return null;

  // 1. Grok Imagine Image 2.0
  if (route.modelId === 'xai/grok-imagine-image-2.0') {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const tier = (args.resolution ?? '1K').toUpperCase();
    const defaultQuality = input.operation === 'image-edit' ? 'medium' : 'low';
    const effectiveQuality =
      args.quality === undefined
        ? defaultQuality
        : args.quality === 'auto'
          ? 'medium'
          : args.quality;
    const table: Record<string, Record<string, number>> = isFal
      ? {
          // fal publishes 1K ($0.04/$0.06) and 2K ($0.06/$0.08) without a separate 1.5K line;
          // reserve the conservative 2K ceiling for fal 1.5K and settle against authoritative fal billing.
          low: { '1K': 40_000, '1.5K': 60_000, '2K': 60_000 },
          medium: { '1K': 60_000, '1.5K': 80_000, '2K': 80_000 },
        }
      : {
          low: { '1K': 40_000, '1.5K': 50_000, '2K': 60_000 },
          medium: { '1K': 60_000, '1.5K': 70_000, '2K': 80_000 },
        };
    const perImage = table[effectiveQuality]?.[tier];
    if (!perImage) return null;
    if (isDirect && tier === '1.5K') return null;
    const refImages = (args.references ?? []).filter((r) => r.type === 'image').length;
    const total = perImage * count + refImages * 10_000 * count;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(total),
      `Published ${isFal ? 'fal ' : ''}xAI Grok Imagine Image 2.0 ${effectiveQuality} ${tier} tariff (${count} output${refImages > 0 ? ` + ${refImages} input image surcharge` : ''}); settled against authoritative provider usage.`,
    );
  }

  // 2. Grok Imagine Video 1.5 & 1.5 Lite
  if (
    route.modelId === 'xai/grok-imagine-video-1.5' ||
    route.modelId === 'xai/grok-imagine-video-1.5-lite'
  ) {
    if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(input.operation))
      return null;
    const rate = findRate(route, args.resolution, 'output-second');
    const dur = resolveOutputDuration(input, options?.inputMedia, 1, 15, false);
    if (!rate || !dur) return null;
    const images = countImageReferences(input);
    const total = (dur.seconds * rate.usdMicros + images * 10_000) * count;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(total),
      `Published ${isFal ? 'fal ' : ''}xAI Grok Imagine Video tariff (${dur.seconds}s at ${args.resolution}${images > 0 ? ` + ${images} input image(s) × $0.01` : ''}); settled against authoritative provider usage.`,
    );
  }

  // 3. Grok Imagine Video (video-edit, video-extend)
  if (route.modelId === 'xai/grok-imagine-video') {
    if (input.operation !== 'video-edit' && input.operation !== 'video-extend') return null;
    const maxOut = input.operation === 'video-extend' ? 10 : 15;
    const minOut = input.operation === 'video-extend' ? 2 : 1;
    const dur = resolveOutputDuration(input, options?.inputMedia, minOut, maxOut, true);
    if (!dur) return null;
    const videoIn = computeInputVideoSeconds(input, options?.inputMedia, 15);
    const res = (args.resolution ?? '720p').toLowerCase();
    const outRate = res === '480p' ? 50_000 : 70_000;
    // Both xAI direct and fal publish +$0.01/s input video; xai.ts settles exact cost_in_usd_ticks.
    const inRate = 10_000;
    const total = (dur.seconds * outRate + videoIn.totalSeconds * inRate) * count;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(total),
      `Bounded ${isFal ? 'fal ' : ''}xAI Grok Imagine Video ${input.operation} reservation (${dur.seconds}s output + ${videoIn.totalSeconds}s input video ceiling); settled against authoritative provider usage and unused credit is released.`,
    );
  }

  return null;
}

function falNonTokenManagedQuote(
  route: Route,
  input: GenerateInput,
  options?: ManagedQuoteOptions,
): BoundedTokenEstimate | null {
  if (route.adapter !== 'fal') return null;
  const args = input.input;
  const count = args.count ?? 1;
  if (!Number.isInteger(count) || count < 1) return null;

  // 1. fal Nano Banana Pro & Nano Banana 2 (flat per-image tiers + grounding/thinking surcharges)
  if (route.modelId === 'google/nano-banana-pro') {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const tier = (args.resolution ?? '1K').toUpperCase();
    const base = { '1K': 150_000, '2K': 150_000, '4K': 300_000 }[tier] ?? null;
    if (!base) return null;
    const grounding = args.grounding ? 15_000 : 0;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(base * count + grounding),
      `Published fal Nano Banana Pro ${tier} tariff (${count} output${grounding ? ' + web search grounding' : ''}).`,
    );
  }
  if (route.modelId === 'google/nano-banana-2') {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const tier = (args.resolution ?? '1K').toUpperCase();
    const base = { '0.5K': 60_000, '1K': 80_000, '2K': 120_000, '4K': 160_000 }[tier] ?? null;
    if (!base) return null;
    const grounding = args.grounding ? 15_000 : 0;
    const highThinking = args.thinkingLevel === 'high' ? 2_000 * count : 0;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(base * count + grounding + highThinking),
      `Published fal Nano Banana 2 ${tier} tariff (${count} output${grounding ? ' + web search grounding' : ''}${highThinking ? ' + high thinking' : ''}).`,
    );
  }

  // 2. fal BFL FLUX 3 Image ($0.041/$0.048/$0.07/$0.10/$0.607) & FLUX 3 Klein ($0.008/$0.009/$0.011/$0.014/$0.036)
  if (route.modelId === 'bfl/flux-3-image' || route.modelId === 'bfl/flux-3-klein') {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const isKlein = route.modelId === 'bfl/flux-3-klein';
    const tierRates: Record<string, number> = isKlein
      ? { '768SQ': 8_000, '1K': 9_000, '1.5K': 11_000, '2K': 14_000, '4K': 36_000 }
      : { '768SQ': 41_000, '1K': 48_000, '1.5K': 70_000, '2K': 100_000, '4K': 607_000 };
    const pixelBuckets: ReadonlyArray<readonly [string, number]> = [
      ['768SQ', 768 * 768],
      ['1K', 1024 * 1024],
      ['1.5K', 1536 * 1536],
      ['2K', 2048 * 2048],
      ['4K', 4096 * 4096],
    ];
    let tier: string | null;
    if (
      isKlein &&
      input.operation === 'image-edit' &&
      !args.size &&
      (args.aspectRatio === undefined ||
        args.aspectRatio === 'auto' ||
        args.aspectRatio === 'source') &&
      (args.resolution === undefined || args.resolution.toUpperCase() === '1K')
    ) {
      // Adapter omits image_size for this shape; fal derives output dimensions from the reference image up to 4K.
      tier = '4K';
    } else if (isKlein && !args.size) {
      // Mirror fal-images.ts fluxKleinImageSize() so resolution+aspectRatio and equivalent explicit size
      // always resolve to the exact same pixel bucket and tariff.
      const resKey = (args.resolution ?? '1K').toUpperCase();
      if (!['1K', '2K', '4K'].includes(resKey)) return null;
      const ratioStr =
        args.aspectRatio === undefined ||
        args.aspectRatio === 'auto' ||
        args.aspectRatio === 'source'
          ? '1:1'
          : args.aspectRatio;
      const ratioPairs: Record<string, readonly [number, number]> = {
        '21:9': [21, 9],
        '16:9': [16, 9],
        '4:3': [4, 3],
        '3:2': [3, 2],
        '1:1': [1, 1],
        '2:3': [2, 3],
        '3:4': [3, 4],
        '9:16': [9, 16],
      };
      const pair = ratioPairs[ratioStr];
      if (!pair) return null;
      const [rw, rh] = pair;
      const edge = resKey === '4K' ? 4096 : resKey === '2K' ? 2048 : 1024;
      const width =
        rw >= rh ? edge : Math.max(256, Math.min(4096, Math.round((edge * rw) / rh / 16) * 16));
      const height =
        rh >= rw ? edge : Math.max(256, Math.min(4096, Math.round((edge * rh) / rw / 16) * 16));
      tier = sizeToPixelTier({ ...args, size: { width, height } }, pixelBuckets, '1K');
    } else {
      tier = sizeToPixelTier(args, pixelBuckets, '1K');
    }
    const perImage = tier ? (tierRates[tier.toUpperCase()] ?? null) : null;
    if (!perImage) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(perImage * count),
      `Published fal ${route.modelId} ${tier} tier tariff (${count} output image${count === 1 ? '' : 's'}; reference images add no extra fee).`,
    );
  }

  // 3. fal Seedream family (5.5, 5.0 Pro, 5.0 Flash, 5.0 Lite, 4.5, 4.0)
  if (route.modelId.startsWith('bytedance/seedream-')) {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const refImages = (args.references ?? []).filter((r) => r.type === 'image').length;
    if (route.modelId === 'bytedance/seedream-5.5') {
      const tier = sizeToPixelTier(
        args,
        [
          ['1K', 1_100_000],
          ['1.5K', 2_601_123],
          ['2K', 4_624_220],
          ['4K', 8_294_400],
        ],
        '1K',
      );
      if (!tier) return null;
      const tierKey = tier.toUpperCase();
      const base = tierKey === '4K' ? 118_500 : tierKey === '2K' ? 52_500 : 30_000;
      return makeEstimate(
        route,
        input,
        safeIntegerMicros((base + refImages * 12_000) * count),
        `Published fal Seedream 5.5 ${tier} tariff (${count} output${refImages > 0 ? ` + ${refImages} input image surcharge per output` : ''}).`,
      );
    }
    if (route.modelId === 'bytedance/seedream-5.0-pro') {
      const tier = sizeToPixelTier(
        args,
        [
          ['1K', 1_100_000],
          ['1.5K', 2_359_296],
          ['2K', 4_194_304],
        ],
        '1K',
      );
      if (!tier) return null;
      const base = tier.toUpperCase() === '2K' ? 135_000 : 67_500;
      const extraRefs = Math.max(0, refImages - 1);
      return makeEstimate(
        route,
        input,
        safeIntegerMicros((base + extraRefs * 4_500) * count),
        `Bounded fal Seedream 5.0 Pro ${tier} reservation (${count} output${extraRefs > 0 ? ` + ${extraRefs} extra input image surcharge per output` : ''}).`,
      );
    }
    const flatRates: Record<string, number> = {
      'bytedance/seedream-5.0-flash': 27_000,
      'bytedance/seedream-5.0-lite': 35_000,
      'bytedance/seedream-4.5': 40_000,
      'bytedance/seedream-4.0': 30_000,
    };
    const flat = flatRates[route.modelId];
    if (flat) {
      return makeEstimate(
        route,
        input,
        safeIntegerMicros(flat * count),
        `Published fal ${route.modelId} flat per-image tariff (${count} output).`,
      );
    }
  }

  // 4. fal Qwen Image 3
  if (route.modelId === 'fal/qwen-image-3') {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const tier = sizeToPixelTier(
      args,
      [
        ['1K', 1024 * 1024],
        ['2K', 2048 * 2048],
      ],
      '1K',
    );
    if (!tier) return null;
    const base = tier.toUpperCase() === '2K' ? 75_000 : 40_000;
    const refImages = (args.references ?? []).filter((r) => r.type === 'image').length;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(base * count + refImages * 3_000),
      `Bounded fal Qwen Image 3 ${tier} reservation (${count} output${refImages > 0 ? ` + ${refImages} reference headroom` : ''}).`,
    );
  }

  // 5. fal Alibaba HappyHorse 1.1 / HappyWan / Wan 3.0 / Wan 3.0 Prime
  if (route.modelId === 'alibaba/happy-horse-1.1') {
    const dur = resolveOutputDuration(input, options?.inputMedia, 3, 15, false);
    if (!dur) return null;
    const res = (args.resolution ?? '720p').toLowerCase();
    const perSecond = { '720p': 140_000, '1080p': 180_000 }[res] ?? null;
    if (!perSecond) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(perSecond * dur.seconds * count),
      `Published fal HappyHorse 1.1 tariff ($${(perSecond / 1_000_000).toFixed(2)}/s at ${res} × ${dur.seconds}s).`,
    );
  }
  if (
    route.modelId === 'alibaba/happy-wan' ||
    route.modelId === 'alibaba/wan-3.0' ||
    route.modelId === 'alibaba/wan-3.0-prime'
  ) {
    const isHappyWan = route.modelId === 'alibaba/happy-wan';
    const isPrime = route.modelId === 'alibaba/wan-3.0-prime';
    const maxDur = isHappyWan ? 45 : 30;
    const dur = resolveOutputDuration(input, options?.inputMedia, 2, maxDur, true);
    if (!dur) return null;
    const res = (args.resolution ?? '').toLowerCase();
    const rate = isPrime
      ? ({ '480p': 68_000, '720p': 140_000, '1080p': 280_000 }[res] ?? null)
      : ({ '480p': 50_000, '720p': 100_000, '1080p': 200_000 }[res] ?? null);
    if (!rate) return null;
    const videoIn = computeInputVideoSeconds(input, options?.inputMedia, maxDur);
    return makeEstimate(
      route,
      input,
      safeIntegerMicros((dur.seconds + videoIn.totalSeconds) * rate * count),
      `Bounded fal ${route.modelId} reservation (${dur.seconds}s output${videoIn.hasVideoInput ? ` + ${videoIn.totalSeconds}s input video` : ''} at ${args.resolution}); settled against fal billing events when configured.`,
    );
  }

  // 5b. fal Meta Muse Video 2 (720p 4–30s: $0.08/s output + $0.08/s input video on edit/extend)
  if (route.modelId === 'meta/muse-video-2') {
    if (
      ![
        'text-to-video',
        'image-to-video',
        'reference-to-video',
        'video-edit',
        'video-extend',
      ].includes(input.operation)
    )
      return null;
    if ((args.resolution ?? '720p').toLowerCase() !== '720p') return null;
    const dur = resolveOutputDuration(input, options?.inputMedia, 4, 30, false);
    if (!dur) return null;
    const perSecond = 80_000;
    const hasVideoInputs =
      input.operation === 'video-edit' ||
      input.operation === 'video-extend' ||
      Boolean(args.sourceVideo) ||
      (args.references ?? []).some((ref) => ref.type === 'video');
    if (!hasVideoInputs) {
      return makeEstimate(
        route,
        input,
        safeIntegerMicros(perSecond * dur.seconds * count),
        `Published fal Muse Video 2 tariff ($0.08/s at 720p × ${dur.seconds}s; native audio, reference images, and reference audio unbilled).`,
      );
    }
    const reserveVideoIn = computeInputVideoSeconds(input, options?.inputMedia, 30, 30);
    const reserveInputSeconds = Math.min(30, reserveVideoIn.totalSeconds);
    const measuredVideoIn = computeExactMeasuredInputVideoSeconds(input, options?.inputMedia, 30);
    const exactInputSeconds = measuredVideoIn.allMeasured
      ? Math.min(30, measuredVideoIn.totalSeconds)
      : reserveInputSeconds;
    const estimatedMicros = safeIntegerMicros(
      (dur.seconds + exactInputSeconds) * perSecond * count,
    );
    const reservationMicros = safeIntegerMicros(
      (dur.seconds + reserveInputSeconds) * perSecond * count,
    );
    if (estimatedMicros === null || reservationMicros === null) return null;
    return {
      estimatedCostMicros: estimatedMicros,
      ...(reservationMicros > estimatedMicros ? { reservationMicros } : {}),
      source: routePricingSourceForOperation(route, input.operation),
      notices: [
        `Bounded fal Muse Video 2 reservation (${dur.seconds}s output + ${exactInputSeconds}s input video at $0.08/s, 720p${!measuredVideoIn.allMeasured ? '; bounded by 30s max input video until uploaded video is inspected' : ''}); settled against fal billing events when configured.`,
      ],
    };
  }

  // 6. fal Google Gemini Omni 1.1 Flash (r2v, video-edit)
  if (route.modelId === 'google/gemini-omni-1.1-flash') {
    if (input.operation === 'video-edit' && args.duration !== undefined) return null;
    const dur = resolveOutputDuration(
      input.operation === 'video-edit'
        ? { ...input, input: { ...args, duration: undefined } }
        : input,
      options?.inputMedia,
      3,
      10,
      true,
    );
    if (!dur) return null;
    const res = (args.resolution ?? '720p').toLowerCase();
    const rate = { '360p': 30_000, '720p': 100_000, '1080p': 150_000, '4k': 300_000 }[res] ?? null;
    if (!rate) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(rate * dur.seconds * count),
      `Bounded fal Gemini Omni 1.1 Flash reservation (${dur.seconds}s at ${args.resolution ?? '720p'}).`,
    );
  }

  // 7. fal BFL FLUX 3 Video & FLUX 3 Max Video
  if (route.modelId === 'bfl/flux-3-video') {
    if (input.operation === 'video-edit') {
      if (args.duration !== undefined) return null;
      const dur = resolveOutputDuration(
        { ...input, input: { ...args, duration: undefined } },
        options?.inputMedia,
        1,
        15,
        true,
      );
      if (!dur) return null;
      // Published fal FLUX 3 Video Edit list rate ($0.03/s at 720p); settled via fal billing events.
      return makeEstimate(
        route,
        input,
        safeIntegerMicros(30_000 * dur.seconds * count),
        `Bounded fal FLUX 3 Video Edit reservation ($0.03/s × ${dur.seconds}s); settled against fal billing events when configured.`,
      );
    }
    const dur = resolveOutputDuration(input, options?.inputMedia, 5, 20, true);
    if (!dur) return null;
    const res = (args.resolution ?? '720p').toLowerCase();
    const rate =
      input.operation === 'video-extend'
        ? ({
            '720p': 410_000,
            '1080p': 530_000,
            '1440p': 560_000,
            '2160p': 710_000,
          }[res] ?? null)
        : ({
            '720p': 170_000,
            '1080p': 290_000,
            '1440p': 320_000,
            '2160p': 470_000,
          }[res] ?? null);
    if (!rate) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(rate * dur.seconds * count),
      `Bounded fal FLUX 3 Video ${input.operation} reservation (${dur.seconds}s at ${res}).`,
    );
  }
  if (route.modelId === 'fal/flux-3-max-video') {
    const dur = resolveOutputDuration(input, options?.inputMedia, 5, 20, false);
    if (!dur) return null;
    const res = (args.resolution ?? '720p').toLowerCase();
    const rate = { '720p': 170_000, '1080p': 290_000, '2k': 400_000, '4k': 800_000 }[res] ?? null;
    if (!rate) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(rate * dur.seconds * count),
      `Published fal FLUX 3 Max Video tariff (${dur.seconds}s at ${args.resolution ?? '720p'}); settled against fal billing events when configured.`,
    );
  }

  // 8. fal Clarity Upscaler ($0.03 / output MP; measured input area × scale², or 40 MP admission ceiling)
  if (route.modelId === 'clarity/clarity-upscaler') {
    if (input.operation !== 'image-upscale') return null;
    const scale = args.scale ?? 2;
    if (!Number.isFinite(scale) || scale < 1 || scale > 4) return null;
    const dims = options?.inputMedia?.referenceImageDimensions?.[0];
    const inputMp =
      dims &&
      Number.isFinite(dims.width) &&
      dims.width > 0 &&
      Number.isFinite(dims.height) &&
      dims.height > 0
        ? (dims.width * dims.height) / 1_000_000
        : 40;
    const megapixels = Math.max(1, Math.ceil(inputMp * scale * scale));
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(megapixels * 30_000 * count),
      `Bounded fal Clarity Upscaler megapixel reservation (${megapixels} MP ${dims ? 'from measured input' : 'ceiling from 40 MP max input'} for ${scale}× upscale at $0.03/MP); settled against fal billing events when configured.`,
    );
  }

  return null;
}

function runwaySeedanceManagedQuote(
  route: Route,
  input: GenerateInput,
  options?: ManagedQuoteOptions,
): BoundedTokenEstimate | null {
  if (
    route.adapter !== 'runway' ||
    (route.upstreamModelId !== 'seedance2_6' &&
      route.upstreamModelId !== 'seedance2_5' &&
      route.upstreamModelId !== 'seedance2_5_flash')
  ) {
    return null;
  }
  if (
    ![
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
    ].includes(input.operation)
  ) {
    return null;
  }

  const args = input.input;
  const count = args.count ?? 1;
  if (!Number.isInteger(count) || count !== 1) return null;
  if (args.outputFormat && args.outputFormat !== 'mp4') return null;

  const is26 = route.upstreamModelId === 'seedance2_6';
  const isFlash = route.upstreamModelId === 'seedance2_5_flash';
  const supportsDraft = route.upstreamModelId === 'seedance2_5';
  const label = is26 ? 'Seedance 2.6' : isFlash ? 'Seedance 2.5 Flash' : 'Seedance 2.5';
  const minCredits = is26 ? 128 : isFlash ? 52 : 80;
  const outRates: Record<string, number> = is26
    ? { '720p': 32, '1080p': 72, '4k': 117 }
    : isFlash
      ? { '480p': 13, '720p': 20 }
      : { '480p': 20, '720p': 30, '1080p': 68 };
  const inRates: Record<string, number> = is26
    ? { '720p': 16, '1080p': 36, '4k': 61 }
    : isFlash
      ? { '480p': 7, '720p': 10 }
      : { '480p': 10, '720p': 15, '1080p': 34 };

  // Draft finalization enhances to 1080p and inherits the original draft's duration (up to 30s)
  // and combined input videos (up to 30s). When the owned draft's actual duration and unpadded
  // measured input-video quantities are supplied via `options.inputMedia`, quote the exact 1080p
  // tariff for `estimatedCostMicros` while retaining conservative padded headroom in `reservationMicros`.
  if (args.draftJobId) {
    if (!supportsDraft) return null;
    const rawDraftOut = options?.inputMedia?.draftOutputDurationSeconds;
    const rawDraftIn = options?.inputMedia?.draftInputVideoSeconds;
    const rawDraftInReserve = options?.inputMedia?.draftInputVideoReservationSeconds;
    const hasDraftOut =
      typeof rawDraftOut === 'number' && Number.isFinite(rawDraftOut) && rawDraftOut > 0;
    const hasDraftIn =
      typeof rawDraftIn === 'number' && Number.isFinite(rawDraftIn) && rawDraftIn >= 0;
    const hasDraftInReserve =
      typeof rawDraftInReserve === 'number' &&
      Number.isFinite(rawDraftInReserve) &&
      rawDraftInReserve >= 0;
    const outputSeconds = hasDraftOut ? Math.min(30, Math.max(4, Math.ceil(rawDraftOut))) : 30;
    const exactInputSeconds = hasDraftIn ? Math.min(30, Math.ceil(rawDraftIn)) : 30;
    const reserveInputSeconds = hasDraftInReserve
      ? Math.min(30, Math.ceil(rawDraftInReserve))
      : exactInputSeconds;
    const estimatedCredits = Math.max(80, 68 * outputSeconds + 34 * exactInputSeconds);
    const reservationCredits = Math.max(
      estimatedCredits,
      Math.max(80, 68 * outputSeconds + 34 * reserveInputSeconds),
    );
    const estimatedMicros = safeIntegerMicros(estimatedCredits * 10_000 * count);
    const reservationMicros = safeIntegerMicros(reservationCredits * 10_000 * count);
    if (estimatedMicros === null || reservationMicros === null) return null;
    const notice =
      hasDraftOut && hasDraftIn
        ? `Published Runway Seedance 2.5 draft-finalization tariff (${estimatedCredits} credits = $${(estimatedCredits / 100).toFixed(2)} for ${outputSeconds}s 1080p output${exactInputSeconds > 0 ? ` + ${exactInputSeconds}s inherited input video` : ''}, 80-credit minimum).`
        : `Bounded Runway Seedance 2.5 draft-finalization reservation (${reservationCredits} credits = $${(reservationCredits / 100).toFixed(2)} covering up to ${outputSeconds}s 1080p output + ${reserveInputSeconds}s inherited input video); settled at 1080p for the owned draft's actual duration and measured input video.`;
    return {
      estimatedCostMicros: estimatedMicros,
      ...(reservationMicros > estimatedMicros ? { reservationMicros } : {}),
      source: routePricingSourceForOperation(route, input.operation),
      notices: [notice],
    };
  }

  if (args.draft && !supportsDraft) return null;

  const isEditOrExtend = input.operation === 'video-edit' || input.operation === 'video-extend';
  if (isEditOrExtend && !args.draft && args.resolution !== undefined) return null;

  const deliveredDims = options?.inputMedia?.deliveredOutputVideoDimensions;
  const sourceDims = options?.inputMedia?.sourceVideoDimensions;
  const validDims = (
    dims: { width: number; height: number } | null | undefined,
  ): dims is { width: number; height: number } =>
    Boolean(
      dims &&
      Number.isFinite(dims.width) &&
      Number.isFinite(dims.height) &&
      dims.width > 0 &&
      dims.height > 0,
    );

  // Runway edit/extend omit ratio and derive output resolution from the source video:
  // inputs larger than 720p render at 1080p on Seedance 2.5, otherwise 720p (720p max on Flash);
  // draft previews always render at 480p.
  let effectiveRes: string;
  let editTierIsBounded = false;
  if (args.draft) {
    effectiveRes = '480p';
  } else if (isEditOrExtend) {
    if (isFlash) {
      effectiveRes = '720p';
    } else if (validDims(deliveredDims)) {
      const pixels = deliveredDims.width * deliveredDims.height;
      effectiveRes =
        pixels <= 1_050_000 && Math.max(deliveredDims.width, deliveredDims.height) <= 1_500
          ? '720p'
          : '1080p';
    } else if (validDims(sourceDims)) {
      const minSide = Math.min(sourceDims.width, sourceDims.height);
      const maxSide = Math.max(sourceDims.width, sourceDims.height);
      if (minSide <= 720 && maxSide <= 1_280) {
        effectiveRes = '720p';
      } else {
        effectiveRes = '1080p';
        editTierIsBounded = !(minSide > 720 && sourceDims.width * sourceDims.height > 1_050_000);
      }
    } else {
      effectiveRes = '1080p';
      editTierIsBounded = true;
    }
  } else {
    effectiveRes = (args.resolution ?? '720p').toLowerCase();
  }
  const outRate = outRates[effectiveRes];
  const inRate = inRates[effectiveRes];
  if (!outRate || !inRate) return null;

  const rawDeliveredDur = options?.inputMedia?.deliveredOutputDurationSeconds;
  const reserveDur = resolveOutputDuration(input, options?.inputMedia, 4, 30, true);
  if (!reserveDur) return null;
  const reserveOutputSeconds = Math.min(30, reserveDur.seconds);

  let exactOutputSeconds: number;
  if (typeof args.duration === 'number') {
    exactOutputSeconds = Math.min(30, args.duration);
  } else if (
    typeof rawDeliveredDur === 'number' &&
    Number.isFinite(rawDeliveredDur) &&
    rawDeliveredDur > 0
  ) {
    exactOutputSeconds = Math.min(30, Math.max(4, Math.ceil(rawDeliveredDur)));
  } else if (
    input.operation === 'video-edit' &&
    typeof options?.inputMedia?.sourceVideoDurationSeconds === 'number' &&
    Number.isFinite(options.inputMedia.sourceVideoDurationSeconds) &&
    options.inputMedia.sourceVideoDurationSeconds > 0
  ) {
    exactOutputSeconds = Math.min(
      30,
      Math.max(4, Math.ceil(options.inputMedia.sourceVideoDurationSeconds)),
    );
  } else {
    exactOutputSeconds = reserveOutputSeconds;
  }

  const reserveVideoIn = computeInputVideoSeconds(input, options?.inputMedia, 30, 30);
  const reserveInputSeconds = Math.min(30, reserveVideoIn.totalSeconds);
  const measuredVideoIn = computeExactMeasuredInputVideoSeconds(input, options?.inputMedia, 30);
  const exactInputSeconds = measuredVideoIn.allMeasured
    ? Math.min(30, measuredVideoIn.totalSeconds)
    : reserveInputSeconds;

  const estimatedCredits = Math.max(
    minCredits,
    outRate * exactOutputSeconds + inRate * exactInputSeconds,
  );
  const reservationCredits = Math.max(
    estimatedCredits,
    Math.max(minCredits, outRate * reserveOutputSeconds + inRate * reserveInputSeconds),
  );
  const estimatedMicros = safeIntegerMicros(estimatedCredits * 10_000 * count);
  const reservationMicros = safeIntegerMicros(reservationCredits * 10_000 * count);
  if (estimatedMicros === null || reservationMicros === null) return null;

  const notice = editTierIsBounded
    ? `Bounded Runway ${label} ${input.operation} quote (${estimatedCredits} credits = $${(estimatedCredits / 100).toFixed(2)} at the 1080p upper bound for ${exactOutputSeconds}s output${exactInputSeconds > 0 ? ` + ${exactInputSeconds}s input video` : ''}, ${minCredits}-credit minimum; inputs <= 720p render and settle at 720p when container dimensions are verified, while >720p inputs render at 1080p).`
    : `Published Runway ${label} tariff (${estimatedCredits} credits = $${(estimatedCredits / 100).toFixed(2)} for ${exactOutputSeconds}s output${exactInputSeconds > 0 ? ` + ${exactInputSeconds}s input video` : ''} at ${effectiveRes}, ${minCredits}-credit minimum; reference images and audio are free).`;

  return {
    estimatedCostMicros: estimatedMicros,
    ...(reservationMicros > estimatedMicros ? { reservationMicros } : {}),
    source: routePricingSourceForOperation(route, input.operation),
    notices: [notice],
  };
}

const RUNWAY_GPT_IMAGE_25_CREDITS: Record<
  '1K' | '2K' | '4K',
  Record<string, readonly [number, number, number, number, number, number]>
> = {
  // Columns: [1:1, 4:5|5:4, 3:4|4:3, 2:3|3:2, 9:16|16:9, 21:9]
  '1K': {
    low: [2, 1, 1, 1, 1, 1],
    medium: [3, 2, 2, 2, 2, 1],
    high: [11, 8, 7, 6, 5, 4],
    xhigh: [19, 13, 12, 10, 8, 6],
    max: [42, 29, 26, 22, 17, 12],
  },
  '2K': {
    low: [2, 2, 2, 1, 1, 1],
    medium: [4, 3, 3, 2, 2, 2],
    high: [16, 11, 10, 8, 6, 5],
    xhigh: [28, 19, 17, 14, 11, 8],
    max: [63, 43, 38, 31, 24, 18],
  },
  '4K': {
    low: [3, 2, 2, 2, 2, 1],
    medium: [5, 4, 4, 4, 3, 2],
    high: [19, 15, 14, 13, 11, 7],
    xhigh: [34, 27, 25, 23, 19, 12],
    max: [75, 60, 55, 50, 43, 26],
  },
};

/** The ratios that Runway lists for GPT Image, each with its column in the table above. */
const RUNWAY_GPT_IMAGE_RATIOS: Record<string, number> = {
  '1:1': 0,
  '4:5': 1,
  '5:4': 1,
  '3:4': 2,
  '4:3': 2,
  '2:3': 3,
  '3:2': 3,
  '9:16': 4,
  '16:9': 4,
  '21:9': 5,
};

/**
 * The ratio that Runway gets for a GPT Image request. GPT Image 2.5 is priced by it, so the request,
 * the hold and the charge all ask here. An edit that names no ratio follows its first picture. When
 * the picture is not measured it is 1:1, which costs the most.
 */
export function runwayGptImageRatio(
  { operation, input }: Pick<GenerateInput, 'operation' | 'input'>,
  firstPicture: { width?: number; height?: number } | null | undefined,
): string {
  const edit = operation === 'image-edit';
  if (edit && input.aspectRatio === 'source') return 'auto';
  if (input.aspectRatio) return input.aspectRatio;
  if (!edit || !firstPicture?.width || !firstPicture.height) return '1:1';
  const shape = firstPicture.width / firstPicture.height;
  const distance = (ratio: string) => {
    const [width, height] = ratio.split(':').map(Number);
    return Math.abs(Math.log(width! / height! / shape));
  };
  return Object.keys(RUNWAY_GPT_IMAGE_RATIOS).reduce((best, ratio) =>
    distance(ratio) < distance(best) ? ratio : best,
  );
}

function runwayExtendedManagedQuote(
  route: Route,
  input: GenerateInput,
  options?: ManagedQuoteOptions,
): BoundedTokenEstimate | null {
  if (route.adapter !== 'runway') return null;
  const model = route.upstreamModelId;
  const args = input.input;
  const count = args.count ?? 1;
  if (!Number.isInteger(count) || count < 1) return null;

  // 1. Seedance 2.0 / 2.0 Fast / 2.0 Mini
  if (model === 'seedance2' || model === 'seedance2_fast' || model === 'seedance2_mini') {
    if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(input.operation))
      return null;
    const res = (args.resolution ?? '720p').toLowerCase();
    const spec =
      model === 'seedance2'
        ? {
            minCredits: 56,
            out: { '480p': 14, '720p': 30, '1080p': 40, '4k': 150 } as Record<string, number>,
            in: { '480p': 9, '720p': 18, '1080p': 25, '4k': 90 } as Record<string, number>,
          }
        : model === 'seedance2_fast'
          ? {
              minCredits: 44,
              out: { '480p': 11, '720p': 24 } as Record<string, number>,
              in: { '480p': 7, '720p': 14 } as Record<string, number>,
            }
          : {
              minCredits: 28,
              out: { '480p': 7, '720p': 15 } as Record<string, number>,
              in: { '480p': 4, '720p': 9 } as Record<string, number>,
            };
    const outRate = spec.out[res];
    const inRate = spec.in[res];
    if (!outRate || !inRate) return null;
    const dur = resolveOutputDuration(input, options?.inputMedia, 4, 15, true);
    if (!dur) return null;
    const videoIn = computeInputVideoSeconds(input, options?.inputMedia, 15);
    const credits = Math.max(
      spec.minCredits,
      outRate * dur.seconds + inRate * videoIn.totalSeconds,
    );
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(credits * 10_000 * count),
      `Published Runway ${model} tariff (${credits} credits = $${(credits / 100).toFixed(2)} for ${dur.seconds}s output${videoIn.hasVideoInput ? ` + ${videoIn.totalSeconds}s input video` : ''} at ${res}, ${spec.minCredits}-credit minimum).`,
    );
  }

  // 2. Wan 3.0 & Wan 3.0 Prime
  if (model === 'wan3' || model === 'wan3_prime') {
    if (input.operation !== 'text-to-video' && input.operation !== 'image-to-video') return null;
    const res = (args.resolution ?? '720p').toLowerCase();
    const perSec =
      model === 'wan3_prime'
        ? ({ '480p': 68_000, '720p': 140_000, '1080p': 280_000 }[res] ?? null)
        : ({ '480p': 50_000, '720p': 100_000, '1080p': 200_000 }[res] ?? null);
    const dur = resolveOutputDuration(input, options?.inputMedia, 2, 30, false);
    if (!perSec || !dur) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(perSec * dur.seconds * count),
      `Published Runway ${model} tariff (${dur.seconds}s at ${res}).`,
    );
  }

  // 3. MiniMax H3 (hailuo3) & H3 Max (h3_max)
  if (model === 'hailuo3') {
    if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(input.operation))
      return null;
    const res = (args.resolution ?? '768p').toLowerCase();
    const outCredits = { '768p': 10, '2k': 15 }[res];
    const dur = resolveOutputDuration(input, options?.inputMedia, 5, 15, false);
    if (!outCredits || !dur) return null;
    const videoIn = computeInputVideoSeconds(input, options?.inputMedia, 15);
    const imgCount = countImageReferences(input);
    const credits = outCredits * (dur.seconds + videoIn.totalSeconds) + 2 * imgCount;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(credits * 10_000 * count),
      `Published Runway MiniMax H3 tariff (${credits} credits = $${(credits / 100).toFixed(2)} for ${dur.seconds}s at ${res}${imgCount > 0 ? ` + ${imgCount} image(s)` : ''}${videoIn.hasVideoInput ? ` + ${videoIn.totalSeconds}s input video` : ''}).`,
    );
  }
  if (model === 'h3_max') {
    if (input.operation !== 'text-to-video' && input.operation !== 'image-to-video') return null;
    const res = (args.resolution ?? '768p').toLowerCase();
    const outCredits = { '480p': 5, '768p': 8 }[res];
    const dur = resolveOutputDuration(input, options?.inputMedia, 5, 15, false);
    if (!outCredits || !dur) return null;
    const credits = outCredits * dur.seconds;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(credits * 10_000 * count),
      `Published Runway MiniMax H3 Max tariff (${credits} credits = $${(credits / 100).toFixed(2)} for ${dur.seconds}s at ${res}).`,
    );
  }

  // 4. Gemini Omni 1.2 Flash & 1.1 Flash
  if (model === 'gemini_omni_flash_1.2' || model === 'gemini_omni_flash_1.1') {
    const is12 = model === 'gemini_omni_flash_1.2';
    const maxDur = is12 ? 15 : 10;
    const isOmni11SourceFramedTransform =
      !is12 &&
      (input.operation === 'video-edit' || input.operation === 'video-extend') &&
      (!args.aspectRatio || args.aspectRatio === 'source' || args.aspectRatio === 'auto');
    if (isOmni11SourceFramedTransform && args.resolution !== undefined) return null;
    let res: string;
    if (isOmni11SourceFramedTransform) {
      const dims = options?.inputMedia?.sourceVideoDimensions;
      if (
        dims &&
        Number.isFinite(dims.width) &&
        dims.width > 0 &&
        Number.isFinite(dims.height) &&
        dims.height > 0
      ) {
        const minSide = Math.min(dims.width, dims.height);
        const maxSide = Math.max(dims.width, dims.height);
        res =
          minSide <= 360 && maxSide <= 640
            ? '360p'
            : minSide <= 720 && maxSide <= 1_280
              ? '720p'
              : minSide <= 1_080 && maxSide <= 1_920
                ? '1080p'
                : '4k';
      } else {
        // Source framing omits both resolution and ratio on Omni 1.1 video_to_video; reserve the
        // 4K upper bound conservatively whenever source dimensions are unavailable.
        res = '4k';
      }
    } else {
      res = (args.resolution ?? '720p').toLowerCase();
    }
    const perSecMicros = is12
      ? ({ '360p': 20_000, '720p': 70_000, '1080p': 100_000, '4k': 210_000 }[res] ?? null)
      : ({ '360p': 34_000, '720p': 100_000, '1080p': 150_000, '4k': 300_000 }[res] ?? null);
    // Runway video_to_video edit always submits duration: 'auto' (source-derived); reject
    // explicit durations and derive the output bound solely from the source clip.
    if (input.operation === 'video-edit' && args.duration !== undefined) return null;
    const dur = resolveOutputDuration(
      input.operation === 'video-edit'
        ? { ...input, input: { ...args, duration: undefined } }
        : input,
      options?.inputMedia,
      3,
      maxDur,
      true,
    );
    if (!perSecMicros || !dur) return null;
    const imgCount = countImageReferences(input);
    const videoIn = computeInputVideoSeconds(input, options?.inputMedia, maxDur);
    const rawMicros =
      perSecMicros * dur.seconds + imgCount * 10_000 + videoIn.totalSeconds * 10_000;
    const totalMicros = is12 ? Math.max(60_000, rawMicros) : rawMicros;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(totalMicros * count),
      `Published Runway ${model} tariff (${dur.seconds}s at ${res}${imgCount > 0 ? ` + ${imgCount} image(s)` : ''}${videoIn.hasVideoInput ? ` + ${videoIn.totalSeconds}s input video` : ''}${is12 ? ', 6-credit minimum' : ''}).`,
    );
  }

  // 5. Grok Imagine Video 1.5 & 1.5 Lite
  if (model === 'grok_imagine_1_5' || model === 'grok_imagine_1_5_lite') {
    const isLite = model === 'grok_imagine_1_5_lite';
    const res = (args.resolution ?? '720p').toLowerCase();
    const outCredits = isLite
      ? ({ '480p': 2, '720p': 3, '1080p': 14 }[res] ?? null)
      : ({ '480p': 10, '720p': 16, '1080p': 29 }[res] ?? null);
    const dur = resolveOutputDuration(input, options?.inputMedia, 1, 15, false);
    if (!outCredits || !dur) return null;
    const audioRefs = (args.references ?? []).filter((r) => r.type === 'audio').length;
    const mediaInputs = countImageReferences(input) + (isLite ? 0 : audioRefs);
    const credits = outCredits * dur.seconds + mediaInputs;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(credits * 10_000 * count),
      `Published Runway ${model} tariff (${credits} credits = $${(credits / 100).toFixed(2)} for ${dur.seconds}s at ${res}${mediaInputs > 0 ? ` + ${mediaInputs} media input(s)` : ''}).`,
    );
  }

  // 6. GPT Image 2.5 Sunburst / Flare
  if (model === 'gpt_image_2_5_sunburst' || model === 'gpt_image_2_5_flare') {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const tier = (args.resolution ?? '1K').toUpperCase() as '1K' | '2K' | '4K';
    const quality = args.quality === undefined || args.quality === 'auto' ? 'high' : args.quality;
    const firstPicture = options?.inputMedia?.referenceImageDimensions?.[0];
    const ratio = runwayGptImageRatio(input, firstPicture);
    let perImageCredits: number;
    if (ratio === 'auto') {
      // Runway charges the 4K square price up front for ratio: "auto".
      const autoCredit = RUNWAY_GPT_IMAGE_25_CREDITS['4K'][quality]?.[0];
      if (!autoCredit) return null;
      perImageCredits = autoCredit;
    } else {
      const col = RUNWAY_GPT_IMAGE_RATIOS[ratio];
      const row = RUNWAY_GPT_IMAGE_25_CREDITS[tier]?.[quality];
      if (col === undefined || !row) return null;
      perImageCredits = row[col]!;
    }
    const refImages = (args.references ?? []).filter((r) => r.type === 'image').length;
    const credits = (perImageCredits + refImages) * count;
    const unmeasured = input.operation === 'image-edit' && !args.aspectRatio && !firstPicture;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(credits * 10_000),
      `Published Runway ${model} tariff (${credits} credits = $${(credits / 100).toFixed(2)} for ${count} ${tier} ${quality} output${refImages > 0 ? ` + ${refImages} ref image(s) per output` : ''}).${unmeasured ? ' This is the price of a square, the most expensive shape. The output follows the shape of the first picture, and another shape can cost less.' : ''}`,
    );
  }

  // 7. GPT Image 2
  if (model === 'gpt_image_2') {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const isAutoRatio = args.aspectRatio === 'auto' || args.aspectRatio === 'source';
    const tier = isAutoRatio ? '4K' : (args.resolution ?? '1K').toUpperCase();
    if (!['1K', '2K', '4K'].includes(tier)) return null;
    const quality = args.quality ?? 'high';
    const perImageCredits =
      quality === 'low'
        ? tier === '4K'
          ? 2
          : 1
        : quality === 'medium'
          ? tier === '4K'
            ? 11
            : 5
          : quality === 'high' || quality === 'auto'
            ? tier === '4K'
              ? 41
              : 20
            : null;
    if (!perImageCredits) return null;
    const credits = perImageCredits * count;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(credits * 10_000),
      `Published Runway gpt_image_2 tariff (${credits} credits = $${(credits / 100).toFixed(2)} for ${count} ${tier} ${quality} output).`,
    );
  }

  // 8. Nano Banana 2.1
  if (model === 'nano_banana_2.1') {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const tier = (args.resolution ?? '1K').toUpperCase();
    const perImageCredits = { '1K': 4, '2K': 6, '4K': 12 }[tier];
    if (!perImageCredits) return null;
    const credits = perImageCredits * count;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(credits * 10_000),
      `Published Runway nano_banana_2.1 tariff (${credits} credits = $${(credits / 100).toFixed(2)} for ${count} ${tier} output).`,
    );
  }

  // 9. Grok Imagine Image 2.0
  if (model === 'grok_imagine_image_2') {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const tier = (args.resolution ?? '1K').toUpperCase();
    const isLow = args.quality === 'low';
    const perImageCredits = isLow ? { '1K': 4, '2K': 6 }[tier] : { '1K': 6, '2K': 8 }[tier];
    if (!perImageCredits) return null;
    const refImages = (args.references ?? []).filter((r) => r.type === 'image').length;
    // Reference images cost 1 credit each once per request (not per output image).
    const credits = perImageCredits * count + refImages;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(credits * 10_000),
      `Published Runway grok_imagine_image_2 tariff (${credits} credits = $${(credits / 100).toFixed(2)} for ${count} ${tier} ${isLow ? 'low' : 'medium'} output${refImages > 0 ? ` + ${refImages} ref image(s)` : ''}).`,
    );
  }

  // 10. Seedream 5.0 Pro
  if (model === 'seedream5_pro') {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const tier = (args.resolution ?? '1K').toUpperCase();
    const perImageCredits = { '1K': 5, '2K': 9 }[tier];
    if (!perImageCredits) return null;
    const credits = perImageCredits * count;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(credits * 10_000),
      `Published Runway seedream5_pro tariff (${credits} credits = $${(credits / 100).toFixed(2)} for ${count} ${tier} output).`,
    );
  }

  return null;
}

export function resolveAtlasCloudSeedreamTier(
  modelId: string,
  args: GenerateInput['input'],
): string | null {
  if (modelId === 'bytedance/seedream-5.0-lite') {
    return sizeToPixelTier(
      args,
      [
        ['2K', 4_500_000],
        ['3K', 10_000_000],
      ],
      '2K',
    );
  }
  if (modelId === 'bytedance/seedream-4.5') {
    return sizeToPixelTier(
      args,
      [
        ['2K', 4_500_000],
        ['4K', 20_000_000],
      ],
      '2K',
    );
  }
  if (modelId === 'bytedance/seedream-4.0') {
    return sizeToPixelTier(
      args,
      [
        ['1K', 1_100_000],
        ['2K', 4_500_000],
        ['4K', 20_000_000],
      ],
      '2K',
    );
  }
  return sizeToPixelTier(
    args,
    [
      ['1K', 1_100_000],
      ['1.5K', 2_610_000],
      ['2K', 4_500_000],
    ],
    '2K',
  );
}

/** $1.125 per 1M tokens. */
const NANO_BANANA_3_ATLAS_PROMPT_MICROS_PER_1K_TOKENS = 1_125;

/** What Atlas Cloud charges for each input image, on top of the price per second. */
function atlasCloudVideoImageMicros(route: Route, operation: GenerateInput['operation']): number {
  const isDev = route.deploymentId === 'atlascloud-developer-undisclosed';
  switch (route.modelId) {
    case 'xai/grok-imagine-video-1.5':
    case 'xai/grok-imagine-video-1.5-lite':
      return isDev ? 3_500 : 11_000;
    case 'google/gemini-omni-1.2-flash':
      return 1_344;
    case 'google/gemini-omni-1.1-flash':
      return operation === 'image-to-video' ? 0 : 1_512;
    default:
      return 0;
  }
}

/** True when the first or last frame costs extra, so the price per second is not the whole price. */
export function atlasCloudFramesCostExtra(
  route: Route,
  operation: GenerateInput['operation'],
): boolean {
  return (
    route.adapter === 'atlascloud' &&
    operation === 'image-to-video' &&
    atlasCloudVideoImageMicros(route, operation) > 0
  );
}

function atlasCloudManagedQuote(
  route: Route,
  input: GenerateInput,
  options?: ManagedQuoteOptions,
): BoundedTokenEstimate | null {
  if (route.adapter !== 'atlascloud') return null;
  const args = input.input;
  const count = args.count ?? 1;
  if (!Number.isInteger(count) || count < 1) return null;

  const isDev = route.deploymentId === 'atlascloud-developer-undisclosed';
  const isUltra = route.deploymentId === 'atlascloud-ultra-undisclosed';
  const isSettlement = options?.settlementMode === 'settlement';
  const refImages = (args.references ?? []).filter((r) => r.type === 'image').length;

  // Reservation mode uses padded/ceiling bounds (`+1s` headroom, max duration when unmeasured);
  // settlement mode uses unpadded tariff-rounded measured seconds and fails closed (`null`) if
  // required measurements are missing so fallback settlement never charges hold headroom.
  const resolveAtlasOutputDuration = (
    targetInput: GenerateInput,
    minSeconds: number,
    maxSeconds: number,
    allowAutoOrOmitted: boolean,
  ): { seconds: number; bounded: boolean } | null => {
    if (!isSettlement) {
      return resolveOutputDuration(
        targetInput,
        options?.inputMedia,
        minSeconds,
        maxSeconds,
        allowAutoOrOmitted,
      );
    }
    const raw = targetInput.input.duration;
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw) || raw < minSeconds || raw > maxSeconds) return null;
      return { seconds: raw, bounded: false };
    }
    const delivered = options?.inputMedia?.deliveredOutputDurationSeconds;
    if (typeof delivered === 'number' && Number.isFinite(delivered) && delivered > 0) {
      return {
        seconds: Math.min(maxSeconds, Math.max(minSeconds, Math.ceil(delivered))),
        bounded: false,
      };
    }
    if (targetInput.operation === 'video-edit' && raw === undefined) {
      const source = options?.inputMedia?.sourceVideoDurationSeconds;
      if (typeof source === 'number' && Number.isFinite(source) && source > 0) {
        return {
          seconds: Math.min(maxSeconds, Math.max(minSeconds, Math.ceil(source))),
          bounded: false,
        };
      }
    }
    return null;
  };

  const resolveAtlasInputVideoSeconds = (
    maxPerClipSeconds: number,
  ): { totalSeconds: number; hasVideoInput: boolean } | null => {
    if (!isSettlement) {
      return computeInputVideoSeconds(input, options?.inputMedia, maxPerClipSeconds);
    }
    const exact = computeExactMeasuredInputVideoSeconds(input, options?.inputMedia);
    if (exact.hasVideoInput && !exact.allMeasured) return null;
    return { totalSeconds: exact.totalSeconds, hasVideoInput: exact.hasVideoInput };
  };

  // 1. Kling 4.0 & Kling 4.0 Flash (t2v, i2v, r2v, video-edit; reference images unbilled)
  if (route.modelId === 'kling/kling-4.0' || route.modelId === 'kling/kling-4.0-flash') {
    if (
      !['text-to-video', 'image-to-video', 'reference-to-video', 'video-edit'].includes(
        input.operation,
      )
    )
      return null;
    const isFlash = route.modelId === 'kling/kling-4.0-flash';
    const maxDur = isFlash ? 20 : 30;
    const dur = resolveAtlasOutputDuration(input, 3, maxDur, input.operation === 'video-edit');
    const videoIn = resolveAtlasInputVideoSeconds(maxDur);
    if (!dur || !videoIn) return null;
    // Any video input has the rate of an edit. It covers one second of input and one of output, so
    // half of it is due for each second, and at least the whole rate for the output.
    const rate = findRate(
      route,
      args.resolution,
      'output-second',
      videoIn.hasVideoInput ? 'video-edit' : input.operation,
    );
    if (!rate) return null;
    const billedSeconds = Math.max(dur.seconds, (dur.seconds + videoIn.totalSeconds) / 2);
    const total = safeIntegerMicros(billedSeconds * rate.usdMicros * count);
    return makeEstimate(
      route,
      input,
      total,
      `Published Atlas Cloud ${isFlash ? 'Kling 4.0 Flash' : 'Kling 4.0'} tariff (${dur.seconds}s output${videoIn.hasVideoInput ? ` + ${videoIn.totalSeconds}s input video` : ''} at ${args.resolution}).`,
    );
  }

  // 2. Alibaba HappyHorse 1.1 (t2v, i2v, r2v — ref images unbilled)
  if (route.modelId === 'alibaba/happy-horse-1.1') {
    if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(input.operation))
      return null;
    const rate = findRate(route, args.resolution, 'output-second');
    const dur = resolveAtlasOutputDuration(input, 3, 15, false);
    if (!rate || !dur) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(rate.usdMicros * dur.seconds * count),
      `Published Atlas Cloud HappyHorse 1.1 tariff (${dur.seconds}s at ${args.resolution}; reference images unbilled).`,
    );
  }

  // 3. Alibaba HappyWan & HappyWan Prime (t2v, i2v, r2v, video-edit, video-extend)
  if (route.modelId === 'alibaba/happy-wan' || route.modelId === 'alibaba/happy-wan-prime') {
    if (
      ![
        'text-to-video',
        'image-to-video',
        'reference-to-video',
        'video-edit',
        'video-extend',
      ].includes(input.operation)
    )
      return null;
    if (input.operation === 'video-edit' && args.duration !== undefined) return null;
    const rate = findRate(route, args.resolution, 'output-second');
    const dur = resolveAtlasOutputDuration(input, 2, 45, true);
    if (!rate || !dur) return null;
    const videoIn = resolveAtlasInputVideoSeconds(45);
    if (!videoIn) return null;
    const isPrime = route.modelId === 'alibaba/happy-wan-prime';
    const total = safeIntegerMicros(
      (dur.seconds + videoIn.totalSeconds * (isPrime ? 0.6 : 1)) * rate.usdMicros * count,
    );
    return makeEstimate(
      route,
      input,
      total,
      `Bounded Atlas Cloud ${isPrime ? 'HappyWan Prime' : 'HappyWan'} reservation (${dur.seconds}s output${videoIn.hasVideoInput ? ` + ${videoIn.totalSeconds}s input video` : ''} at ${args.resolution}).`,
    );
  }

  // 4. Alibaba Wan 3.0 & Wan 3.0 Prime (t2v, i2v, r2v)
  if (route.modelId === 'alibaba/wan-3.0' || route.modelId === 'alibaba/wan-3.0-prime') {
    if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(input.operation))
      return null;
    const rate = findRate(route, args.resolution, 'output-second');
    const dur = resolveAtlasOutputDuration(input, 2, 30, true);
    if (!rate || !dur) return null;
    const videoIn = resolveAtlasInputVideoSeconds(30);
    if (!videoIn) return null;
    const total = safeIntegerMicros((dur.seconds + videoIn.totalSeconds) * rate.usdMicros * count);
    return makeEstimate(
      route,
      input,
      total,
      `Bounded Atlas Cloud ${route.modelId === 'alibaba/wan-3.0-prime' ? 'Wan 3.0 Prime' : 'Wan 3.0'} reservation (${dur.seconds}s output${videoIn.hasVideoInput ? ` + ${videoIn.totalSeconds}s reference video` : ''} at ${args.resolution}).`,
    );
  }

  // 5. MiniMax H3 (standard & developer) & MiniMax H3 Max
  if (route.modelId === 'minimax/h3' || route.modelId === 'minimax/h3-max') {
    if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(input.operation))
      return null;
    const isMax = route.modelId === 'minimax/h3-max';
    const rate = findRate(route, args.resolution, 'output-second');
    const dur = resolveAtlasOutputDuration(input, isMax ? 5 : 4, 15, false);
    if (!rate || !dur) return null;
    const videoIn = resolveAtlasInputVideoSeconds(15);
    if (!videoIn) return null;
    const extraImages = Math.max(0, refImages - (isMax ? 2 : 5));
    const extraImageMicros = isDev ? 12_000 : isMax ? 70_300 : 40_000;
    const videoInRate = !isMax
      ? rate.usdMicros
      : args.resolution?.toLowerCase() === '480p'
        ? 52_535
        : 135_850;
    const promptExpEnabled = ![undefined, false, 'none', 'disabled'].includes(args.promptExpansion);
    const promptExpMicros = promptExpEnabled ? (isDev ? 35_100 : isMax ? 111_150 : 117_000) : 0;
    const total = safeIntegerMicros(
      (dur.seconds * rate.usdMicros +
        videoIn.totalSeconds * videoInRate +
        extraImages * extraImageMicros +
        promptExpMicros) *
        count,
    );
    return makeEstimate(
      route,
      input,
      total,
      `Published Atlas Cloud ${isMax ? 'MiniMax H3 Max' : isDev ? 'MiniMax H3 (Developer)' : 'MiniMax H3'} tariff (${dur.seconds}s output${videoIn.hasVideoInput ? ` + ${videoIn.totalSeconds}s ref video` : ''} at ${args.resolution}${extraImages > 0 ? ` + ${extraImages} extra ref image(s)` : ''}${promptExpEnabled ? ' + prompt expansion' : ''}).`,
    );
  }

  // 6. Google Gemini Omni 1.1 Flash & 1.2 Flash
  if (
    route.modelId === 'google/gemini-omni-1.1-flash' ||
    route.modelId === 'google/gemini-omni-1.2-flash'
  ) {
    if (
      ![
        'text-to-video',
        'image-to-video',
        'reference-to-video',
        'video-edit',
        'video-extend',
      ].includes(input.operation)
    )
      return null;
    const is12 = route.modelId === 'google/gemini-omni-1.2-flash';
    const maxDur = input.operation === 'video-extend' ? 10 : is12 ? 15 : 10;
    if (input.operation === 'video-edit' && args.duration !== undefined) return null;
    let res: string | undefined = args.resolution;
    if (input.operation === 'video-edit') {
      // Atlas Cloud Gemini Omni video-edit endpoints do not accept a resolution override; always
      // derive the edit tier from measured video dimensions (never from a supplied/default arg).
      if (args.resolution !== undefined) return null;
      const dims = isSettlement
        ? (options?.inputMedia?.deliveredOutputVideoDimensions ??
          options?.inputMedia?.sourceVideoDimensions)
        : options?.inputMedia?.sourceVideoDimensions;
      if (
        dims &&
        Number.isFinite(dims.width) &&
        dims.width > 0 &&
        Number.isFinite(dims.height) &&
        dims.height > 0
      ) {
        const minSide = Math.min(dims.width, dims.height);
        const maxSide = Math.max(dims.width, dims.height);
        res =
          minSide <= 720 && maxSide <= 1_280
            ? '720p'
            : minSide <= 1_080 && maxSide <= 1_920
              ? '1080p'
              : '4K';
      } else {
        if (isSettlement) return null;
        res = '4K';
      }
    }
    const rate = findRate(route, res ?? '720p', 'output-second');
    const dur = resolveAtlasOutputDuration(
      input.operation === 'video-edit'
        ? { ...input, input: { ...args, duration: undefined } }
        : input,
      3,
      maxDur,
      input.operation === 'video-edit',
    );
    if (!rate || !dur) return null;
    const inputImages = countImageReferences(input);
    const refVideos = (args.references ?? []).filter((r) => r.type === 'video').length;
    // A reference video costs the same as three seconds of source video, however long it is.
    const videoInRate = is12 ? 6_960 : 7_830;
    let sourceSeconds = 0;
    if (input.operation === 'video-edit') {
      sourceSeconds = dur.seconds;
    } else if (input.operation === 'video-extend') {
      // Atlas Cloud bills the whole source video. We hold 30 seconds when its length is unknown.
      const videoIn = resolveAtlasInputVideoSeconds(30);
      if (!videoIn) return null;
      sourceSeconds = videoIn.totalSeconds;
    }
    const total = safeIntegerMicros(
      (dur.seconds * rate.usdMicros +
        inputImages * atlasCloudVideoImageMicros(route, input.operation) +
        (sourceSeconds + refVideos * 3) * videoInRate) *
        count,
    );
    return makeEstimate(
      route,
      input,
      total,
      `Published Atlas Cloud Gemini Omni ${is12 ? '1.2' : '1.1'} Flash tariff (${dur.seconds}s at ${res ?? '720p'}${inputImages > 0 ? ` + ${inputImages} input image(s)` : ''}${refVideos > 0 ? ` + ${refVideos} ref video(s)` : ''}${sourceSeconds > 0 ? ` + ${sourceSeconds}s source video` : ''}).`,
    );
  }

  // 7. BFL FLUX 3 Video
  if (route.modelId === 'bfl/flux-3-video') {
    if (input.operation === 'video-edit') {
      if (args.duration !== undefined) return null;
      const dur = resolveAtlasOutputDuration(
        { ...input, input: { ...args, duration: undefined } },
        1,
        15,
        true,
      );
      if (!dur) return null;
      return makeEstimate(
        route,
        input,
        safeIntegerMicros(33_000 * dur.seconds * count),
        `Bounded Atlas Cloud FLUX 3 Video Edit reservation ($0.033/s × ${dur.seconds}s).`,
      );
    }
    if (!['text-to-video', 'image-to-video', 'video-extend'].includes(input.operation)) return null;
    const rate = findRate(route, args.resolution, 'output-second', input.operation);
    const dur = resolveAtlasOutputDuration(input, 5, 20, false);
    if (!rate || !dur) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(rate.usdMicros * dur.seconds * count),
      `Published Atlas Cloud FLUX 3 Video ${input.operation} tariff (${dur.seconds}s at ${args.resolution}).`,
    );
  }

  // 8. xAI Grok Imagine Video 1.5, 1.5 Lite & Grok Imagine Video (Edit / Extend)
  if (
    route.modelId === 'xai/grok-imagine-video-1.5' ||
    route.modelId === 'xai/grok-imagine-video-1.5-lite'
  ) {
    if (!route.operations.includes(input.operation)) return null;
    const rate = findRate(route, args.resolution, 'output-second', input.operation);
    const dur = resolveAtlasOutputDuration(input, 1, 15, false);
    if (!rate || !dur) return null;
    const inputImages = countImageReferences(input);
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(
        (rate.usdMicros * dur.seconds +
          inputImages * atlasCloudVideoImageMicros(route, input.operation)) *
          count,
      ),
      `Published Atlas Cloud ${route.providerModelName ?? route.modelId} tariff (${dur.seconds}s at ${args.resolution}${inputImages > 0 ? ` + ${inputImages} input image(s)` : ''}).`,
    );
  }
  if (route.modelId === 'xai/grok-imagine-video') {
    if (input.operation === 'video-edit') {
      if (args.duration !== undefined) return null;
      const dur = resolveAtlasOutputDuration(
        { ...input, input: { ...args, duration: undefined } },
        1,
        15,
        true,
      );
      if (!dur) return null;
      return makeEstimate(
        route,
        input,
        safeIntegerMicros(88_000 * dur.seconds * count),
        `Bounded Atlas Cloud Grok Imagine Video Edit reservation ($0.088/s × ${dur.seconds}s).`,
      );
    }
    if (input.operation === 'video-extend') {
      const dur = resolveAtlasOutputDuration(input, 2, 10, false);
      if (!dur) return null;
      const videoIn = resolveAtlasInputVideoSeconds(15);
      if (!videoIn) return null;
      const total = safeIntegerMicros(
        (77_000 * dur.seconds + 11_000 * videoIn.totalSeconds) * count,
      );
      return makeEstimate(
        route,
        input,
        total,
        `Bounded Atlas Cloud Grok Imagine Video Extend reservation ($0.077/s × ${dur.seconds}s + $0.011/s × ${videoIn.totalSeconds}s input).`,
      );
    }
    if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(input.operation))
      return null;
    const maxDur = input.operation === 'reference-to-video' ? 10 : 15;
    const rate = findRate(route, args.resolution, 'output-second', input.operation);
    const dur = resolveAtlasOutputDuration(input, 1, maxDur, false);
    if (!rate || !dur) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(rate.usdMicros * dur.seconds * count),
      `Published Atlas Cloud Grok Imagine Video tariff (${dur.seconds}s at ${args.resolution}).`,
    );
  }

  // 9. GPT Image 2.5 Sunburst / Flare Developer (pixel-tier fixed per-image)
  if (
    isDev &&
    (route.modelId === 'openai/gpt-image-2.5-sunburst' ||
      route.modelId === 'openai/gpt-image-2.5-flare')
  ) {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    if (args.quality !== undefined && args.quality !== 'auto' && args.quality !== 'medium')
      return null;
    const resolved = resolveAtlasCloudGptImage25DeveloperTier(args);
    if (!resolved) return null;
    if (isSettlement && resolved.dynamic) return null;
    const rate = findRate(route, resolved.tier, 'image');
    if (!rate) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(rate.usdMicros * count),
      `Published Atlas Cloud GPT Image 2.5 Developer ${resolved.tier}${resolved.dynamic ? ' ceiling (size: auto)' : ''} tariff (${count} output image${count === 1 ? '' : 's'}).`,
    );
  }

  // 10. MiniMax H3 Image Developer (per image up to 4.25 MP or above, plus $0.003 per extra reference)
  if (isDev && route.modelId === 'minimax/h3-image') {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const outputFormat = args.outputFormat ?? 'jpeg';
    if (!['png', 'jpeg', 'webp'].includes(outputFormat)) return null;
    if (args.outputCompression !== undefined && outputFormat === 'png') return null;
    const resolvedSize = resolveAtlasCloudMiniMaxImageSize(args, input.operation, true);
    if (!resolvedSize.ok) return null;
    const rate = findRate(
      route,
      resolvedSize.pixels <= 4_250_000 ? '2K' : '4K',
      'image',
      input.operation,
    );
    if (!rate) return null;
    const extraRefs =
      input.operation === 'image-edit' ? Math.max(0, (args.references?.length ?? 0) - 1) : 0;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros((rate.usdMicros + extraRefs * 3_000) * count),
      `Published Atlas Cloud MiniMax H3 Image Developer ${input.operation} tariff (${count} ${resolvedSize.tierLabel} output image${count === 1 ? '' : 's'}${extraRefs > 0 ? ` + ${extraRefs} extra ref image(s)` : ''}).`,
    );
  }

  // 11. Kling Image 4.0 (base output tier + $0.0027 per reference image, once per request)
  if (route.modelId === 'kling/kling-image-4.0') {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const rate = findRate(route, args.resolution ?? '2K', 'image', 'text-to-image');
    if (!rate) return null;
    const total = safeIntegerMicros(rate.usdMicros * count + refImages * 2_700);
    return makeEstimate(
      route,
      input,
      total,
      `Published Atlas Cloud Kling Image 4.0 tariff (${count} output image${count === 1 ? '' : 's'} at ${args.resolution ?? '2K'}${refImages > 0 ? ` + ${refImages} ref image surcharge` : ''}).`,
    );
  }

  // 12. Google Nano Banana family (3, 2.1, Pro, 2, 2 Lite — standard, developer, ultra)
  if (route.modelId.startsWith('google/nano-banana-')) {
    if (route.modelId === 'google/nano-banana-3' && input.operation === 'image-upscale') {
      const rate = findRate(route, args.resolution ?? '2K', 'image', 'image-upscale');
      if (!rate) return null;
      return makeEstimate(
        route,
        input,
        safeIntegerMicros(rate.usdMicros * count),
        `Published Atlas Cloud Nano Banana 3 upscale tariff (${args.resolution ?? '2K'}).`,
      );
    }
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    if ((args.references ?? []).some((r) => r.type === 'video' || r.type === 'audio')) return null;
    const refDocs = (args.references ?? []).filter((r) => r.type === 'document').length;
    if (refDocs > 0 && route.modelId !== 'google/nano-banana-3') return null;
    const tier = args.resolution ?? (isUltra ? '4K' : '1K');
    const rate = findRate(route, tier, 'image', 'text-to-image') ?? findRate(route, tier, 'image');
    if (!rate) return null;
    const supportsGrounding = route.modelId !== 'google/nano-banana-2-lite' && !isUltra;
    if (args.grounding && !supportsGrounding) return null;
    const groundingMicros = !args.grounding
      ? 0
      : route.modelId === 'google/nano-banana-3'
        ? 10_500
        : route.modelId === 'google/nano-banana-2.1'
          ? isDev
            ? 4_900
            : 11_200
          : isDev
            ? 4_900
            : 14_000;
    const refImages = (args.references ?? []).filter((r) => r.type === 'image').length;
    const refImgRate =
      route.modelId === 'google/nano-banana-3'
        ? 1_260
        : route.modelId === 'google/nano-banana-2.1'
          ? isDev
            ? 588
            : 1_344
          : 0;
    const refDocRate = route.modelId === 'google/nano-banana-3' ? 12_600 : 0;
    const isNb3 = route.modelId === 'google/nano-banana-3';
    const maskMicros = isNb3 && args.mask ? refImgRate : 0;
    const thinkingMicros = !isNb3
      ? 0
      : args.thinkingLevel === 'minimal'
        ? -5_625
        : args.thinkingLevel === 'high'
          ? 5_625
          : 0;
    const withPrompt = (tokens: number) =>
      safeIntegerMicros(
        (rate.usdMicros +
          thinkingMicros +
          groundingMicros +
          refImages * refImgRate +
          maskMicros +
          refDocs * refDocRate +
          (isNb3
            ? Math.ceil((tokens * NANO_BANANA_3_ATLAS_PROMPT_MICROS_PER_1K_TOKENS) / 1_000)
            : 0)) *
          count,
      );
    const total = withPrompt(typicalTextTokens(args.prompt));
    const reservationMicros = withPrompt(maxTextTokens(args.prompt));
    if (reservationMicros === null) return null;
    const estimate = makeEstimate(
      route,
      input,
      total,
      `Published Atlas Cloud ${route.providerModelName ?? route.modelId} ${tier} tariff (${count} output image${count === 1 ? '' : 's'}${args.grounding ? ' + web search' : ''}${refImages > 0 && refImgRate > 0 ? ` + ${refImages} ref image(s)` : ''}${refDocs > 0 ? ` + ${refDocs} ref doc(s)` : ''}).`,
    );
    return estimate && isNb3 ? { ...estimate, reservationMicros } : estimate;
  }

  // 13. BFL FLUX 3 Image
  if (route.modelId === 'bfl/flux-3-image') {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const rate = findRate(route, args.resolution ?? '1K', 'image');
    if (!rate) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(rate.usdMicros * count),
      `Published Atlas Cloud FLUX 3 Image ${args.resolution ?? '1K'} tariff (${count} output image${count === 1 ? '' : 's'}).`,
    );
  }

  // 14. xAI Grok Imagine Image 2.0 (standard & developer)
  if (route.modelId === 'xai/grok-imagine-image-2.0') {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const tier = (args.resolution ?? '1K').toUpperCase();
    if (tier !== '1K' && tier !== '2K') return null;
    const quality = args.quality === 'auto' ? 'medium' : (args.quality ?? 'low');
    if (quality !== 'low' && quality !== 'medium') return null;
    const base = isDev
      ? quality === 'medium'
        ? tier === '2K'
          ? 28_000
          : 21_000
        : tier === '2K'
          ? 21_000
          : 14_000
      : quality === 'medium'
        ? tier === '2K'
          ? 88_000
          : 66_000
        : tier === '2K'
          ? 66_000
          : 44_000;
    const refSurcharge = refImages * (isDev ? 3_500 : 11_000);
    const total = safeIntegerMicros(base * count + refSurcharge);
    return makeEstimate(
      route,
      input,
      total,
      `Published Atlas Cloud Grok Imagine Image 2.0${isDev ? ' Developer' : ''} tariff (${count} ${tier} ${quality} output${refImages > 0 ? ` + ${refImages} ref image(s)` : ''}).`,
    );
  }

  // 15. ByteDance Seedream family (5.5, 5.0 Pro, 5.0 Flash, 5.0 Lite, 4.5, 4.0)
  if (route.modelId.startsWith('bytedance/seedream-')) {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const tier = resolveAtlasCloudSeedreamTier(route.modelId, args);
    if (!tier) return null;
    const rate = findRate(route, tier, 'image', input.operation);
    if (!rate) return null;
    const isSequentialMaxImages =
      count > 1 &&
      (route.modelId === 'bytedance/seedream-5.0-lite' ||
        route.modelId === 'bytedance/seedream-4.5' ||
        route.modelId === 'bytedance/seedream-4.0');
    let billableCount = count;
    if (isSettlement && isSequentialMaxImages) {
      const delivered = options?.inputMedia?.deliveredOutputCount;
      if (
        typeof delivered !== 'number' ||
        !Number.isInteger(delivered) ||
        delivered < 1 ||
        delivered > count
      ) {
        return null;
      }
      billableCount = delivered;
    }
    // The rate for an edit includes one reference image.
    const extraRefMicros =
      route.modelId === 'bytedance/seedream-5.5'
        ? 5_600
        : route.modelId === 'bytedance/seedream-5.0-pro'
          ? 2_400
          : 0;
    const extraRefs =
      extraRefMicros > 0 && input.operation === 'image-edit' ? Math.max(0, refImages - 1) : 0;
    const total = safeIntegerMicros(rate.usdMicros * billableCount + extraRefs * extraRefMicros);
    return makeEstimate(
      route,
      input,
      total,
      `Published Atlas Cloud ${route.providerModelName ?? route.modelId} ${tier} tariff (${billableCount} output image${billableCount === 1 ? '' : 's'}${extraRefs > 0 ? ` + ${extraRefs} extra ref image(s)` : ''}).`,
    );
  }

  // 16. Alibaba Qwen Image 3.0 Pro
  if (route.modelId === 'alibaba/qwen-image-3.0-pro') {
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const maxEdge = input.operation === 'image-edit' ? 1440 : 2048;
    if (args.size) {
      if (
        args.size.width < 512 ||
        args.size.height < 512 ||
        args.size.width > maxEdge ||
        args.size.height > maxEdge
      ) {
        return null;
      }
    } else if (
      args.aspectRatio &&
      !['1:1', '4:3', '3:4', '16:9', '9:16'].includes(args.aspectRatio)
    ) {
      return null;
    }
    const tier = sizeToPixelTier(
      args,
      [
        ['1K', 2048 * 1024],
        ['2K', 2048 * 2048],
      ],
      '1K',
    );
    if (!tier) return null;
    const rate = findRate(route, tier, 'image', input.operation);
    if (!rate) return null;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(rate.usdMicros * count + refImages * 3_000),
      `Published Atlas Cloud Qwen Image 3.0 Pro ${tier} tariff (${count} output image${count === 1 ? '' : 's'}${refImages > 0 ? ` + ${refImages} ref image(s)` : ''}).`,
    );
  }

  return null;
}

function metaManagedQuote(
  route: Route,
  input: GenerateInput,
  options?: ManagedQuoteOptions,
): BoundedTokenEstimate | null {
  if (route.adapter !== 'meta' || route.modelId !== 'meta/muse-video-2') return null;
  if (
    ![
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
    ].includes(input.operation)
  )
    return null;
  const args = input.input;
  const count = args.count ?? 1;
  if (!Number.isInteger(count) || count < 1) return null;
  if ((args.resolution ?? '720p').toLowerCase() !== '720p') return null;
  const dur = resolveOutputDuration(input, options?.inputMedia, 4, 30, false);
  if (!dur) return null;
  const perSecond = 80_000;
  const reserveVideoIn = computeInputVideoSeconds(input, options?.inputMedia, 30, 30);
  if (!reserveVideoIn.hasVideoInput) {
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(perSecond * dur.seconds * count),
      `Published Meta Model API Muse Video 2 tariff ($0.08/s at 720p × ${dur.seconds}s; native audio, reference images, and reference audio included).`,
    );
  }
  const reserveInputSeconds = Math.min(30, reserveVideoIn.totalSeconds);
  const measuredVideoIn = computeExactMeasuredInputVideoSeconds(input, options?.inputMedia, 30);
  const exactInputSeconds = measuredVideoIn.allMeasured
    ? Math.min(30, measuredVideoIn.totalSeconds)
    : reserveInputSeconds;
  const estimatedMicros = safeIntegerMicros((dur.seconds + exactInputSeconds) * perSecond * count);
  const reservationMicros = safeIntegerMicros(
    (dur.seconds + reserveInputSeconds) * perSecond * count,
  );
  if (estimatedMicros === null || reservationMicros === null) return null;
  return {
    estimatedCostMicros: estimatedMicros,
    ...(reservationMicros > estimatedMicros ? { reservationMicros } : {}),
    source: routePricingSourceForOperation(route, input.operation),
    notices: [
      `Bounded Meta Model API Muse Video 2 reservation (${dur.seconds}s output + ${exactInputSeconds}s input video at $0.08/s, 720p${!measuredVideoIn.allMeasured ? '; bounded by 30s max input video until uploaded video is inspected' : ''}); settled against published output and verified input durations on delivery.`,
    ],
  };
}

function seedAudioManagedQuote(
  route: Route,
  input: GenerateInput,
  options?: ManagedQuoteOptions,
): BoundedTokenEstimate | null {
  if (
    route.modelId === 'bytedance/seed-audio-1.5' &&
    route.adapter === 'fal' &&
    isFalAudioTask(input.operation)
  ) {
    const op = input.operation,
      media = options?.inputMedia;
    const duration =
      op === 'audio-separation'
        ? media?.sourceAudioDurationSeconds
        : media?.sourceVideoDurationSeconds;
    if (options?.settlementMode === 'settlement') {
      if (
        !duration ||
        (op === 'audio-separation' && !media?.deliveredOutputCount) ||
        (op === 'video-dubbing' && !media?.deliveredOutputDurationSeconds)
      )
        return null;
      return makeEstimate(
        route,
        input,
        seedMediaCost(
          op,
          op === 'video-dubbing'
            ? Math.max(duration, media!.deliveredOutputDurationSeconds!)
            : duration,
          media?.deliveredOutputCount ?? undefined,
        ),
        'Measured Seed Audio usage.',
      );
    }
    const seconds =
      op === 'video-dubbing'
        ? seedMediaLimits.maxDubSeconds
        : (duration ?? seedMediaLimits.maxSeconds);
    return makeEstimate(
      route,
      input,
      seedMediaCost(op, seconds, maxStemOutputs),
      op === 'audio-separation'
        ? 'Maximum hold for up to 15 returned stems. Cost depends on duration and stem count.'
        : op === 'video-dubbing'
          ? 'Maximum hold for a six-minute source at half speed. Billed on the longer of source and output.'
          : 'Translation hold based on source length, up to six minutes.',
    );
  }
  if (
    route.modelId !== 'bytedance/seed-audio-1.5' ||
    !['text-to-speech', 'text-to-audio', 'voice-cloning', 'image-to-audio'].includes(
      input.operation,
    )
  ) {
    return null;
  }
  if (route.adapter !== 'byteplus' && route.adapter !== 'fal' && route.adapter !== 'atlascloud')
    return null;
  const rate = findRate(route, '', 'output-second', input.operation);
  if (!rate) return null;
  const maxOutputSeconds = 360;
  const hasAudioRefs = (input.input.references ?? []).some((ref) => ref.type === 'audio');
  const hasImageRef = (input.input.references ?? []).some((ref) => ref.type === 'image');
  const modeLabel = hasAudioRefs
    ? 'reference-audio'
    : hasImageRef
      ? 'reference-image'
      : 'text-to-audio';
  const providerLabel =
    route.adapter === 'byteplus'
      ? 'BytePlus ModelArk'
      : route.adapter === 'atlascloud'
        ? 'Atlas Cloud'
        : 'fal';
  const perMinuteUsd = ((rate.usdMicros * 60) / 1_000_000).toFixed(
    route.adapter === 'atlascloud' ? 3 : 2,
  );
  const ceilingUsd = ((rate.usdMicros * maxOutputSeconds) / 1_000_000).toFixed(
    route.adapter === 'atlascloud' ? 3 : 2,
  );
  return makeEstimate(
    route,
    input,
    safeIntegerMicros(rate.usdMicros * maxOutputSeconds),
    `Bounded ${providerLabel} Seed Audio 1.5 ${modeLabel} reservation ($${perMinuteUsd}/min × max 6 min = $${ceilingUsd} ceiling); settled against actual generated duration and unused credit is released.`,
  );
}

function model3dManagedQuote(route: Route, input: GenerateInput): BoundedTokenEstimate | null {
  if (
    input.operation !== 'text-to-3d' &&
    input.operation !== 'image-to-3d' &&
    input.operation !== '3d-retexture' &&
    input.operation !== '3d-rig'
  ) {
    return null;
  }
  const args = input.input;
  const count = args.count ?? 1;
  const imgRefs = (args.references ?? []).filter((r) => r.type === 'image').length;

  if (route.modelId === 'tripo/tripo-h3.5' && route.adapter === 'fal') {
    const untextured = args.texture === false && args.pbr !== true;
    const baseMicros = untextured
      ? 300_000
      : args.textureResolution === '8192'
        ? 600_000
        : args.textureResolution === '2048'
          ? 500_000
          : 400_000;
    const geoAdd = args.geometryQuality === 'high' ? 150_000 : 0;
    const total = safeIntegerMicros((baseMicros + geoAdd) * count);
    return makeEstimate(
      route,
      input,
      total,
      `Published fal Tripo H3.5 tariff ($${((baseMicros + geoAdd) / 1_000_000).toFixed(2)} / model for ${untextured ? 'untextured' : `${args.textureResolution ?? '1024'} texture`}${geoAdd ? ' + detailed geometry' : ''}).`,
    );
  }

  if (
    route.modelId === 'tripo/tripo-h3.1' &&
    (route.adapter === 'fal' || route.adapter === 'runway')
  ) {
    const isText = input.operation === 'text-to-3d';
    const untextured = args.texture === false && args.pbr !== true;
    const baseMicros = isText
      ? untextured
        ? 100_000
        : args.textureResolution === '2048'
          ? 300_000
          : 200_000
      : untextured
        ? 200_000
        : args.textureResolution === '2048'
          ? 400_000
          : 300_000;
    const geoAdd = args.geometryQuality === 'high' ? 200_000 : 0;
    const total = safeIntegerMicros((baseMicros + geoAdd) * count);
    return makeEstimate(
      route,
      input,
      total,
      `Published ${route.adapter === 'runway' ? 'Runway' : 'fal'} Tripo H3.1 ${input.operation} tariff ($${((baseMicros + geoAdd) / 1_000_000).toFixed(2)} / model).`,
    );
  }

  if (route.modelId === 'meshy/meshy-7.5' && route.adapter === 'fal') {
    const untextured = args.texture === false;
    const baseMicros = untextured
      ? 800_000
      : args.textureResolution === '8192'
        ? 1_400_000
        : 1_200_000;
    const geoAdd = args.geometryQuality === 'high' ? 200_000 : 0;
    const total = safeIntegerMicros((baseMicros + geoAdd) * count);
    return makeEstimate(
      route,
      input,
      total,
      `Published fal Meshy 7.5 tariff ($${((baseMicros + geoAdd) / 1_000_000).toFixed(2)} / model; PBR included on textured modes).`,
    );
  }

  if (route.modelId === 'meshy/meshy-7-retexture' && route.adapter === 'fal') {
    const unitMicros = args.textureResolution === '8192' ? 450_000 : 300_000;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(unitMicros * count),
      `Published fal Meshy 7 Retexture tariff ($${(unitMicros / 1_000_000).toFixed(2)} / model at ${args.textureResolution === '8192' ? '8K' : '2K/4K'}).`,
    );
  }

  if (route.modelId === 'tencent/hunyuan-3d-3.6' && route.adapter === 'fal') {
    const isGeometry = args.texture === false;
    const isText = input.operation === 'text-to-3d';
    const isMultiView = !isText && imgRefs > 1;
    const texturedMicros = isText ? 1_400_000 : isMultiView ? 1_700_000 : 1_300_000;
    const unitMicros = isGeometry
      ? isText
        ? 600_000
        : 500_000
      : texturedMicros + (args.textureResolution === '8192' ? 100_000 : 0);
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(unitMicros * count),
      `Published fal Hunyuan 3D 3.6 tariff ($${(unitMicros / 1_000_000).toFixed(2)} / model for ${isGeometry ? 'Geometry' : 'Normal'}${isMultiView ? ' multi-view' : ''}).`,
    );
  }

  if (route.modelId === 'tencent/hunyuan-3d-3.6' && route.adapter === 'replicate') {
    const isGeometry = args.texture === false;
    const baseMicros = isGeometry ? 300_000 : 500_000;
    const pbrAdd = !isGeometry && args.pbr === true ? 200_000 : 0;
    const faceAdd = args.faceCount !== undefined && args.faceCount !== 500_000 ? 200_000 : 0;
    const unitMicros = baseMicros + pbrAdd + faceAdd;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(unitMicros * count),
      `Published official Replicate Hunyuan 3D 3.6 tariff ($${(unitMicros / 1_000_000).toFixed(2)} / model).`,
    );
  }

  if (route.modelId === 'tencent/hunyuan-3d-3.1-pro' && route.adapter === 'fal') {
    const extras =
      (args.pbr === true ? 200_000 : 0) +
      (imgRefs > 1 ? 200_000 : 0) +
      (args.faceCount !== undefined && args.faceCount !== 500_000 ? 200_000 : 0);
    const unitMicros = (args.texture === false ? 300_000 : 500_000) + extras;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(unitMicros * count),
      `Published fal Hunyuan 3D 3.1 Pro tariff ($${(unitMicros / 1_000_000).toFixed(2)} / model).`,
    );
  }

  if (route.modelId === 'tencent/hunyuan-3d-3.1-pro' && route.adapter === 'runway') {
    const credits = Math.ceil(
      37.5 +
        (args.pbr === true ? 15 : 0) +
        (imgRefs > 1 ? 15 : 0) +
        (args.faceCount !== undefined && args.faceCount !== 500_000 ? 15 : 0),
    );
    const unitMicros = credits * 10_000;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(unitMicros * count),
      `Published Runway Hunyuan 3D 3.1 Pro tariff (${credits} credits = $${(credits / 100).toFixed(2)} / model).`,
    );
  }

  if (route.modelId === 'tencent/hunyuan-3d-3.1-rapid' && route.adapter === 'fal') {
    const unitMicros = 300_000;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(unitMicros * count),
      `Published fal Hunyuan 3D 3.1 Rapid geometry-only GLB tariff ($${(unitMicros / 1_000_000).toFixed(2)} / model).`,
    );
  }

  if (
    (route.modelId === 'hyper3d/rodin-2.5' || route.modelId === 'hyper3d/rodin-2') &&
    route.adapter === 'fal'
  ) {
    const unitMicros = args.geometryQuality === 'ultra' ? 1_200_000 : 400_000;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(unitMicros * count),
      `Published fal ${route.modelId === 'hyper3d/rodin-2.5' ? 'Rodin V2.5' : 'Rodin Gen-2'} tariff ($${(unitMicros / 1_000_000).toFixed(2)} / model${args.geometryQuality === 'ultra' ? ' with HighPack' : ''}).`,
    );
  }

  if (route.modelId === 'hyper3d/rodin-2' && route.adapter === 'byteplus') {
    const unitMicros = args.geometryQuality === 'ultra' ? 1_197_000 : 399_000;
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(unitMicros * count),
      `Published BytePlus ModelArk Rodin Gen-2 token tariff ($${(unitMicros / 1_000_000).toFixed(3)} / model; 30K tokens at $0.0133/1K${args.geometryQuality === 'ultra' ? ', 3x HighPack hold' : ''}).`,
    );
  }

  if (route.modelId === 'speridlabs/idol-max' && route.adapter === 'fal') {
    const unitMicros = 200_000 + (args.pbr === true ? 100_000 : 0);
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(unitMicros * count),
      `Published fal Sperid Labs Idol Max tariff ($${(unitMicros / 1_000_000).toFixed(2)} / model${args.pbr === true ? ' with PBR' : ''}).`,
    );
  }

  // Generic fixed-rate 3D fallback (TRELLIS 2, Rodin 2.5 Fast, Replicate Rodin 2 / Hunyuan 3.1, Meshy/Hyper3D Rigging, Idol).
  const fixedRate = findRate(route, args.resolution ?? '', 'model', input.operation);
  if (fixedRate) {
    return makeEstimate(
      route,
      input,
      safeIntegerMicros(fixedRate.usdMicros * count),
      `Published ${route.adapter ?? 'provider'} 3D model tariff ($${(fixedRate.usdMicros / 1_000_000).toFixed(3)} / model).`,
    );
  }

  return null;
}

const WMA_HEARTBEAT_GRACE_SECONDS = 15;

function worldSessionManagedQuote(route: Route, input: GenerateInput): BoundedTokenEstimate | null {
  if (input.operation !== 'world-session') return null;
  const def = getGenerationDefinition(route.modelId, 'world-session');
  const sessionCaps = def?.capabilities.session;
  if (!sessionCaps) return null;
  const args = input.input;
  const resolution = args.resolution ?? def.defaults.resolution ?? '';
  const selectedRate = findRate(route, resolution, 'session-second', 'world-session');
  if (!selectedRate) return null;

  const requestedMax = Math.max(
    sessionCaps.minBillableSeconds,
    Math.min(
      sessionCaps.maxDurationSeconds,
      args.maxDurationSeconds ?? sessionCaps.defaultMaxDurationSeconds,
    ),
  );
  const reserveSeconds = Math.max(
    sessionCaps.minBillableSeconds,
    requestedMax + WMA_HEARTBEAT_GRACE_SECONDS,
  );
  const estimatedCostMicros = safeIntegerMicros(selectedRate.usdMicros * requestedMax);
  if (estimatedCostMicros === null) return null;

  if (route.modelId === 'minimax/h3-max-director' && route.adapter === 'fal') {
    // WebRTC configure messages flow browser -> runner directly; hold at worst-case 1080p ($0.16/s).
    const reservationMicros = safeIntegerMicros(160_000 * reserveSeconds);
    if (reservationMicros === null) return null;
    return {
      estimatedCostMicros,
      reservationMicros: Math.max(estimatedCostMicros, reservationMicros),
      source: routePricingSourceForOperation(route, input.operation),
      notices: [
        `Maximum session cost for up to ${requestedMax}s (${sessionCaps.minBillableSeconds}s minimum) at ${resolution} ($${(selectedRate.usdMicros / 1_000_000).toFixed(2)}/s); wallet holds worst-case 1080p ($0.16/s × ${reserveSeconds}s incl. ${WMA_HEARTBEAT_GRACE_SECONDS}s heartbeat grace) and refunds unused credit upon settlement.`,
      ],
    };
  }

  if (route.modelId === 'minimax/h3-max-reference-director' && route.adapter === 'fal') {
    // Provisional-experiment pricing carries up to 1.2x resolution multiplier ($0.06/s) + reference conditioning headroom.
    const refCount = (args.references?.length ?? 0) + (args.firstFrame ? 1 : 0);
    const refHeadroomMicros = Math.max(1, refCount) * 10_000;
    const reservationMicros = safeIntegerMicros(60_000 * reserveSeconds + refHeadroomMicros);
    if (reservationMicros === null) return null;
    return {
      estimatedCostMicros,
      reservationMicros: Math.max(estimatedCostMicros, reservationMicros),
      source: routePricingSourceForOperation(route, input.operation),
      notices: [
        `Maximum provisional-experiment session cost for up to ${requestedMax}s (${sessionCaps.minBillableSeconds}s minimum) at ${resolution}; wallet holds worst-case 1.2x multiplier ($0.06/s × ${reserveSeconds}s + reference headroom) and refunds unused credit upon settlement.`,
      ],
    };
  }

  const reservationMicros = safeIntegerMicros(selectedRate.usdMicros * reserveSeconds);
  if (reservationMicros === null) return null;
  return {
    estimatedCostMicros,
    reservationMicros: Math.max(estimatedCostMicros, reservationMicros),
    source: routePricingSourceForOperation(route, input.operation),
    notices: [
      `Maximum session cost for up to ${requestedMax}s (${sessionCaps.minBillableSeconds}s minimum); wallet hold includes ${WMA_HEARTBEAT_GRACE_SECONDS}s teardown grace and unused credit is released upon settlement.`,
    ],
  };
}

/**
 * Deterministic conservative managed reservation quotes for executable non-token routes
 * whose charges depend on input media, quality/size tiers, reference surcharges, or
 * source-derived / auto clip durations.
 *
 * Keeps `route.rates` honest as exact fixed tariffs while guaranteeing every executable
 * API and MCP model/operation works cleanly with `billing: "managed"`.
 */
export function boundedManagedRouteQuote(
  route: Route,
  input: GenerateInput,
  options?: ManagedQuoteOptions,
): BoundedTokenEstimate | null {
  return (
    model3dManagedQuote(route, input) ??
    worldSessionManagedQuote(route, input) ??
    seedAudioManagedQuote(route, input, options) ??
    runwaySeedanceManagedQuote(route, input, options) ??
    runwayExtendedManagedQuote(route, input, options) ??
    alibabaManagedQuote(route, input, options) ??
    byteplusSeedreamManagedQuote(route, input) ??
    bflManagedQuote(route, input, options) ??
    klingManagedQuote(route, input, options) ??
    minimaxVideoManagedQuote(route, input, options) ??
    pikaManagedQuote(route, input, options) ??
    replicateManagedQuote(route, input, options) ??
    xaiManagedQuote(route, input, options) ??
    metaManagedQuote(route, input, options) ??
    codeVideoQuote(route, input) ??
    falNonTokenManagedQuote(route, input, options) ??
    atlasCloudManagedQuote(route, input, options)
  );
}
