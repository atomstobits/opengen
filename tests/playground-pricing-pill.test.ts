import { afterAll, describe, expect, it, vi } from 'vitest';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { catalog, planGeneration } from '@media-router/catalog';
import type { RouteMetrics } from '@media-router/contracts';
import { initialPlaygroundRequest } from '../apps/web/app/playground-request';

const testDir = dirname(fileURLToPath(import.meta.url));
const ossDir = resolve(testDir, '..');
const requireFromTest = createRequire(import.meta.url);
const nodeModulesDir = dirname(dirname(requireFromTest.resolve('react/package.json')));
const temporary = await mkdtemp(join(nodeModulesDir, '.playground-pricing-pill-'));
const entry = join(temporary, 'pricing.cjs');

await build({
  stdin: {
    contents: `
      export {
        PlaygroundPricing,
        computePlaygroundCostSummary,
        resolveCompareCheapestVsFastest,
        formatEstimatedCostUsd,
      } from './apps/web/app/playground-pricing';
      export {
        writeComparisonPromptHandoff,
        consumeComparisonPromptHandoff,
      } from './apps/web/app/playground-prefill';
    `,
    resolveDir: ossDir,
    loader: 'tsx',
  },
  outfile: entry,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'next/link', 'next/navigation'],
  loader: { '.css': 'empty' },
  alias: {
    '@media-router/contracts': resolve(ossDir, 'packages/contracts/src/index.ts'),
    '@media-router/contracts/generation': resolve(ossDir, 'packages/contracts/src/generation.ts'),
    '@media-router/contracts/route-helpers': resolve(
      ossDir,
      'packages/contracts/src/route-helpers.ts',
    ),
    '@media-router/contracts/zod-browser': resolve(ossDir, 'packages/contracts/src/zod-browser.ts'),
    '@media-router/catalog': resolve(ossDir, 'packages/catalog/src/index.ts'),
    '@media-router/catalog/data': resolve(ossDir, 'packages/catalog/src/data.ts'),
    '@media-router/catalog/series-meta': resolve(ossDir, 'packages/catalog/src/series-meta.ts'),
    '@media-router/catalog/route-order': resolve(ossDir, 'packages/catalog/src/route-order.ts'),
    '@media-router/catalog/rate-units': resolve(ossDir, 'packages/catalog/src/rate-units.ts'),
    '@media-router/catalog/displayed-price': resolve(
      ossDir,
      'packages/catalog/src/displayed-price.ts',
    ),
  },
});

const {
  PlaygroundPricing,
  computePlaygroundCostSummary,
  resolveCompareCheapestVsFastest,
  formatEstimatedCostUsd,
  writeComparisonPromptHandoff,
  consumeComparisonPromptHandoff,
} = requireFromTest(entry) as typeof import('../apps/web/app/playground-pricing') &
  typeof import('../apps/web/app/playground-prefill');

afterAll(() => rm(temporary, { recursive: true, force: true }));

function makeMetric(
  routeId: string,
  p50CompletionMs: number,
  sampleCount: number = 12,
): RouteMetrics {
  return {
    routeId,
    sampleCount,
    succeeded: sampleCount,
    failed: 0,
    technicalSuccessRate: 1,
    p50CompletionMs,
    p75CompletionMs: p50CompletionMs * 1.15,
    p90CompletionMs: p50CompletionMs * 1.3,
    p95CompletionMs: p50CompletionMs * 1.4,
    p99CompletionMs: p50CompletionMs * 1.6,
    windowHours: 24,
    configuration: { operation: 'text-to-image' },
  };
}

