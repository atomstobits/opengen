import { describe, expect, it } from 'vitest';
import {
  catalog,
  getModel,
  getModelRoutes,
  getSeriesDetail,
  planGeneration as quote,
  searchCatalog,
  validateCatalog,
} from '@media-router/catalog';
import type { GenerateInput } from '@media-router/contracts';

const input: GenerateInput = {
  modelId: 'alibaba/wan-3.0',
  operation: 'text-to-video',
  input: { prompt: 'A red kite in the wind', resolution: '720p', duration: 10 },
};

describe('source-backed catalog', () => {
  it('has valid unique references and every requested model group', () => {
    expect(validateCatalog()).toEqual([]);
    expect(catalog.models.length).toBeGreaterThanOrEqual(27);
    expect(
      catalog.models.filter((model) => model.id.startsWith('bytedance/seedance-2.0')),
    ).toHaveLength(3);
  });
  it('lists H3 Max once across provider labels and keeps Turbo/Flex distinct', () => {
    const max = getModel('minimax/h3-max');
    expect(max).toMatchObject({ id: 'minimax/h3-max', name: 'MiniMax H3 Max', creator: 'MiniMax' });
    expect(getModel('fal/h3-max')).toBe(max);
    expect(catalog.models.some((model) => model.id === 'fal/h3-max')).toBe(false);
    expect(searchCatalog('fal/h3-max').map((model) => model.id)).toEqual([
      'minimax/h3-max',
      'fal/h3-max-turbo',
    ]);
    expect(getModel('fal/h3-max-turbo')?.id).toBe('fal/h3-max-turbo');
    expect(getModel('pika/h3-flex')?.familyId).toBe('minimax-h3');
    const routes = catalog.routes.filter((route) => route.modelId === max?.id);
    expect(routes).toHaveLength(4);
    expect(routes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'minimax-undisclosed/minimax-h3-max',
          deploymentId: 'minimax-undisclosed',
          upstreamModelId: 'MiniMax-H3-Max',
          providerModelName: 'MiniMax H3 Max',
        }),
        expect.objectContaining({
          id: 'fal-undisclosed/minimax-h3-max',
          deploymentId: 'fal-undisclosed',
          upstreamModelId: 'minimax/h3-max',
          upstreamEndpoints: {
            'text-to-video': 'minimax/h3-max/text-to-video',
            'image-to-video': 'minimax/h3-max/image-to-video',
            'reference-to-video': 'minimax/h3-max/reference-to-video',
          },
          providerModelName: 'H3 Max',
        }),
        expect.objectContaining({
          id: 'runway-undisclosed/minimax-h3-max',
          deploymentId: 'runway-undisclosed',
        }),
      ]),
    );
    expect(catalog.models).toHaveLength(103);
    expect(catalog.routes).toHaveLength(351);
  });
  it('resolves Omni Flash as a search alias without creating duplicate live releases', () => {
    expect(searchCatalog('Gemini Omni Flash').map((model) => model.id)).toEqual([
      'google/gemini-omni-1.1-flash',
    ]);
  });
  it('records exact author-operated providers across brands and H3 derivatives', () => {
    expect(getModel('bytedance/seedance-2.5')?.authorProviderIds).toEqual(['byteplus']);
    expect(getModel('qwen/image-2.1')?.authorProviderIds).toEqual(['alibaba']);
    expect(getModel('minimax/h3-max')?.authorProviderIds).toEqual(['minimax']);
    expect(getModel('fal/h3-max')?.authorProviderIds).toEqual(['minimax']);
    expect(getModel('fal/h3-max-turbo')?.authorProviderIds).toEqual(['fal']);
    expect(getModel('pika/h3-flex')?.authorProviderIds).toEqual(['pika']);
    expect(getModel('kling/kling-4.5-preview')?.authorProviderIds).toEqual(['kling']);
    expect(getModel('kling/kling-4.0')?.authorProviderIds).toEqual(['kling']);
    // Authorship does not invent an author-hosted offering.
    expect(catalog.routes.filter((route) => route.modelId === 'qwen/image-2.1')).toHaveLength(0);
    expect(validateCatalog()).toEqual([]);
  });
  it('rejects unknown or duplicate author-provider references', () => {
    const model = getModel('minimax/h3-max')!;
    const original = model.authorProviderIds;
    try {
      model.authorProviderIds = ['unknown-provider'];
      expect(validateCatalog()).toContain(
        'Unknown author provider unknown-provider for minimax/h3-max',
      );
      model.authorProviderIds = ['minimax', 'minimax'];
      expect(validateCatalog()).toContain('Duplicate author provider for minimax/h3-max');
    } finally {
      model.authorProviderIds = original;
    }
  });
  it('keeps raw route records canonical even when lookup accepts legacy aliases', () => {
    const route = catalog.routes.find((item) => item.id === 'fal-undisclosed/minimax-h3-max')!;
    const canonical = route.modelId;
    try {
      route.modelId = 'fal/h3-max';
      expect(validateCatalog()).toContain(`Noncanonical model reference for ${route.id}`);
    } finally {
      route.modelId = canonical;
    }
  });
  it('places official routes before third-party routes for every model and series detail', () => {
    const deployments = new Map(
      catalog.deployments.map((deployment) => [deployment.id, deployment]),
    );
    for (const model of catalog.models) {
      const rawRoutes = catalog.routes.filter((route) => route.modelId === model.id);
      const selectedRoutes = getModelRoutes(model.id);
      expect(selectedRoutes.map((route) => route.id)).toEqual(rawRoutes.map((route) => route.id));
      let seenThirdParty = false;
      for (const route of selectedRoutes) {
        const providerId = deployments.get(route.deploymentId)?.providerId ?? '';
        const isOfficial = model.authorProviderIds.includes(providerId);
        if (isOfficial) {
          expect(seenThirdParty).toBe(false);
        } else {
          seenThirdParty = true;
        }
      }
    }
    expect(getModelRoutes('bytedance/seedance-2.5')[0]?.id).toBe(
      'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5',
    );
    expect(getModelRoutes('bytedance/seedance-2.5-flash')[0]?.id).toBe(
      'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5-flash',
    );
    expect(getModelRoutes('bytedance/seedance-2.5-flash').map((route) => route.id)).toEqual([
      'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5-flash',
      'runway-undisclosed/bytedance-seedance-2.5-flash',
      'fal-undisclosed/bytedance-seedance-2.5-flash',
      'pika-undisclosed/bytedance-seedance-2.5-flash',
      'atlascloud-undisclosed/bytedance-seedance-2.5-flash',
    ]);
    expect(getModelRoutes('minimax/h3-max')[0]?.id).toBe('minimax-undisclosed/minimax-h3-max');
    expect(getModelRoutes('fal/h3-max')[0]?.id).toBe('minimax-undisclosed/minimax-h3-max');
    expect(getModelRoutes('openai/gpt-image-2.5-flare')[0]?.id).toBe(
      'openai-undisclosed/openai-gpt-image-2.5-flare',
    );
    expect(getModelRoutes('google/nano-banana-2.1')[0]?.id).toBe(
      'google-undisclosed/google-nano-banana-2.1',
    );
    expect(getSeriesDetail('bytedance/seedance-2.5')?.providers[0]?.id).toBe('byteplus');
    expect(getSeriesDetail('openai/gpt-image-2.5')?.providers[0]?.id).toBe('openai');
    expect(getSeriesDetail('google/nano-banana-2.1')?.providers[0]?.id).toBe('google');
    expect(getSeriesDetail('kling/kling-4.0')?.providers[0]?.id).toBe('kling');
    expect(getSeriesDetail('alibaba/happy-horse-1.1')?.providers[0]?.id).toBe('alibaba');
    expect(getSeriesDetail('bfl/flux-3-video')?.providers[0]?.id).toBe('bfl');
    expect(getSeriesDetail('bfl/flux-3-image')?.providers[0]?.id).toBe('bfl');
  });
  it('provides an official author-operated route for every closed model and verified official hosts', () => {
    const deployments = new Map(
      catalog.deployments.map((deployment) => [deployment.id, deployment]),
    );
    const missingOfficial = catalog.models.filter((model) => {
      const routes = getModelRoutes(model.id);
      return !routes.some((route) =>
        model.authorProviderIds.includes(deployments.get(route.deploymentId)?.providerId ?? ''),
      );
    });
    // Every closed model whose author is an onboarded serving provider must carry at least one official route,
    // except explicitly verified partner-only API offerings whose author exposes no public REST endpoint for that model:
    // - bytedance/seed3d-3.0: Seed3D Studio allowlist-only on BytePlus; fal is the verified public REST host
    // - minimax/h3-max-director & minimax/h3-max-reference-director: fal Worlds WMA interactive director routes
    expect(
      missingOfficial
        .filter((model) => model.openness === 'closed' && model.authorProviderIds.length > 0)
        .map((model) => model.id),
    ).toEqual([
      'bytedance/seed3d-3.0',
      'minimax/h3-max-director',
      'minimax/h3-max-reference-director',
    ]);
    // Open-weights models authored by an onboarded serving provider that are hosted via partners only.
    expect(
      missingOfficial
        .filter((model) => model.openness === 'open-weights' && model.authorProviderIds.length > 0)
        .map((model) => model.id),
    ).toEqual(['qwen/image-2.1', 'qwen/qwen3-tts', 'alibaba/abot-world-0']);
    // Models whose creator is not one of OpenGen's 13 direct serving providers (authorProviderIds: []).
    expect(
      missingOfficial
        .filter((model) => model.authorProviderIds.length === 0)
        .map((model) => model.id),
    ).toEqual([
      'clarity/clarity-upscaler',
      'bria/remove-background',
      'tripo/tripo-h3.5',
      'tripo/tripo-h3.1',
      'meshy/meshy-7.5',
      'meshy/meshy-7-retexture',
      'meshy/meshy-rigging',
      'tencent/hunyuan-3d-3.6',
      'tencent/hunyuan-3d-3.1-pro',
      'tencent/hunyuan-3d-3.1-rapid',
      'hyper3d/rodin-2.5',
      'hyper3d/rodin-2.5-fast',
      'hyper3d/rodin-2',
      'hyper3d/rigging',
      'microsoft/trellis-2',
      'speridlabs/idol',
      'speridlabs/idol-max',
      'vast/eden-live-14b-game',
      'vast/eden-live-5b-game',
      'robbyant/lingbot-world-2',
      // OpenGen runs these three through its own render service.
      'anthropic/claude-opus-5.6',
      'openai/gpt-6.3-astra',
      'openai/gpt-6.2-astra',
    ]);

    expect(getModelRoutes('kling/kling-4.0')[0]).toMatchObject({
      id: 'kling-ap-southeast-1/kling-kling-4.0',
      resolutions: ['720p', '1080p', '4K'],
      adapter: 'kling',
    });
    expect(getModelRoutes('kling/kling-4.0-flash')[0]).toMatchObject({
      id: 'kling-ap-southeast-1/kling-kling-4.0-flash',
      resolutions: ['720p'],
      adapter: 'kling',
    });

    const happyHorseOfficial = getModelRoutes('alibaba/happy-horse-1.1').filter(
      (route) => deployments.get(route.deploymentId)?.providerId === 'alibaba',
    );
    expect(happyHorseOfficial).toHaveLength(5);
    expect(happyHorseOfficial.every((route) => route.adapter === 'alibaba')).toBe(true);
    expect(happyHorseOfficial.map((route) => route.deploymentId).sort()).toEqual([
      'alibaba-model-studio-ap-northeast-1',
      'alibaba-model-studio-ap-southeast-1',
      'alibaba-model-studio-cn-beijing',
      'alibaba-model-studio-eu-central-1',
      'alibaba-model-studio-us-east-1',
    ]);

    expect(getModelRoutes('bfl/flux-3-video')[0]).toMatchObject({
      id: 'bfl-undisclosed/bfl-flux-3-video',
      resolutions: ['720p', '1080p', '1440p', '2160p'],
      adapter: 'bfl',
    });
    expect(getModelRoutes('bfl/flux-3-image')[0]).toMatchObject({
      id: 'bfl-undisclosed/bfl-flux-3-image',
      resolutions: ['768sq', '1K', '1.5K', '2K', '4K'],
      adapter: 'bfl',
    });
    expect(getModelRoutes('bfl/flux-3-klein')[0]).toMatchObject({
      id: 'bfl-undisclosed/bfl-flux-3-klein',
      resolutions: ['768sq', '1K', '1.5K', '2K', '4K'],
      adapter: 'bfl',
    });
    expect(getModelRoutes('xai/grok-imagine-video')[0]).toMatchObject({
      id: 'xai-undisclosed/xai-grok-imagine-video',
      adapter: 'xai',
    });
  });
  it('rejects catalog ordering when a third-party route precedes an official route', () => {
    const original = [...catalog.routes];
    try {
      const officialIndex = catalog.routes.findIndex(
        (route) => route.id === 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5',
      );
      const runwayIndex = catalog.routes.findIndex(
        (route) => route.id === 'runway-undisclosed/bytedance-seedance-2.5',
      );
      const official = catalog.routes[officialIndex]!;
      catalog.routes[officialIndex] = catalog.routes[runwayIndex]!;
      catalog.routes[runwayIndex] = official;
      expect(validateCatalog()).toContain(
        'Official routes must precede third-party routes for bytedance/seedance-2.5',
      );
    } finally {
      catalog.routes.splice(0, catalog.routes.length, ...original);
    }
  });
  it('lists six separately sourced Alibaba deployments plus aggregator offerings for each Wan variant', () => {
    for (const modelId of ['alibaba/wan-3.0', 'alibaba/wan-3.0-prime']) {
      const routes = catalog.routes.filter((route) => route.modelId === modelId);
      const alibabaRoutes = routes.filter((route) => route.adapter === 'alibaba');
      expect(alibabaRoutes).toHaveLength(6);
      expect(new Set(alibabaRoutes.map((route) => route.deploymentId)).size).toBe(6);
      expect(routes).toHaveLength(11);
      expect(new Set(routes.map((route) => route.deploymentId))).toEqual(
        new Set([
          ...alibabaRoutes.map((route) => route.deploymentId),
          'fal-undisclosed',
          'pika-undisclosed',
          'replicate-undisclosed',
          'runway-undisclosed',
          'atlascloud-undisclosed',
        ]),
      );
    }
  });
  it('keeps generic provider endpoints in catalog code and requires env vars for workspace-specific endpoints', () => {
    const alibabaRegional = catalog.deployments.filter(
      (deployment) =>
        deployment.providerId === 'alibaba' && deployment.endpointRegion !== 'undisclosed',
    );
    expect(alibabaRegional).toHaveLength(6);
    for (const deployment of alibabaRegional) {
      expect(deployment.endpointTemplate).toBeNull();
      expect(deployment.endpointEnv).toBe(
        `ALIBABA_${deployment.endpointRegion.toUpperCase().replaceAll('-', '_')}_ENDPOINT`,
      );
    }
    for (const id of [
      'byteplus-modelark-ap-southeast-1',
      'kling-ap-southeast-1',
      'fal-undisclosed',
      'openai-undisclosed',
      'xai-undisclosed',
      'minimax-undisclosed',
      'google-undisclosed',
      'replicate-undisclosed',
      'runway-undisclosed',
      'pika-undisclosed',
      'bfl-undisclosed',
    ]) {
      const deployment = catalog.deployments.find((item) => item.id === id);
      expect(deployment?.endpointTemplate).toMatch(/^https:\/\//);
      expect(deployment?.endpointEnv).toBeUndefined();
    }
  });
});

