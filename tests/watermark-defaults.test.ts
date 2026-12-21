import { describe, expect, it } from 'vitest';
import { catalog, generationProfiles } from '@media-router/catalog';
import type { GenerateInput } from '@media-router/contracts';
import {
  parseGenerationRequest,
  routeSupportsWatermark,
  validateRouteInput,
} from '@media-router/contracts/generation';
import { createDefaultAdapters } from '@media-router/engine';
import {
  computeControlRouteCompatibility,
  getPlaygroundFields,
} from '../apps/web/app/playground-fields';
import { initialPlaygroundRequest } from '../apps/web/app/playground-request';

describe('optional watermark defaults', () => {
  it('keeps schema, validation, route selection and Playground aligned with adapter fields', () => {
    const adapters = createDefaultAdapters({ env: {} });
    let supported = 0;
    for (const model of catalog.models) {
      const routes = catalog.routes.filter((r) => r.modelId === model.id && r.status !== 'retired');
      for (const profile of generationProfiles(model.id)) {
        const { operation } = profile;
        const offered = routes.filter((r) => r.operations.includes(operation));
        if (!offered.length) continue;
        const input: GenerateInput = { modelId: model.id, operation, input: {} };
        const ids = offered
          .filter((route) => {
            const deployment = catalog.deployments.find((d) => d.id === route.deploymentId)!;
            const adapter = adapters.find((a) => a.id === route.adapter);
            const supports = !!adapter
              ?.inputFields?.({ deployment, route, input })
              .includes('watermark');
            expect(routeSupportsWatermark(route, operation), route.id + ' ' + operation).toBe(
              supports,
            );
            const explicit = { ...input, input: { watermark: true } };
            expect(
              validateRouteInput(explicit, route).some((x) => x.field === 'input.watermark'),
              route.id + ' ' + operation,
            ).toBe(!supports);
            return supports;
          })
          .map((r) => r.id);
        supported += ids.length;
        const label = model.id + ' ' + operation;
        const properties = profile.inputSchema.properties as Record<string, { default?: boolean }>;
        expect(properties.watermark?.default, label).toBe(ids.length ? false : undefined);
        expect(profile.defaults.watermark, label).toBe(ids.length ? false : undefined);
        expect(profile.examples.request.input, label).not.toHaveProperty('watermark');
        expect(profile.examples.generate.input.input, label).not.toHaveProperty('watermark');
        const compat = computeControlRouteCompatibility({ modelId: model.id, operation, routes });
        expect(compat.byField.watermark?.supportedRouteIds ?? [], label).toEqual(ids);
        expect(
          initialPlaygroundRequest(model, routes, undefined, operation).input,
          label,
        ).not.toHaveProperty('watermark');
      }
    }
    expect(supported).toBeGreaterThan(0);
  }, 30000);
  it('keeps the optional field absent until opted in and hides it on an unsupported pin', () => {
    const modelId = 'bytedance/seedance-2.6';
    const operation = 'text-to-video';
    const request = parseGenerationRequest({
      modelId,
      operation,
      input: { prompt: 'A paper plane.' },
    });
    expect(request.input).not.toHaveProperty('watermark');
    for (const route of catalog.routes.filter(
      (r) => r.modelId === modelId && r.operations.includes(operation),
    )) {
      const support = route.adapter === 'byteplus' || route.adapter === 'pika';
      const wm = getPlaygroundFields(modelId, operation, route).find((f) => f.name === 'watermark');
      expect(wm?.schema.default).toBe(support ? false : undefined);
      expect(validateRouteInput(request, route).some((e) => e.field === 'input.watermark')).toBe(
        false,
      );
      for (const watermark of [false, true]) {
        expect(
          validateRouteInput({ ...request, input: { ...request.input, watermark } }, route).some(
            (e) => e.field === 'input.watermark',
          ),
        ).toBe(!support);
      }
    }
  });

  it('sends false by default and preserves explicit choices in the actual provider payloads', async () => {
    let body: Record<string, unknown> | undefined;
    const adapters = createDefaultAdapters({
      env: {
        ALIBABA_AP_SOUTHEAST_1_API_KEY: 'fixture',
        ALIBABA_AP_SOUTHEAST_1_ENDPOINT: 'https://fixture-workspace.example.invalid/api/v1/',
        BYTEPLUS_API_KEY: 'fixture',
        FAL_KEY: 'fixture',
        KLING_API_KEY: 'fixture',
        PIKA_API_KEY: 'fixture',
        REPLICATE_API_TOKEN: 'fixture',
        ATLASCLOUD_API_KEY: 'fixture',
      },
      fetch: async (_url, init) => {
        body = JSON.parse(String(init?.body));
        // Stop at the wire boundary. No model calls or external media.
        return Response.json({ error: { message: 'Synthetic rejection' } }, { status: 400 });
      },
      storeOutput: async () => {
        throw Error('unexpected output');
      },
    });
    const seen = new Set<string>();
    for (const route of catalog.routes) {
      const operation = route.operations.find(
        (op) => op.startsWith('text-') && routeSupportsWatermark(route, op),
      );
      if (!operation || route.status === 'retired') continue;
      const key = route.adapter + ' ' + route.modelId;
      if (seen.has(key)) continue;
      const deployment = catalog.deployments.find((d) => d.id === route.deploymentId)!;
      if (route.adapter === 'alibaba' && deployment.endpointRegion !== 'ap-southeast-1') continue;
      const adapter = adapters.find((a) => a.id === route.adapter)!;
      for (const watermark of [undefined, true, false]) {
        const input = parseGenerationRequest({
          modelId: route.modelId,
          operation,
          routeId: route.id,
          input: { prompt: 'A kite at noon.', ...(watermark === undefined ? {} : { watermark }) },
        });
        body = undefined;
        const ctx = {
          jobId: '00000000-0000-4000-8000-000000000001',
          workspaceId: 'test',
          route,
          deployment,
          input,
        };
        await expect(adapter.submit(ctx)).rejects.toThrow();
        const path =
          route.adapter === 'kling'
            ? 'options.watermark_info.enabled'
            : route.adapter === 'replicate'
              ? 'input.watermark'
              : route.adapter === 'alibaba'
                ? 'parameters.watermark'
                : route.modelId === 'minimax/h3'
                  ? 'aigc_watermark'
                  : 'watermark';
        expect(body, key).toHaveProperty(path, watermark ?? false);
      }
      seen.add(key);
    }
    expect(seen).toContain('byteplus bytedance/seedance-2.6');
    expect(seen).toContain('byteplus bytedance/seed-audio-1.5');
    expect(seen).toContain('alibaba qwen/image-2.1-turbo');
  }, 30000);
});