describe('Live Cost & Savings Pill (catalog-derived only)', () => {
  it('uses the full managed plan hold in the pill and individual holds in the provider dialog', () => {
    const model = catalog.models.find((m) => m.id === 'bytedance/seedance-2.5-flash')!;
    const routes = catalog.routes.filter((r) => r.modelId === model.id && r.status !== 'retired');
    const input = { prompt: 'Morning fog', resolution: '720p', duration: 5, aspectRatio: '16:9' };
    const draft = {
      modelId: model.id,
      operation: 'text-to-video',
      input,
      billing: 'managed',
      routing: { preference: 'cost', fallback: true },
    } as const;
    const plan = planGeneration(draft, {
      executableRouteIds: routes.filter((r) => r.adapter !== null).map((r) => r.id),
    });
    const primary = plan.candidateReservationMicros![plan.selectedRouteId!]!;
    expect(plan.reservationMicros).toBeGreaterThan(primary);
    const summary = computePlaygroundCostSummary({ catalog, routes, ...draft });
    expect(summary.reservationMicros).toBe(plan.reservationMicros);
    expect(summary.estimates?.find((item) => item.routeId === plan.selectedRouteId)?.hold).toBe(
      primary,
    );
    const html = renderToStaticMarkup(
      createElement(PlaygroundPricing, {
        catalog,
        model,
        routes,
        draft,
        job: null,
        readiness: 'Ready',
        mobileStatus: 'Ready',
        busy: false,
        canGenerate: true,
        onGenerate: () => {},
        error: '',
      }),
    );
    expect(html).toContain('Estimated hold ' + formatEstimatedCostUsd(plan.reservationMicros!));
    expect(html).toContain('Estimated credit hold ' + formatEstimatedCostUsd(primary));
    expect(
      computePlaygroundCostSummary({ ...draft, catalog, routes, billing: 'byok' })
        .reservationMicros,
    ).toBeNull();
  });

  it('matches planGeneration estimatedCostMicros and computes cross-provider savings percentage', () => {
    const wanRoutes = catalog.routes.filter(
      (route) => route.modelId === 'alibaba/wan-3.0' && route.status !== 'retired',
    );
    const input = {
      prompt: 'Morning espresso pour in macro light',
      resolution: '720p',
      duration: 5,
      aspectRatio: '16:9',
    };
    const plan = planGeneration(
      { modelId: 'alibaba/wan-3.0', operation: 'text-to-video', input },
      { executableRouteIds: wanRoutes.map((r) => r.id) },
    );
    const expectedSelected = plan.candidates.find((c) => c.routeId === plan.selectedRouteId)!;
    const expectedHighest = Math.max(
      ...plan.candidates
        .filter((c) => c.estimatedCostMicros !== null)
        .map((c) => c.estimatedCostMicros!),
    );
    const expectedSavings = Math.round(
      ((expectedHighest - expectedSelected.estimatedCostMicros!) / expectedHighest) * 100,
    );

    const summary = computePlaygroundCostSummary({
      modelId: 'alibaba/wan-3.0',
      operation: 'text-to-video',
      routes: wanRoutes,
      input,
      catalog,
    });
    expect(summary.estimatedCostMicros).toBe(expectedSelected.estimatedCostMicros);
    expect(summary.maxAlternativeMicros).toBe(expectedHighest);
    expect(summary.savingsPercent).toBe(expectedSavings);
    expect(summary.highestProviderName).toBeTruthy();

    // Scaling by duration=10 should scale cost exactly like planGeneration
    const input10 = { ...input, duration: 10 };
    const plan10 = planGeneration(
      { modelId: 'alibaba/wan-3.0', operation: 'text-to-video', input: input10 },
      { executableRouteIds: wanRoutes.map((r) => r.id) },
    );
    const summary10 = computePlaygroundCostSummary({
      modelId: 'alibaba/wan-3.0',
      operation: 'text-to-video',
      routes: wanRoutes,
      input: input10,
      catalog,
    });
    expect(summary10.estimatedCostMicros).toBe(
      plan10.candidates.find((c) => c.routeId === plan10.selectedRouteId)?.estimatedCostMicros,
    );
  });

  it('reports unpriced mode cleanly when planGeneration returns null estimate', () => {
    // Auto-duration Wan 3.0 now returns a bounded managed quote rather than null
    const wanRoutes = catalog.routes.filter(
      (route) => route.modelId === 'alibaba/wan-3.0' && route.status !== 'retired',
    );
    const wanAutoSummary = computePlaygroundCostSummary({
      modelId: 'alibaba/wan-3.0',
      operation: 'text-to-video',
      routes: wanRoutes,
      input: {
        prompt: 'Thinking mode test',
        resolution: '720p',
        duration: 'auto',
        aspectRatio: '16:9',
      },
      catalog,
    });
    expect(wanAutoSummary.estimatedCostMicros).toBeGreaterThan(0);

    // A route that lacks any active pricing schedule renders Unpriced mode cleanly
    const baseRoute = catalog.routes.find(
      (route) => route.id === 'bfl-undisclosed/bfl-flux-3-video',
    )!;
    const unpricedRoute = {
      ...baseRoute,
      id: 'synthetic-unpriced/bfl-flux-3-video',
      adapter: null,
      rates: [],
      publishedPricing: undefined,
    };
    const unpricedRoutes = [unpricedRoute];
    const summary = computePlaygroundCostSummary({
      modelId: 'bfl/flux-3-video',
      operation: 'text-to-video',
      routes: unpricedRoutes,
      route: unpricedRoute,
      input: {
        prompt: 'Unpriced comparison route test',
        resolution: '720p',
        duration: 5,
        aspectRatio: '16:9',
      },
      catalog,
    });
    expect(summary.estimatedCostMicros).toBeNull();
    expect(summary.savingsPercent).toBeNull();

    const model = catalog.models.find((m) => m.id === 'bfl/flux-3-video')!;
    const draft = initialPlaygroundRequest(
      model,
      unpricedRoutes,
      unpricedRoute.id,
      'text-to-video',
    );
    draft.input.prompt = 'Unpriced comparison route test';
    const html = renderToStaticMarkup(
      createElement(PlaygroundPricing, {
        catalog,
        model,
        routes: unpricedRoutes,
        draft,
        job: null,
        readiness: 'Ready',
        mobileStatus: 'Ready',
        busy: false,
        canGenerate: true,
        onGenerate: () => {},
        error: '',
      }),
    );
    expect(html).toContain('Unpriced mode — inspect route table');
  });

  it('renders estimate and percentage off pill next to Generate', () => {
    const model = catalog.models.find((m) => m.id === 'bytedance/seedream-5.5')!;
    const routes = catalog.routes.filter(
      (route) => route.modelId === model.id && route.status !== 'retired',
    );
    const draft = initialPlaygroundRequest(model, routes, undefined, 'text-to-image');
    draft.input.prompt = 'Editorial linen blazer portrait';

    const summary = computePlaygroundCostSummary({
      modelId: model.id,
      operation: 'text-to-image',
      routes,
      input: draft.input,
      catalog,
    });
    expect(summary.estimatedCostMicros).toBe(20_000);
    expect(summary.savingsPercent).toBe(33);
    expect(summary.highestProviderName).toBe('fal');

    const html = renderToStaticMarkup(
      createElement(PlaygroundPricing, {
        catalog,
        model,
        routes,
        draft,
        job: null,
        readiness: 'Ready',
        mobileStatus: 'Ready',
        busy: false,
        canGenerate: true,
        onGenerate: () => {},
        error: '',
      }),
    );
    expect(html).toContain('$0.02');
    expect(html).toContain('33% off');
  });

  it('displays Est. $X.XXXX and Save X% immediately on initialPlaygroundRequest without prompt (except TTS)', () => {
    const seedream = catalog.models.find((m) => m.id === 'bytedance/seedream-5.5')!;
    const seedreamRoutes = catalog.routes.filter(
      (route) => route.modelId === seedream.id && route.status !== 'retired',
    );
    const initialImageDraft = initialPlaygroundRequest(
      seedream,
      seedreamRoutes,
      undefined,
      'text-to-image',
    );
    expect(initialImageDraft.input.prompt).toBeUndefined();

    const imageSummary = computePlaygroundCostSummary({
      modelId: seedream.id,
      operation: 'text-to-image',
      routes: seedreamRoutes,
      input: initialImageDraft.input,
      catalog,
    });
    expect(imageSummary.estimatedCostMicros).toBe(20_000);
    expect(imageSummary.savingsPercent).toBe(33);
    expect(imageSummary.highestProviderName).toBe('fal');

    const html = renderToStaticMarkup(
      createElement(PlaygroundPricing, {
        catalog,
        model: seedream,
        routes: seedreamRoutes,
        draft: initialImageDraft,
        job: null,
        readiness: 'Ready',
        mobileStatus: 'Ready',
        busy: false,
        canGenerate: false,
        onGenerate: () => {},
        error: '',
      }),
    );
    expect(html).toContain('$0.02');
    expect(html).toContain('33% off');

    const tts = catalog.models.find((m) => m.id === 'minimax/speech-02-hd')!;
    const ttsRoutes = catalog.routes.filter(
      (route) => route.modelId === tts.id && route.status !== 'retired',
    );
    const initialTtsDraft = initialPlaygroundRequest(tts, ttsRoutes, undefined, 'text-to-speech');
    const ttsSummary = computePlaygroundCostSummary({
      modelId: tts.id,
      operation: 'text-to-speech',
      routes: ttsRoutes,
      input: initialTtsDraft.input,
      catalog,
    });
    expect(ttsSummary.estimatedCostMicros).toBeNull();
  });

  it('estimates image-to-3d, 3d-retexture, and 3d-rig prices immediately before source media upload', () => {
    const tripo = catalog.models.find((m) => m.id === 'tripo/tripo-h3.5')!;
    const tripoRoutes = catalog.routes.filter(
      (route) => route.modelId === tripo.id && route.status !== 'retired',
    );
    const tripoDraft = initialPlaygroundRequest(tripo, tripoRoutes, undefined, 'image-to-3d');
    expect(tripoDraft.input.references).toBeUndefined();

    const tripoSummary = computePlaygroundCostSummary({
      modelId: tripo.id,
      operation: 'image-to-3d',
      routes: tripoRoutes,
      input: tripoDraft.input,
      catalog,
    });
    expect(tripoSummary.estimatedCostMicros).toBe(400_000);
    expect(tripoSummary.unpricedReason).toBeNull();

    const html = renderToStaticMarkup(
      createElement(PlaygroundPricing, {
        catalog,
        model: tripo,
        routes: tripoRoutes,
        draft: tripoDraft,
        job: null,
        readiness: 'Add a source image',
        mobileStatus: 'Add a source image',
        busy: false,
        canGenerate: false,
        onGenerate: () => {},
        error: '',
      }),
    );
    expect(html).toContain('$0.40');
    expect(html).not.toContain('Unpriced mode — inspect route table');

    for (const [modelId, op] of [
      ['meshy/meshy-7-retexture', '3d-retexture'],
      ['microsoft/trellis-2', '3d-retexture'],
      ['meshy/meshy-rigging', '3d-rig'],
    ] as const) {
      const model = catalog.models.find((m) => m.id === modelId)!;
      const routes = catalog.routes.filter(
        (route) => route.modelId === model.id && route.status !== 'retired',
      );
      const draft = initialPlaygroundRequest(model, routes, undefined, op);
      const summary = computePlaygroundCostSummary({
        modelId: model.id,
        operation: op,
        routes,
        input: draft.input,
        catalog,
      });
      expect(summary.estimatedCostMicros, `${modelId} ${op}`).toBeGreaterThan(0);
      expect(summary.unpricedReason, `${modelId} ${op}`).toBeNull();
    }
  });
});