describe('regional quote selection', () => {
  it('discloses the tested Wan operations and configuration for broader quotes', () => {
    const route = catalog.routes.find((entry) => entry.id === 'alibaba/ap-southeast-1/wan-3.0')!;
    const result = quote({ ...input, routeId: route.id }, { executableRouteIds: [route.id] });
    expect(result.candidates[0]!.notices).toContain(
      'Live verification covered text-to-video, image-to-video at 480p for 2s.',
    );
    expect(route.liveVerification?.operation).toBe('image-to-video');
    expect(
      catalog.routes
        .filter((entry) => entry.modelId === 'alibaba/wan-3.0' && entry.id !== route.id)
        .every((entry) => entry.status === 'documented' && !entry.liveVerification),
    ).toBe(true);
  });

  it('still discloses legacy single-operation verification metadata', () => {
    const route = catalog.routes.find((entry) => entry.id === 'alibaba/ap-southeast-1/wan-3.0')!;
    const original = route.liveVerification;
    try {
      route.liveVerification = {
        checkedAt: '2026-11-06',
        operation: 'image-to-video',
        resolution: '480p',
        duration: 2,
      };
      const result = quote({ ...input, routeId: route.id }, { executableRouteIds: [route.id] });
      expect(result.candidates[0]!.notices).toContain(
        'Live verification covered image-to-video at 480p for 2s.',
      );
    } finally {
      route.liveVerification = original;
    }
  });

  it('discloses scoped 2026-11-27 hosted live verification across official routes without claiming unverified regions', () => {
    const verifiedOfficial: Array<{
      id: string;
      operation: GenerateInput['operation'];
      resolution: string;
      duration?: number;
      expectedNotice: string;
    }> = [
      {
        id: 'kling-ap-southeast-1/kling-kling-4.0',
        operation: 'text-to-video',
        resolution: '720p',
        duration: 3,
        expectedNotice: 'Live verification covered text-to-video at 720p for 3s.',
      },
      {
        id: 'kling-ap-southeast-1/kling-kling-4.0-flash',
        operation: 'text-to-video',
        resolution: '720p',
        duration: 3,
        expectedNotice: 'Live verification covered text-to-video at 720p for 3s.',
      },
      {
        id: 'bfl-undisclosed/bfl-flux-3-video',
        operation: 'text-to-video',
        resolution: '720p',
        duration: 5,
        expectedNotice: 'Live verification covered text-to-video at 720p for 5s.',
      },
      {
        id: 'bfl-undisclosed/bfl-flux-3-image',
        operation: 'text-to-image',
        resolution: '768sq',
        expectedNotice: 'Live verification covered text-to-image at 768sq.',
      },
      {
        id: 'bfl-undisclosed/bfl-flux-3-klein',
        operation: 'text-to-image',
        resolution: '768sq',
        expectedNotice: 'Live verification covered text-to-image at 768sq.',
      },
      {
        id: 'alibaba-model-studio-ap-southeast-1/alibaba-happy-horse-1.1',
        operation: 'text-to-video',
        resolution: '480p',
        duration: 3,
        expectedNotice: 'Live verification covered text-to-video at 480p for 3s.',
      },
      {
        id: 'alibaba-model-studio-ap-northeast-1/alibaba-happy-horse-1.1',
        operation: 'text-to-video',
        resolution: '480p',
        duration: 3,
        expectedNotice: 'Live verification covered text-to-video at 480p for 3s.',
      },
      {
        id: 'alibaba-model-studio-us-east-1/alibaba-happy-horse-1.1',
        operation: 'text-to-video',
        resolution: '480p',
        duration: 3,
        expectedNotice: 'Live verification covered text-to-video at 480p for 3s.',
      },
      {
        id: 'xai-undisclosed/xai-grok-imagine-video',
        operation: 'video-edit',
        resolution: '720p',
        duration: 3,
        expectedNotice: 'Live verification covered video-edit at 720p for 3s.',
      },
    ];
    for (const item of verifiedOfficial) {
      const route = catalog.routes.find((entry) => entry.id === item.id)!;
      expect(route.status).toBe('live-verified');
      expect(route.liveVerification).toEqual({
        checkedAt: '2026-11-27',
        operation: item.operation,
        resolution: item.resolution,
        ...(item.duration === undefined ? {} : { duration: item.duration }),
      });
      const req: GenerateInput =
        item.operation === 'text-to-image'
          ? {
              modelId: route.modelId,
              routeId: route.id,
              operation: 'text-to-image',
              input: { prompt: 'Test', resolution: item.resolution },
            }
          : item.operation === 'video-edit'
            ? {
                modelId: route.modelId,
                routeId: route.id,
                operation: 'video-edit',
                billing: 'byok',
                input: {
                  prompt: 'Test',
                  sourceVideo: { url: 'https://media.example.com/clip.mp4' },
                },
              }
            : {
                modelId: route.modelId,
                routeId: route.id,
                operation: 'text-to-video',
                input: { prompt: 'Test', resolution: item.resolution, duration: item.duration },
              };
      const result = quote(req, { executableRouteIds: [route.id] });
      expect(result.candidates[0]!.notices).toContain(item.expectedNotice);
    }
    for (const unverifiedId of [
      'alibaba-model-studio-cn-beijing/alibaba-happy-horse-1.1',
      'alibaba-model-studio-eu-central-1/alibaba-happy-horse-1.1',
    ]) {
      const route = catalog.routes.find((entry) => entry.id === unverifiedId)!;
      expect(route.status).toBe('documented');
      expect(route.liveVerification).toBeUndefined();
    }

    const sample = catalog.routes.find((entry) => entry.id === 'bfl-undisclosed/bfl-flux-3-video')!;
    const original = sample.liveVerification;
    try {
      sample.liveVerification = {
        checkedAt: '2026-11-27',
        operation: 'text-to-video',
        resolution: '720p',
        duration: 0,
      };
      expect(validateCatalog()).toContain(
        'Live verification lists invalid duration for bfl-undisclosed/bfl-flux-3-video',
      );
    } finally {
      sample.liveVerification = original;
    }
  });

  it('covers all 15 outside providers with scoped live verification while leaving sibling routes documented', () => {
    const deployments = new Map(
      catalog.deployments.map((deployment) => [deployment.id, deployment]),
    );
    const liveRoutes = catalog.routes.filter((route) => route.liveVerification);
    expect(liveRoutes).toHaveLength(76);
    const verifiedProviders = new Set(
      liveRoutes.map((route) => deployments.get(route.deploymentId)?.providerId),
    );
    // OpenGen renders Blender scenes itself. That route has no live verification yet.
    const outside = catalog.providers.map(({ id }) => id).filter((id) => id !== 'opengen');
    expect(verifiedProviders).toEqual(new Set(outside));
    expect(verifiedProviders.size).toBe(15);

    const providerCoverage: Array<{
      id: string;
      checkedAt: string;
      operation: GenerateInput['operation'];
      resolution: string;
      duration?: number;
      billing?: 'byok';
      outputFormat?: 'jpeg';
      expectedNotice: string;
    }> = [
      {
        id: 'openai-undisclosed/openai-gpt-image-2',
        checkedAt: '2026-11-19',
        operation: 'text-to-image',
        resolution: '1K',
        expectedNotice: 'Live verification covered text-to-image at 1K.',
      },
      {
        id: 'runway-undisclosed/kling-kling-4.0',
        checkedAt: '2026-11-19',
        operation: 'text-to-video',
        resolution: '720p',
        duration: 3,
        expectedNotice: 'Live verification covered text-to-video at 720p for 3s.',
      },
      {
        id: 'google-undisclosed/google-nano-banana-2-lite',
        checkedAt: '2026-11-27',
        operation: 'text-to-image',
        resolution: '1K',
        outputFormat: 'jpeg',
        expectedNotice: 'Live verification covered text-to-image at 1K.',
      },
      {
        id: 'minimax-undisclosed/minimax-h3-image-highspeed',
        checkedAt: '2026-11-27',
        operation: 'text-to-image',
        resolution: '1K',
        expectedNotice: 'Live verification covered text-to-image at 1K.',
      },
      {
        id: 'byteplus-modelark-ap-southeast-1/bytedance-seedream-5.0-flash',
        checkedAt: '2026-11-27',
        operation: 'text-to-image',
        resolution: '1K',
        expectedNotice: 'Live verification covered text-to-image at 1K.',
      },
      {
        id: 'pika-undisclosed/pika-h3-flex',
        checkedAt: '2026-11-27',
        operation: 'text-to-video',
        resolution: '480p',
        duration: 5,
        expectedNotice: 'Live verification covered text-to-video at 480p for 5s.',
      },
      {
        id: 'replicate-undisclosed/bytedance-seedream-5.0-pro',
        checkedAt: '2026-11-27',
        operation: 'text-to-image',
        resolution: '1K',
        billing: 'byok',
        expectedNotice: 'Live verification covered text-to-image at 1K.',
      },
      {
        id: 'fal-undisclosed/fal-qwen-image-3',
        checkedAt: '2026-11-27',
        operation: 'text-to-image',
        resolution: '1K',
        expectedNotice: 'Live verification covered text-to-image at 1K.',
      },
      {
        id: 'alibaba-model-studio-ap-southeast-1/alibaba-happy-wan',
        checkedAt: '2026-12-08',
        operation: 'text-to-video',
        resolution: '480p',
        duration: 2,
        expectedNotice: 'Live verification covered text-to-video at 480p for 2s.',
      },
      {
        id: 'alibaba-model-studio-us-east-1/alibaba-happy-wan',
        checkedAt: '2026-12-08',
        operation: 'text-to-video',
        resolution: '480p',
        duration: 2,
        expectedNotice: 'Live verification covered text-to-video at 480p for 2s.',
      },
      {
        id: 'fal-undisclosed/alibaba-happy-wan',
        checkedAt: '2026-12-08',
        operation: 'text-to-video',
        resolution: '480p',
        duration: 2,
        expectedNotice: 'Live verification covered text-to-video at 480p for 2s.',
      },
      {
        id: 'pika-undisclosed/alibaba-happy-wan',
        checkedAt: '2026-12-08',
        operation: 'text-to-video',
        resolution: '480p',
        duration: 2,
        expectedNotice: 'Live verification covered text-to-video at 480p for 2s.',
      },
      {
        id: 'alibaba-model-studio-ap-southeast-1/alibaba-happy-wan-prime',
        checkedAt: '2026-12-08',
        operation: 'text-to-video',
        resolution: '480p',
        duration: 2,
        expectedNotice: 'Live verification covered text-to-video at 480p for 2s.',
      },
      {
        id: 'alibaba-model-studio-us-east-1/alibaba-happy-wan-prime',
        checkedAt: '2026-12-08',
        operation: 'text-to-video',
        resolution: '480p',
        duration: 2,
        expectedNotice: 'Live verification covered text-to-video at 480p for 2s.',
      },
      {
        id: 'pika-undisclosed/alibaba-happy-wan-prime',
        checkedAt: '2026-12-09',
        operation: 'text-to-video',
        resolution: '480p',
        duration: 2,
        expectedNotice: 'Live verification covered text-to-video at 480p for 2s.',
      },
      {
        id: 'google-undisclosed/google-nano-banana-3',
        checkedAt: '2026-12-09',
        operation: 'text-to-image',
        resolution: '1K',
        expectedNotice: 'Live verification covered text-to-image at 1K.',
      },
      {
        id: 'fal-undisclosed/google-nano-banana-3',
        checkedAt: '2026-12-09',
        operation: 'text-to-image',
        resolution: '1K',
        billing: 'byok',
        expectedNotice: 'Live verification covered text-to-image at 1K.',
      },
      {
        id: 'pika-undisclosed/google-nano-banana-3',
        checkedAt: '2026-12-09',
        operation: 'text-to-image',
        resolution: '1K',
        expectedNotice: 'Live verification covered text-to-image at 1K.',
      },
      {
        id: 'replicate-undisclosed/google-nano-banana-3',
        checkedAt: '2026-12-09',
        operation: 'text-to-image',
        resolution: '1K',
        billing: 'byok',
        outputFormat: 'jpeg',
        expectedNotice: 'Live verification covered text-to-image at 1K.',
      },
      {
        id: 'kling-ap-southeast-1/kling-kling-image-4.0',
        checkedAt: '2026-12-10',
        operation: 'text-to-image',
        resolution: '2K',
        expectedNotice: 'Live verification covered text-to-image at 2K.',
      },
      {
        id: 'fal-undisclosed/kling-kling-image-4.0',
        checkedAt: '2026-12-10',
        operation: 'text-to-image',
        resolution: '2K',
        expectedNotice: 'Live verification covered text-to-image at 2K.',
      },
      {
        id: 'elevenlabs-undisclosed/elevenlabs-eleven-v4',
        checkedAt: '2026-12-14',
        operation: 'text-to-speech',
        resolution: '',
        expectedNotice: 'Live verification covered text-to-speech.',
      },
      {
        id: 'elevenlabs-undisclosed/elevenlabs-eleven-v4-turbo',
        checkedAt: '2026-12-14',
        operation: 'text-to-speech',
        resolution: '',
        expectedNotice: 'Live verification covered text-to-speech.',
      },
      {
        id: 'elevenlabs-undisclosed/elevenlabs-eleven-v3',
        checkedAt: '2026-12-14',
        operation: 'text-to-speech',
        resolution: '',
        expectedNotice: 'Live verification covered text-to-speech.',
      },
      {
        id: 'elevenlabs-undisclosed/elevenlabs-multilingual-v2',
        checkedAt: '2026-12-14',
        operation: 'text-to-speech',
        resolution: '',
        expectedNotice: 'Live verification covered text-to-speech.',
      },
      {
        id: 'elevenlabs-undisclosed/elevenlabs-turbo-v2.5',
        checkedAt: '2026-12-14',
        operation: 'text-to-speech',
        resolution: '',
        expectedNotice: 'Live verification covered text-to-speech.',
      },
      {
        id: 'elevenlabs-undisclosed/elevenlabs-flash-v2.5',
        checkedAt: '2026-12-14',
        operation: 'text-to-speech',
        resolution: '',
        expectedNotice: 'Live verification covered text-to-speech.',
      },
      {
        id: 'kling-ap-southeast-1/kling-kling-4.5-preview',
        checkedAt: '2026-12-16',
        operation: 'text-to-video',
        resolution: '480p',
        duration: 3,
        expectedNotice: 'Live verification covered text-to-video at 480p for 3s.',
      },
      {
        id: 'runway-undisclosed/kling-kling-4.5-preview',
        checkedAt: '2026-12-16',
        operation: 'text-to-video',
        resolution: '480p',
        duration: 3,
        expectedNotice: 'Live verification covered text-to-video at 480p for 3s.',
      },
      {
        id: 'fal-undisclosed/kling-kling-4.5-preview',
        checkedAt: '2026-12-16',
        operation: 'text-to-video',
        resolution: '480p',
        duration: 3,
        expectedNotice: 'Live verification covered text-to-video at 480p for 3s.',
      },
      {
        id: 'pika-undisclosed/kling-kling-4.5-preview',
        checkedAt: '2026-12-16',
        operation: 'text-to-video',
        resolution: '480p',
        duration: 3,
        expectedNotice: 'Live verification covered text-to-video at 480p for 3s.',
      },
      {
        id: 'replicate-undisclosed/kling-kling-4.5-preview',
        checkedAt: '2026-12-16',
        operation: 'text-to-video',
        resolution: '480p',
        duration: 3,
        expectedNotice: 'Live verification covered text-to-video at 480p for 3s.',
      },
      {
        id: 'meta-undisclosed/meta-muse-video-2',
        checkedAt: '2026-12-16',
        operation: 'text-to-video',
        resolution: '720p',
        duration: 4,
        expectedNotice: 'Live verification covered text-to-video at 720p for 4s.',
      },
      {
        id: 'fal-undisclosed/meta-muse-video-2',
        checkedAt: '2026-12-16',
        operation: 'text-to-video',
        resolution: '720p',
        duration: 4,
        expectedNotice: 'Live verification covered text-to-video at 720p for 4s.',
      },
      {
        id: 'atlascloud-undisclosed/bytedance-seedream-5.0-flash',
        checkedAt: '2026-12-17',
        operation: 'text-to-image',
        resolution: '2K',
        expectedNotice: 'Live verification covered text-to-image at 2K.',
      },
      {
        id: 'atlascloud-developer-undisclosed/google-nano-banana-2.1',
        checkedAt: '2026-12-17',
        operation: 'text-to-image',
        resolution: '1K',
        expectedNotice: 'Live verification covered text-to-image at 1K.',
      },
      {
        id: 'atlascloud-ultra-undisclosed/google-nano-banana-pro',
        checkedAt: '2026-12-17',
        operation: 'text-to-image',
        resolution: '4K',
        expectedNotice: 'Live verification covered text-to-image at 4K.',
      },
      {
        id: 'atlascloud-undisclosed/xai-grok-tts',
        checkedAt: '2026-12-17',
        operation: 'text-to-speech',
        resolution: '',
        expectedNotice: 'Live verification covered text-to-speech.',
      },
      {
        id: 'atlascloud-undisclosed/bytedance-seed-audio-1.5',
        checkedAt: '2026-12-17',
        operation: 'text-to-speech',
        resolution: '',
        expectedNotice: 'Live verification covered text-to-speech.',
      },
      {
        id: 'atlascloud-developer-undisclosed/xai-grok-imagine-video-1.5-lite',
        checkedAt: '2026-12-17',
        operation: 'text-to-video',
        resolution: '480p',
        duration: 4,
        expectedNotice: 'Live verification covered text-to-video at 480p for 4s.',
      },
      {
        id: 'atlascloud-us/bytedance-seedance-2.0',
        checkedAt: '2026-12-17',
        operation: 'text-to-video',
        resolution: '480p',
        duration: 4,
        expectedNotice: 'Live verification covered text-to-video at 480p for 4s.',
      },
      {
        id: 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.6',
        checkedAt: '2026-12-19',
        operation: 'text-to-video',
        resolution: '720p',
        duration: 4,
        expectedNotice: 'Live verification covered text-to-video at 720p for 4s.',
      },
      {
        id: 'fal-undisclosed/tripo-tripo-h3.5',
        checkedAt: '2026-12-25',
        operation: 'text-to-3d',
        resolution: '',
        expectedNotice: 'Live verification covered text-to-3d.',
      },
      {
        id: 'fal-undisclosed/tripo-tripo-h3.1',
        checkedAt: '2026-12-25',
        operation: 'text-to-3d',
        resolution: '',
        expectedNotice: 'Live verification covered text-to-3d.',
      },
      {
        id: 'fal-undisclosed/meshy-meshy-7.5',
        checkedAt: '2026-12-25',
        operation: 'text-to-3d',
        resolution: '',
        expectedNotice: 'Live verification covered text-to-3d.',
      },
      {
        id: 'fal-undisclosed/meshy-meshy-7-retexture',
        checkedAt: '2026-12-25',
        operation: '3d-retexture',
        resolution: '',
        expectedNotice: 'Live verification covered 3d-retexture.',
      },
      {
        id: 'fal-undisclosed/meshy-meshy-rigging',
        checkedAt: '2026-12-25',
        operation: '3d-rig',
        resolution: '',
        expectedNotice: 'Live verification covered 3d-rig.',
      },
      {
        id: 'fal-undisclosed/bytedance-seed3d-3.0',
        checkedAt: '2026-12-25',
        operation: 'image-to-3d',
        resolution: '',
        expectedNotice: 'Live verification covered image-to-3d.',
      },
      {
        id: 'replicate-undisclosed/tencent-hunyuan-3d-3.6',
        checkedAt: '2026-12-25',
        operation: 'text-to-3d',
        resolution: '',
        expectedNotice: 'Live verification covered text-to-3d.',
      },
      {
        id: 'fal-undisclosed/tencent-hunyuan-3d-3.1-pro',
        checkedAt: '2026-12-25',
        operation: 'text-to-3d',
        resolution: '',
        expectedNotice: 'Live verification covered text-to-3d.',
      },
      {
        id: 'fal-undisclosed/tencent-hunyuan-3d-3.1-rapid',
        checkedAt: '2026-12-25',
        operation: 'text-to-3d',
        resolution: '',
        expectedNotice: 'Live verification covered text-to-3d.',
      },
      {
        id: 'fal-undisclosed/hyper3d-rodin-2.5',
        checkedAt: '2026-12-25',
        operation: 'text-to-3d',
        resolution: '',
        expectedNotice: 'Live verification covered text-to-3d.',
      },
      {
        id: 'fal-undisclosed/hyper3d-rodin-2.5-fast',
        checkedAt: '2026-12-25',
        operation: 'text-to-3d',
        resolution: '',
        expectedNotice: 'Live verification covered text-to-3d.',
      },
      {
        id: 'byteplus-modelark-ap-southeast-1/hyper3d-rodin-2',
        checkedAt: '2026-12-25',
        operation: 'text-to-3d',
        resolution: '',
        expectedNotice: 'Live verification covered text-to-3d.',
      },
      {
        id: 'fal-undisclosed/hyper3d-rigging',
        checkedAt: '2026-12-25',
        operation: '3d-rig',
        resolution: '',
        expectedNotice: 'Live verification covered 3d-rig.',
      },
      {
        id: 'fal-undisclosed/microsoft-trellis-2',
        checkedAt: '2026-12-25',
        operation: 'image-to-3d',
        resolution: '512',
        expectedNotice: 'Live verification covered image-to-3d at 512.',
      },
      {
        id: 'fal-undisclosed/speridlabs-idol',
        checkedAt: '2026-12-25',
        operation: 'image-to-3d',
        resolution: '',
        expectedNotice: 'Live verification covered image-to-3d.',
      },
      {
        id: 'fal-undisclosed/speridlabs-idol-max',
        checkedAt: '2026-12-25',
        operation: 'image-to-3d',
        resolution: '',
        expectedNotice: 'Live verification covered image-to-3d.',
      },
      {
        id: 'google-undisclosed/google-genie-4',
        checkedAt: '2026-12-25',
        operation: 'world-session',
        resolution: '720p',
        expectedNotice: 'Live verification covered world-session at 720p.',
      },
      {
        id: 'fal-undisclosed/alibaba-abot-world-0',
        checkedAt: '2026-12-25',
        operation: 'world-session',
        resolution: '704p',
        expectedNotice: 'Live verification covered world-session at 704p.',
      },
      {
        id: 'fal-undisclosed/vast-eden-live-14b-game',
        checkedAt: '2026-12-25',
        operation: 'world-session',
        resolution: '480p',
        expectedNotice: 'Live verification covered world-session at 480p.',
      },
      {
        id: 'fal-undisclosed/vast-eden-live-5b-game',
        checkedAt: '2026-12-25',
        operation: 'world-session',
        resolution: '704p',
        expectedNotice: 'Live verification covered world-session at 704p.',
      },
      {
        id: 'fal-undisclosed/minimax-h3-max-director',
        checkedAt: '2026-12-25',
        operation: 'world-session',
        resolution: '768p',
        expectedNotice: 'Live verification covered world-session at 768p.',
      },
      {
        id: 'fal-undisclosed/minimax-h3-max-reference-director',
        checkedAt: '2026-12-25',
        operation: 'world-session',
        resolution: '480p',
        expectedNotice: 'Live verification covered world-session at 480p.',
      },
      {
        id: 'fal-undisclosed/robbyant-lingbot-world-2',
        checkedAt: '2026-12-25',
        operation: 'world-session',
        resolution: '960p',
        expectedNotice: 'Live verification covered world-session at 960p.',
      },
    ];

    for (const item of providerCoverage) {
      const route = catalog.routes.find((entry) => entry.id === item.id)!;
      if (route.status === 'retired') continue;
      expect(route.status).toBe('live-verified');
      expect(route.liveVerification).toEqual({
        checkedAt: item.checkedAt,
        operation: item.operation,
        resolution: item.resolution,
        ...(item.duration === undefined ? {} : { duration: item.duration }),
      });
      expect(route.source.note).not.toContain('not live-verified');
      expect(route.source.note).not.toContain('Live execution remains unverified');
      const req: GenerateInput =
        item.operation === 'text-to-image'
          ? {
              modelId: route.modelId,
              routeId: route.id,
              operation: 'text-to-image',
              ...(item.billing ? { billing: item.billing } : {}),
              input: {
                prompt: 'Test',
                resolution: item.resolution,
                ...(item.outputFormat ? { outputFormat: item.outputFormat } : {}),
              },
            }
          : item.operation === 'text-to-speech'
            ? {
                modelId: route.modelId,
                routeId: route.id,
                operation: 'text-to-speech',
                ...(item.billing ? { billing: item.billing } : {}),
                input: {
                  prompt: 'Test',
                  outputFormat: 'mp3',
                },
              }
            : item.operation === 'text-to-3d'
              ? {
                  modelId: route.modelId,
                  routeId: route.id,
                  operation: 'text-to-3d',
                  input: { prompt: 'Test', outputFormat: 'glb' },
                }
              : item.operation === 'image-to-3d'
                ? {
                    modelId: route.modelId,
                    routeId: route.id,
                    operation: 'image-to-3d',
                    input: {
                      outputFormat: 'glb',
                      ...(item.resolution ? { resolution: item.resolution } : {}),
                      references: [{ type: 'image', asset: { assetKey: 'inputs/test/ref.png' } }],
                    },
                  }
                : item.operation === '3d-retexture'
                  ? {
                      modelId: route.modelId,
                      routeId: route.id,
                      operation: '3d-retexture',
                      input: {
                        prompt: 'Brushed bronze',
                        outputFormat: 'glb',
                        sourceMesh: { assetKey: 'inputs/test/mesh.glb' },
                      },
                    }
                  : item.operation === '3d-rig'
                    ? {
                        modelId: route.modelId,
                        routeId: route.id,
                        operation: '3d-rig',
                        input: {
                          outputFormat: 'glb',
                          sourceMesh: { assetKey: 'inputs/test/char.glb' },
                        },
                      }
                    : item.operation === 'world-session'
                      ? {
                          modelId: route.modelId,
                          routeId: route.id,
                          operation: 'world-session',
                          input: {
                            prompt: 'Test world',
                            resolution: item.resolution,
                            maxDurationSeconds: 60,
                          },
                        }
                      : {
                          modelId: route.modelId,
                          routeId: route.id,
                          operation: 'text-to-video',
                          input: {
                            prompt: 'Test',
                            resolution: item.resolution,
                            duration: item.duration,
                          },
                        };
      const result = quote(req, { executableRouteIds: [route.id] });
      expect(result.candidates[0]!.notices).toContain(item.expectedNotice);
    }

    for (const unverifiedSibling of [
      'openai-undisclosed/openai-gpt-image-2.5-flare',
      'runway-undisclosed/kling-kling-4.0-flash',
      'google-undisclosed/google-nano-banana-2.1',
      'minimax-undisclosed/minimax-h3-image',
      'byteplus-modelark-ap-southeast-1/bytedance-seedream-5.5',
      'replicate-undisclosed/bytedance-seedance-2.5',
      'fal-undisclosed/fal-flux-3-max-video',
      'pika-undisclosed/google-nano-banana-2.1',
      'runway-undisclosed/tripo-tripo-h3.1',
      'fal-undisclosed/tencent-hunyuan-3d-3.6',
      'runway-undisclosed/tencent-hunyuan-3d-3.1-pro',
      'replicate-undisclosed/tencent-hunyuan-3d-3.1-pro',
      'fal-undisclosed/hyper3d-rodin-2',
      'replicate-undisclosed/hyper3d-rodin-2',
      'runway-undisclosed/microsoft-trellis-2',
    ]) {
      const route = catalog.routes.find((entry) => entry.id === unverifiedSibling)!;
      expect(route.status).toBe('documented');
      expect(route.liveVerification).toBeUndefined();
    }
  });

  it('quotes both H3 Max providers under one exact identity and accepts the legacy alias', () => {
    const canonical: GenerateInput = {
      modelId: 'minimax/h3-max',
      operation: 'text-to-video',
      input: { prompt: 'A red kite.', duration: 5, resolution: '768p' },
      billing: 'byok',
    };
    const options = {
      executableRouteIds: ['minimax-undisclosed/minimax-h3-max', 'fal-undisclosed/minimax-h3-max'],
    };
    const result = quote(canonical, options);
    expect(result.modelId).toBe('minimax/h3-max');
    expect(new Set(result.candidates.map((candidate) => candidate.providerId))).toEqual(
      new Set(['fal', 'minimax', 'runway', 'atlascloud']),
    );
    expect(
      result.candidates
        .filter((candidate) => candidate.executable)
        .map((candidate) => candidate.routeId)
        .sort(),
    ).toEqual(['fal-undisclosed/minimax-h3-max', 'minimax-undisclosed/minimax-h3-max']);
    expect(quote({ ...canonical, modelId: 'fal/h3-max' }, options)).toEqual(result);
    // Legacy RouteAlias resolves cleanly to the canonical unified route.
    const pinned = quote({ ...canonical, routeId: 'fal-undisclosed/fal-h3-max' }, options);
    expect(pinned.candidates).toHaveLength(1);
    expect(pinned.selectedRouteId).toBe('fal-undisclosed/minimax-h3-max');
    const fullHd = quote(
      { ...canonical, input: { ...canonical.input, resolution: '1080p' } },
      options,
    );
    expect(fullHd.candidates.find((candidate) => candidate.providerId === 'minimax')).toMatchObject(
      {
        executable: false,
        issues: expect.arrayContaining([
          expect.objectContaining({ code: 'unsupported_resolution' }),
        ]),
      },
    );
    expect(
      fullHd.candidates.find((candidate) => candidate.routeId === 'fal-undisclosed/minimax-h3-max')
        ?.executable,
    ).toBe(true);
    expect(fullHd.selectedRouteId).toBe('fal-undisclosed/minimax-h3-max');
  });
  it('keeps regional prices separate and refuses to imply execution without configuration', () => {
    const result = quote(input);
    expect(
      result.candidates.find((candidate) => candidate.endpointRegion === 'ap-southeast-1')
        ?.estimatedCostMicros,
    ).toBe(1_000_000);
    expect(
      result.candidates.find((candidate) => candidate.endpointRegion === 'eu-central-1')
        ?.estimatedCostMicros,
    ).toBe(825_130);
    expect(result.selectedRouteId).toBeNull();
  });
  it('pins every eligible candidate to the allowed regional deployment', () => {
    const result = quote(
      { ...input, routing: { endpointRegions: ['ap-southeast-1'] } },
      { executableRouteIds: catalog.routes.map((route) => route.id) },
    );
    expect(result.candidates).toHaveLength(1);
    expect(result.selectedRouteId).toBe('alibaba/ap-southeast-1/wan-3.0');
  });
  it('does not equate a Frankfurt endpoint with EU-only inference', () => {
    expect(() =>
      quote({
        ...input,
        routing: { endpointRegions: ['eu-central-1'], processingRegions: ['eu-central-1'] },
      }),
    ).toThrow('No route satisfies');
  });
  it('quotes a conservative combined input+output reservation for reference-video operations rather than a partial output-only price', () => {
    const result = quote({
      ...input,
      operation: 'reference-to-video',
      input: {
        ...input.input,
        references: [{ type: 'video', asset: { url: 'https://example.com/input.mp4' } }],
      },
    });
    const sg = result.candidates.find(
      (candidate) => candidate.routeId === 'alibaba/ap-southeast-1/wan-3.0',
    );
    // 10s output + up to 30s unmeasured reference video at $0.10/s = $4.00 (strictly above 10s output-only $1.00)
    expect(sg?.estimatedCostMicros).toBe(4_000_000);
    // Still not selected without configured executableRouteIds
    expect(result.selectedRouteId).toBeNull();
  });
  it('never selects an unknown-priced route as free even when configured with an active adapter', () => {
    const baseRoute = catalog.routes.find(
      (route) => route.id === 'pika-undisclosed/bytedance-seedance-2.5',
    )!;
    const configuredUnpricedRoute = {
      ...baseRoute,
      id: 'pika-undisclosed/synthetic-unpriced-seedance-2.5',
      upstreamModelId: 'synthetic-unpriced-seedance-2.5',
      adapter: 'pika' as const,
      rates: [],
    };
    const isolatedCatalog = {
      ...catalog,
      routes: [
        ...catalog.routes.filter((route) => route.modelId !== 'bytedance/seedance-2.5'),
        configuredUnpricedRoute,
      ],
    };
    const result = quote(
      {
        modelId: 'bytedance/seedance-2.5',
        operation: 'text-to-video',
        routeId: configuredUnpricedRoute.id,
        input: { prompt: 'A red kite', resolution: '720p', duration: 5 },
      },
      { executableRouteIds: [configuredUnpricedRoute.id], sourceCatalog: isolatedCatalog },
    );
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]!.estimatedCostMicros).toBeNull();
    expect(result.candidates[0]!.executable).toBe(false);
    expect(result.candidates[0]!.reason).toBe('Request price is not qualified; comparison only.');
    expect(result.selectedRouteId).toBeNull();
    // Assistants may send a cap of 0 without asking about the price. A person's own provider key is
    // no way around it, whether the price is known or not.
    const free = { input: { prompt: 'A red kite' }, maxCostMicros: 0 } as const;
    const unknown = quote(
      {
        ...free,
        modelId: 'bytedance/seedance-2.5',
        operation: 'text-to-video',
        routeId: configuredUnpricedRoute.id,
        billing: 'byok',
      },
      { executableRouteIds: [configuredUnpricedRoute.id], sourceCatalog: isolatedCatalog },
    );
    expect(unknown.selectedRouteId).toBeNull();
    const kling = 'kling-ap-southeast-1/kling-kling-image-4.0';
    for (const billing of ['managed', 'byok'] as const)
      expect(
        quote(
          { ...free, modelId: 'kling/kling-image-4.0', operation: 'text-to-image', billing },
          { executableRouteIds: [kling] },
        ).selectedRouteId,
        billing,
      ).toBeNull();
  });
  it('quotes the Singapore Seedream 5.0 Pro tariff for both text-to-image and image-edit (+input-image surcharge)', () => {
    const image: GenerateInput = {
      modelId: 'bytedance/seedream-5.0-pro',
      operation: 'text-to-image',
      input: { prompt: 'A red kite', resolution: '1K' },
    };
    const route = catalog.routes.find(
      (item) =>
        item.modelId === image.modelId && item.deploymentId === 'byteplus-modelark-ap-southeast-1',
    )!;
    const options = { executableRouteIds: [route.id] };
    expect(quote(image, options).selectedRouteId).toBe(route.id);
    expect(
      quote(image, options).candidates.find((item) => item.routeId === route.id)
        ?.estimatedCostMicros,
    ).toBe(45_000);
    expect(
      quote({ ...image, input: { ...image.input, resolution: '2K' } }, options).candidates.find(
        (item) => item.routeId === route.id,
      )?.estimatedCostMicros,
    ).toBe(90_000);
    const references = [
      { type: 'image' as const, asset: { url: 'https://example.com/photo.png' } },
    ];
    expect(() => quote({ ...image, input: { ...image.input, references } }, options)).toThrow(
      'references is not a supported argument',
    );
    const editQuote = quote(
      { ...image, operation: 'image-edit', input: { ...image.input, references } },
      options,
    );
    expect(editQuote.selectedRouteId).toBe(route.id);
    // $0.045 output + $0.003 per input image = $0.048 (never under-quoted as $0.045)
    expect(editQuote.reservationMicros).toBe(48_000);
  });
  it('rejects unsupported duration, model substitution and regional broadening', () => {
    expect(() => quote({ ...input, input: { ...input.input, duration: 31 } })).toThrow(
      'Duration is outside this model capability',
    );
    expect(() => quote({ ...input, routeId: 'alibaba/ap-southeast-1/wan-3.0-prime' })).toThrow(
      'does not serve this exact model',
    );
    expect(() =>
      quote({
        ...input,
        routeId: 'alibaba/ap-southeast-1/wan-3.0',
        routing: { endpointRegions: ['eu-central-1'] },
      }),
    ).toThrow('No route satisfies');
  });
  it('excludes over-budget routes from execution', () => {
    const result = quote(
      { ...input, maxCostMicros: 100 },
      { executableRouteIds: catalog.routes.map((route) => route.id) },
    );
    expect(result.selectedRouteId).toBeNull();
    expect(result.candidates.every((candidate) => !candidate.executable)).toBe(true);
  });
  it('does not invent performance observations for speed/reliability preference', () => {
    const result = quote(
      { ...input, routing: { preference: 'speed' } },
      { executableRouteIds: catalog.routes.map((route) => route.id) },
    );
    expect(result.selectedRouteId).toBeNull();
    expect(result.candidates.filter((candidate) => candidate.executable)).toHaveLength(0);
    expect(result.notices.join(' ')).toContain('observations');
  });
});