describe('Compare Cheapest vs. Fastest route resolution', () => {
  it('names no route that closed after the page was opened', () => {
    const closing = 'openai-undisclosed/openai-gpt-image-2';
    const model = catalog.models.find((m) => m.id === 'fal/qwen-image-3')!;
    const link = () =>
      resolveCompareCheapestVsFastest({
        modelId: model.id,
        operation: 'text-to-image',
        routes: catalog.routes.filter((route) => route.modelId === model.id),
        metrics: [
          makeMetric(closing, 900, 20),
          makeMetric('bfl-undisclosed/bfl-flux-3-klein', 1500),
        ],
        input: { prompt: '' },
        catalog,
      }).href ?? '';
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-08T12:00:00Z') });
    try {
      expect(decodeURIComponent(link())).toContain(closing);
      vi.setSystemTime(new Date('2027-02-09T00:01:00Z'));
      expect(decodeURIComponent(link())).not.toContain(closing);
    } finally {
      vi.useRealTimers();
    }
  });

  it('picks cheapest vs fastest measured route on active model when >= 2 routes have >= 5 samples', () => {
    const model = catalog.models.find((m) => m.id === 'bytedance/seedream-5.5')!;
    const routes = catalog.routes.filter(
      (route) => route.modelId === model.id && route.status !== 'retired',
    );
    const metrics: RouteMetrics[] = [
      makeMetric('byteplus-modelark-ap-southeast-1/bytedance-seedream-5.5', 4200, 10),
      makeMetric('fal-undisclosed/bytedance-seedream-5.5', 1650, 18),
    ];

    const resolved = resolveCompareCheapestVsFastest({
      modelId: model.id,
      operation: 'text-to-image',
      routes,
      metrics,
      input: { prompt: 'Studio portrait', resolution: '1K', aspectRatio: '3:4' },
      catalog,
    });
    expect(resolved.available).toBe(true);
    expect(resolved.mode).toBe('fastest');
    expect(resolved.label).toBe('Compare Cheapest vs. Fastest ↗');
    expect(resolved.cheapestRouteId).toBe(
      'byteplus-modelark-ap-southeast-1/bytedance-seedream-5.5',
    );
    expect(resolved.fastestRouteId).toBe('fal-undisclosed/bytedance-seedream-5.5');
    expect(resolved.fastestP50Ms).toBe(1650);
    expect(resolved.href).toContain('/playground/compare?');
    expect(resolved.href).not.toContain('prompt=');
    expect(resolved.href).not.toContain('Studio');
    expect(resolved.href).toContain(
      encodeURIComponent(
        'byteplus-modelark-ap-southeast-1/bytedance-seedream-5.5,fal-undisclosed/bytedance-seedream-5.5',
      ),
    );
    expect(resolved.href).toContain('settings=');

    // Private prompt transfers through workspace-scoped tab sessionStorage, never GET URLs
    const store = new Map<string, string>();
    const fakeStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    } as unknown as Storage;
    writeComparisonPromptHandoff(
      {
        prompt: 'Private studio portrait prompt',
        routeIds: [resolved.cheapestRouteId!, resolved.fastestRouteId!],
        workspaceId: 'ws-alpha',
      },
      fakeStorage,
    );
    expect(
      consumeComparisonPromptHandoff(
        {
          routeIds: [resolved.cheapestRouteId!, resolved.fastestRouteId!],
          workspaceId: 'ws-other',
        },
        fakeStorage,
      ),
    ).toBeNull();
    expect(
      consumeComparisonPromptHandoff(
        {
          routeIds: [resolved.cheapestRouteId!, resolved.fastestRouteId!],
          workspaceId: 'ws-alpha',
        },
        fakeStorage,
      ),
    ).toBe('Private studio portrait prompt');
    expect(
      consumeComparisonPromptHandoff(
        {
          routeIds: [resolved.cheapestRouteId!, resolved.fastestRouteId!],
          workspaceId: 'ws-alpha',
        },
        fakeStorage,
      ),
    ).toBeNull();
  });

  it('pairs single-route T2I model with fastest catalog text-to-image route when telemetry exists', () => {
    const routes = catalog.routes.filter(
      (route) => route.modelId === 'fal/qwen-image-3' && route.status !== 'retired',
    );
    expect(routes).toHaveLength(1);
    const metrics: RouteMetrics[] = [
      makeMetric('fal-undisclosed/fal-qwen-image-3', 3200, 9),
      makeMetric('byteplus-modelark-ap-southeast-1/bytedance-seedream-5.0-flash', 950, 20),
      makeMetric('fal-undisclosed/bytedance-seedream-5.5', 1500, 15),
    ];

    const resolved = resolveCompareCheapestVsFastest({
      modelId: 'fal/qwen-image-3',
      operation: 'text-to-image',
      routes,
      metrics,
      input: { prompt: 'Apothecary bottle' },
      catalog,
    });
    expect(resolved.available).toBe(true);
    expect(resolved.mode).toBe('fastest');
    expect(resolved.cheapestRouteId).toBe('fal-undisclosed/fal-qwen-image-3');
    expect(resolved.fastestRouteId).toBe(
      'byteplus-modelark-ap-southeast-1/bytedance-seedream-5.0-flash',
    );
  });

  it('falls back honestly to Compare Cheapest vs. Alternate when < 2 routes have >= 5 latency samples', () => {
    const model = catalog.models.find((m) => m.id === 'bytedance/seedream-5.5')!;
    const routes = catalog.routes.filter(
      (route) => route.modelId === model.id && route.status !== 'retired',
    );
    const insufficientMetrics: RouteMetrics[] = [
      makeMetric('byteplus-modelark-ap-southeast-1/bytedance-seedream-5.5', 1200, 3), // < 5 samples
      makeMetric('fal-undisclosed/bytedance-seedream-5.5', 1650, 8),
    ];

    const resolved = resolveCompareCheapestVsFastest({
      modelId: model.id,
      operation: 'text-to-image',
      routes,
      metrics: insufficientMetrics,
      input: { prompt: 'Studio portrait' },
      catalog,
    });
    expect(resolved.available).toBe(true);
    expect(resolved.mode).toBe('alternate');
    expect(resolved.label).toBe('Compare Cheapest vs. Alternate ↗');
    expect(resolved.fastestP50Ms).toBeNull();
    expect(resolved.sampledCount).toBe(1);

    const draft = initialPlaygroundRequest(model, routes, undefined, 'text-to-image');
    draft.input.prompt = 'Studio portrait';
    const html = renderToStaticMarkup(
      createElement(PlaygroundPricing, {
        catalog,
        model,
        routes,
        draft,
        job: null,
        readiness: 'Ready',
        mobileStatus: 'Ready',
        busy: false,
        canGenerate: true,
        onGenerate: () => {},
        metrics: insufficientMetrics,
        error: '',
      }),
    );
    expect(html).toContain('Compare Cheapest vs. Alternate ↗');
    expect(html).not.toContain('Compare Cheapest vs. Fastest ↗');
  });

  it('excludes routes with sampleCount >= 5 when succeeded < 5 in resolveCompareCheapestVsFastest', () => {
    const model = catalog.models.find((m) => m.id === 'bytedance/seedream-5.5')!;
    const routes = catalog.routes.filter(
      (route) => route.modelId === model.id && route.status !== 'retired',
    );
    const mostlyFailedMetrics: RouteMetrics[] = [
      {
        ...makeMetric('byteplus-modelark-ap-southeast-1/bytedance-seedream-5.5', 1200, 10),
        succeeded: 2,
        failed: 8,
      },
      makeMetric('fal-undisclosed/bytedance-seedream-5.5', 1650, 8),
    ];

    const resolved = resolveCompareCheapestVsFastest({
      modelId: model.id,
      operation: 'text-to-image',
      routes,
      metrics: mostlyFailedMetrics,
      input: { prompt: 'Studio portrait' },
      catalog,
    });
    expect(resolved.mode).toBe('alternate');
    expect(resolved.sampledCount).toBe(1);
    expect(resolved.fastestP50Ms).toBeNull();
  });

  it('marks compare unavailable for non-text-to-image operations', () => {
    const resolved = resolveCompareCheapestVsFastest({
      modelId: 'alibaba/wan-3.0',
      operation: 'text-to-video',
      metrics: [],
      input: { prompt: 'Espresso pour' },
      catalog,
    });
    expect(resolved.available).toBe(false);
    expect(resolved.mode).toBe('unavailable');
    expect(resolved.title).toContain('text-to-image');
  });
});
