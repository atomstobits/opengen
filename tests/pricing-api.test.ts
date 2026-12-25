import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  catalog,
  getPublishedRate,
  listRoutePricing,
  modelSeries,
  validateCatalog,
  validateCatalogPricing,
} from '@media-router/catalog';
import {
  operationTargets,
  routeDurationsForOperation,
  routePricingSourceForOperation,
  routePublishedPricingForOperation,
  routeResolutionsForOperation,
  type Catalog,
  type Operation,
  type Route,
  type RoutePricing,
} from '@media-router/contracts';
import { OpenGen } from '@media-router/sdk';
import { runCommand } from '../apps/cli/src/index';
import { buildApp } from '../apps/server/src/app';
import { openApiDocument } from '../apps/server/src/openapi';
import { localCatalog } from '../apps/web/app/native-gateway';
import { webEdition } from '@opengen/web-edition';
import { registeredBackendPath } from '../apps/web/app/registered-http';
import {
  formatRouteUnitPrice,
  resolveDisplayedRouteRate,
} from '../apps/web/app/route-pricing-comparison';

const apps: Awaited<ReturnType<typeof buildApp>>[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

const spec = openApiDocument(true);
function compile(schema: Record<string, unknown>) {
  const ajv = new Ajv2020({ strict: false });
  addFormats(ajv);
  return ajv.compile({ ...schema, components: spec.components });
}

async function createApp() {
  const app = await buildApp();
  apps.push(app);
  return app;
}

function assertRouteMatchesPricingEntry(route: Route, entry: RoutePricing) {
  expect(entry.routeId).toBe(route.id);
  expect(entry.modelId).toBe(route.modelId);
  expect(entry.deploymentId).toBe(route.deploymentId);
  expect(entry.status).toBe(route.status);
  expect(entry.currency).toBe('USD');
  expect(entry.operations).toEqual(route.operations);
  expect(entry.rates).toEqual(route.rates);
  expect(entry.publishedPricing).toEqual(route.publishedPricing ?? null);
  expect(entry.pricingSource).toEqual(route.pricingSource);
  expect(entry.pricingSource.url.startsWith('https://')).toBe(true);
  expect(entry.resolutions).toEqual(route.resolutions);
  expect(entry.durations).toEqual(route.durations);
}

describe('GET /v1/pricing consistency across all APIs and MCP tools', () => {
  it('validates every catalog route pricing entry against the OpenAPI 3.1 schema and keeps /v1/pricing, /v1/routes, /v1/catalog, admission rates, and web UI consistent for every model', async () => {
    expect(validateCatalog()).toEqual([]);
    expect(validateCatalogPricing()).toEqual([]);

    const app = await createApp();
    const pricingRes = await app.inject({ url: '/v1/pricing' });
    expect(pricingRes.statusCode).toBe(200);
    const pricingBody = pricingRes.json() as { data: RoutePricing[] };
    const validateList = compile(
      (
        spec.paths['/v1/pricing']!.get as {
          responses: {
            '200': { content: { 'application/json': { schema: Record<string, unknown> } } };
          };
        }
      ).responses['200'].content['application/json'].schema,
    );
    expect(validateList(pricingBody), JSON.stringify(validateList.errors)).toBe(true);

    const routesBody = (await app.inject({ url: '/v1/routes' })).json() as { data: Route[] };
    const catalogBody = (await app.inject({ url: '/v1/catalog' })).json() as typeof catalog;
    expect(pricingBody.data).toHaveLength(routesBody.data.length);
    expect(pricingBody.data.map((entry) => entry.routeId)).toEqual(
      routesBody.data.map((route) => route.id),
    );
    expect(pricingBody.data.map((entry) => entry.routeId)).toEqual(
      catalogBody.routes.map((route) => route.id),
    );

    const modelsById = new Map(catalogBody.models.map((model) => [model.id, model]));
    const deploymentsById = new Map(catalogBody.deployments.map((d) => [d.id, d]));
    const pricingByRouteId = new Map(pricingBody.data.map((entry) => [entry.routeId, entry]));

    for (let i = 0; i < routesBody.data.length; i++) {
      const route = routesBody.data[i]!;
      const entry = pricingBody.data[i]!;
      const model = modelsById.get(route.modelId)!;
      const deployment = deploymentsById.get(route.deploymentId)!;

      assertRouteMatchesPricingEntry(route, entry);
      expect(entry.modelName).toBe(model.name);
      expect(entry.modality).toBe(model.modality);
      expect(entry.providerId).toBe(deployment.providerId);
      expect(entry.official).toBe(model.authorProviderIds.includes(deployment.providerId));
      expect(entry.endpointRegion).toBe(deployment.endpointRegion);
      expect(entry.processingScope).toBe(deployment.scope);
      expect(entry.processingRegions).toEqual(deployment.processingRegions);

      // Every operation of every route keeps exact parity across /v1/pricing, internal
      // admission rate lookup (`getPublishedRate`), and web UI pricing display.
      for (const operation of route.operations) {
        const opEntries = listRoutePricing({ routeId: route.id, operation });
        expect(opEntries).toHaveLength(1);
        const opPricing = opEntries[0]!;
        expect(opPricing.pricingSource).toEqual(routePricingSourceForOperation(route, operation));
        expect(opPricing.resolutions).toEqual(routeResolutionsForOperation(route, operation));
        expect(opPricing.durations).toEqual(routeDurationsForOperation(route, operation));
        expect(opPricing.operationPricing).toBeUndefined();
        const expectedPublished = routePublishedPricingForOperation(route, operation);
        if (expectedPublished) {
          expect(opPricing.publishedPricing?.summary).toBe(expectedPublished.summary);
          expect(opPricing.publishedPricing?.source).toEqual(expectedPublished.source);
        } else {
          expect(opPricing.publishedPricing).toBeNull();
        }
        for (const resolution of opPricing.resolutions) {
          const admissionRate = getPublishedRate(route, operation, resolution);
          if (admissionRate) {
            expect(opPricing.rates).toContainEqual(admissionRate);
          }
          const displayed = resolveDisplayedRouteRate(route, resolution, model.modality, operation);
          if (displayed) {
            if (displayed.qualified) {
              expect(opPricing.rates).toContainEqual(displayed.rate);
            } else {
              expect(opPricing.publishedPricing?.outputRates).toContainEqual(displayed.rate);
            }
          }
        }
      }
    }

    // Verify every route alias resolves to identical narrowed pricing.
    for (const alias of catalog.routeAliases ?? []) {
      const aliasPricing = listRoutePricing({ routeId: alias.id });
      const canonicalPricing = listRoutePricing({
        routeId: alias.routeId,
        ...(alias.operation ? { operation: alias.operation } : {}),
      });
      expect(aliasPricing).toEqual(canonicalPricing);
    }

    // Verify web /pricing page highlights never diverge from /v1/pricing when the hosted pricing page is enabled.
    if (webEdition.buildPricingCatalogSummary) {
      const routesById = new Map(routesBody.data.map((route) => [route.id, route]));
      const webPricingSummary = webEdition.buildPricingCatalogSummary(catalog);
      for (const highlight of [
        ...webPricingSummary.liveVerifiedHighlights,
        ...webPricingSummary.documentedHighlights,
      ]) {
        const entry = pricingByRouteId.get(highlight.routeId);
        const route = routesById.get(highlight.routeId)!;
        const model = modelsById.get(route.modelId)!;
        expect(
          entry,
          `Highlight route ${highlight.routeId} missing from /v1/pricing`,
        ).toBeDefined();
        const allowedSourceUrls = new Set([
          entry!.pricingSource.url,
          ...(entry!.publishedPricing ? [entry!.publishedPricing.source.url] : []),
          ...Object.values(entry!.operationPricing ?? {}).flatMap((override) => [
            ...(override?.pricingSource ? [override.pricingSource.url] : []),
            ...(override?.publishedPricing ? [override.publishedPricing.source.url] : []),
          ]),
        ]);
        expect(allowedSourceUrls.has(highlight.sourceUrl)).toBe(true);

        const operation = route.liveVerification?.operation ?? route.operations[0];
        let resolution = route.liveVerification?.resolution ?? route.resolutions[0] ?? '';
        let resolved = resolveDisplayedRouteRate(route, resolution, model.modality, operation);
        if (!resolved && !route.liveVerification) {
          for (const candidateRes of route.resolutions) {
            const attempt = resolveDisplayedRouteRate(
              route,
              candidateRes,
              model.modality,
              operation,
            );
            if (attempt) {
              resolution = candidateRes;
              resolved = attempt;
              break;
            }
          }
        }
        const expectedAvailable = resolved !== null && resolved.rate.usdMicros > 0;
        const expectedLabel = expectedAvailable
          ? formatRouteUnitPrice(
              resolved!.rate.usdMicros,
              resolved!.rate.unit,
              resolved!.approximate,
            )
          : 'Price unavailable';
        expect(highlight.priceAvailable).toBe(expectedAvailable);
        expect(highlight.priceLabel).toBe(expectedLabel);
      }
    }
  });

  it('enforces identical pricing across REST, localCatalog fallback, MCP resources/get_model, SDK, and CLI for every model, series, filter, and alias', async () => {
    const app = await createApp();
    await app.listen({ host: '127.0.0.1', port: 0 });
    const baseUrl = app.listeningOrigin;

    const restAll = (await app.inject({ url: '/v1/pricing' })).json() as { data: RoutePricing[] };
    const pricingByRouteId = new Map(restAll.data.map((entry) => [entry.routeId, entry]));

    // Full-catalog parity across REST, localCatalog fallback, SDK, CLI, and MCP `opengen://pricing`.
    const localAll = await localCatalog(new Request('https://opengen.example/v1/pricing'))!.json();
    expect(localAll).toEqual(restAll);

    const restRoutesAll = (await app.inject({ url: '/v1/routes' })).json() as { data: Route[] };
    expect(restRoutesAll.data).toHaveLength(restAll.data.length);
    for (const route of restRoutesAll.data) {
      assertRouteMatchesPricingEntry(route, pricingByRouteId.get(route.id)!);
    }

    const restCatalogAll = (await app.inject({ url: '/v1/catalog' })).json() as typeof catalog;
    expect(restCatalogAll.routes).toHaveLength(restAll.data.length);
    for (const route of restCatalogAll.routes) {
      assertRouteMatchesPricingEntry(route, pricingByRouteId.get(route.id)!);
    }

    const sdk = new OpenGen({ baseUrl });
    expect(await sdk.pricing()).toEqual(restAll.data);
    expect(await runCommand(['pricing'], { client: sdk })).toEqual(restAll.data);

    const mcpClient = new Client({ name: 'pricing-api-test', version: '1.0.0' });
    await mcpClient.connect(new StreamableHTTPClientTransport(new URL('/mcp', baseUrl)));
    try {
      // MCP Resource `opengen://pricing` matches REST `/v1/pricing` across ALL catalog routes.
      const mcpPricingResource = await mcpClient.readResource({ uri: 'opengen://pricing' });
      const mcpPricingAll = JSON.parse(
        (mcpPricingResource.contents[0] as { text: string }).text,
      ) as { data: RoutePricing[] };
      expect(mcpPricingAll).toEqual(restAll);

      // Every model currently in or added to `catalog.models` matches across REST, localCatalog,
      // and MCP `get_model`.
      for (const model of catalog.models) {
        const encodedModel = encodeURIComponent(model.id);
        const restModelPricing = (
          await app.inject({ url: `/v1/pricing?modelId=${encodedModel}` })
        ).json() as { data: RoutePricing[] };
        const localModelPricing = (await localCatalog(
          new Request(`https://opengen.example/v1/pricing?modelId=${encodedModel}`),
        )!.json()) as { data: RoutePricing[] };
        const restModelRoutes = (
          await app.inject({ url: `/v1/routes?modelId=${encodedModel}` })
        ).json() as { data: Route[] };

        expect(localModelPricing).toEqual(restModelPricing);
        expect(restModelPricing.data.map((entry) => entry.routeId)).toEqual(
          restModelRoutes.data.map((route) => route.id),
        );

        const mcpModelGet = JSON.parse(
          (
            (
              await mcpClient.callTool({
                name: 'get_model',
                arguments: { id: model.id, detail: 'full' },
              })
            ).content as { text: string }[]
          )[0]!.text,
        ) as { routes: Route[]; pricing: RoutePricing[] };
        const mcpRoutesForModel = mcpModelGet.routes.filter((route) => route.modelId === model.id);
        expect(mcpRoutesForModel.map((route) => route.id)).toEqual(
          restModelPricing.data.map((entry) => entry.routeId),
        );
        const mcpPricingForModel = mcpModelGet.pricing.filter((p) => p.modelId === model.id);
        expect(mcpPricingForModel).toEqual(restModelPricing.data);
        for (let i = 0; i < mcpRoutesForModel.length; i++) {
          assertRouteMatchesPricingEntry(mcpRoutesForModel[i]!, restModelPricing.data[i]!);
        }
      }

      // Every series currently in or added to `modelSeries` matches across MCP `get_model`
      // and the canonical route pricing table.
      for (const series of modelSeries) {
        const mcpSeriesGet = JSON.parse(
          (
            (
              await mcpClient.callTool({
                name: 'get_model',
                arguments: { id: series.id, detail: 'full' },
              })
            ).content as { text: string }[]
          )[0]!.text,
        ) as { routes: Route[]; pricing: RoutePricing[] };
        expect(mcpSeriesGet.routes.length).toBeGreaterThan(0);
        for (const route of mcpSeriesGet.routes) {
          assertRouteMatchesPricingEntry(route, pricingByRouteId.get(route.id)!);
        }
        expect(mcpSeriesGet.pricing.map((entry) => entry.routeId)).toEqual(
          mcpSeriesGet.routes.map((route) => route.id),
        );
      }

      // Filtered queries, aliases, SDK, CLI, and MCP `get_model(id, operation)` match identically.
      const queries = [
        '?modelId=bytedance%2Fseedream-5.0-pro&operation=text-to-image',
        '?modelId=fal%2Fh3-max&operation=text-to-video',
        '?modelId=bytedance%2Fseedance-2.5&operation=image-to-video',
        '?providerId=fal&modality=image',
        '?endpointRegion=ap-southeast-1&modality=video',
        '?routeId=fal-undisclosed%2Fbytedance%2Fseedream%2Fv5.5%2Ftext-to-image',
        '?modality=3d',
        '?modality=world',
        '?operation=text-to-3d',
        '?operation=image-to-3d',
        '?operation=3d-retexture',
        '?operation=3d-rig',
        '?operation=world-session',
        '?providerId=fal&modality=3d',
        '?providerId=fal&modality=world',
      ];
      for (const qs of queries) {
        const restRes = await app.inject({ url: `/v1/pricing${qs}` });
        expect(restRes.statusCode).toBe(200);
        const restPayload = restRes.json() as { data: RoutePricing[] };
        expect(restPayload.data.length, `expected matching routes for ${qs}`).toBeGreaterThan(0);
        const localRes = localCatalog(new Request(`https://opengen.example/v1/pricing${qs}`));
        expect(localRes?.status).toBe(200);
        expect(await localRes!.json()).toEqual(restPayload);
      }

      const aliasPricing = (
        await app.inject({ url: '/v1/pricing?modelId=fal%2Fh3-max&operation=text-to-video' })
      ).json() as { data: RoutePricing[] };
      const canonicalPricing = (
        await app.inject({ url: '/v1/pricing?modelId=minimax%2Fh3-max&operation=text-to-video' })
      ).json() as { data: RoutePricing[] };
      expect(aliasPricing).toEqual(canonicalPricing);

      // Legacy route alias with conflicting operation returns empty data rather than misapplying pricing.
      const conflictingAlias = (
        await app.inject({
          url: '/v1/pricing?routeId=fal-undisclosed%2Fbytedance%2Fseedance-2.5%2Fimage-to-video&operation=text-to-video',
        })
      ).json() as { data: RoutePricing[] };
      expect(conflictingAlias.data).toEqual([]);

      const filteredInput = {
        modelId: 'bytedance/seedream-5.0-pro',
        operation: 'text-to-image' as Operation,
      };
      const restFiltered = (
        await app.inject({
          url: '/v1/pricing?modelId=bytedance%2Fseedream-5.0-pro&operation=text-to-image',
        })
      ).json() as { data: RoutePricing[] };
      expect(await sdk.pricing(filteredInput)).toEqual(restFiltered.data);
      expect(
        await runCommand(
          ['pricing', '--model', filteredInput.modelId, '--operation', filteredInput.operation],
          { client: sdk },
        ),
      ).toEqual(restFiltered.data);
      const mcpFiltered = JSON.parse(
        (
          (
            await mcpClient.callTool({
              name: 'get_model',
              arguments: {
                id: filteredInput.modelId,
                operation: filteredInput.operation,
                detail: 'full',
              },
            })
          ).content as { text: string }[]
        )[0]!.text,
      ) as { pricing: RoutePricing[] };
      expect(mcpFiltered.pricing).toEqual(restFiltered.data);
    } finally {
      await mcpClient.close();
    }
  });

  it('rejects inconsistent pricing in future onboarded models via validateCatalogPricing', () => {
    const baseRoute = structuredClone(
      catalog.routes.find(
        (route) =>
          route.modelId === 'bytedance/seedream-5.0-pro' &&
          route.deploymentId === 'fal-undisclosed',
      )!,
    );
    const baseModel = structuredClone(
      catalog.models.find((model) => model.id === baseRoute.modelId)!,
    );
    const baseDeployment = structuredClone(
      catalog.deployments.find((deployment) => deployment.id === baseRoute.deploymentId)!,
    );
    const baseProvider = structuredClone(
      catalog.providers.find((provider) => provider.id === baseDeployment.providerId)!,
    );

    const makeCatalog = (mutate: (route: Route) => void): Catalog => {
      const route = structuredClone(baseRoute);
      mutate(route);
      return {
        providers: [baseProvider],
        deployments: [baseDeployment],
        models: [baseModel],
        routes: [route],
      };
    };

    expect(validateCatalogPricing(makeCatalog(() => {}))).toEqual([]);

    // 1. Unknown/free prices must never be encoded as usdMicros: 0.
    expect(
      validateCatalogPricing(
        makeCatalog((route) => {
          route.rates = [{ resolution: '1K', unit: 'image', usdMicros: 0 }];
        }),
      ).some((err) => err.includes('Non-positive fixed rate')),
    ).toBe(true);

    // 2. Modality-unit mismatch (e.g. output-second on an image model).
    expect(
      validateCatalogPricing(
        makeCatalog((route) => {
          route.rates = [{ resolution: '1K', unit: 'output-second', usdMicros: 35_000 }];
        }),
      ).some((err) => err.includes('does not match modality unit image')),
    ).toBe(true);

    // 3. Contradiction between fixed `rates` and exact default-tier `publishedPricing.outputRates`.
    expect(
      validateCatalogPricing(
        makeCatalog((route) => {
          route.rates = [{ resolution: '2K', unit: 'image', usdMicros: 35_000 }];
          route.publishedPricing = {
            summary: '$0.045 / image',
            source: { url: 'https://example.com/pricing', checkedAt: '2026-11-30' },
            conditions: ['List price.'],
            outputRates: [{ resolution: '2K', unit: 'image', usdMicros: 45_000 }],
          };
        }),
      ).some((err) => err.includes('Pricing mismatch between rates')),
    ).toBe(true);

    // 4. Duplicate conflicting fixed rates for the same (operation, resolution, unit).
    expect(
      validateCatalogPricing(
        makeCatalog((route) => {
          route.rates = [
            { resolution: '2K', unit: 'image', usdMicros: 35_000 },
            { resolution: '2K', unit: 'image', usdMicros: 40_000 },
          ];
        }),
      ).some((err) => err.includes('Conflicting duplicate fixed rate')),
    ).toBe(true);

    // 5. Rate referencing a resolution the route does not declare.
    expect(
      validateCatalogPricing(
        makeCatalog((route) => {
          route.rates = [{ resolution: '8K', unit: 'image', usdMicros: 90_000 }];
        }),
      ).some((err) => err.includes('outside route resolutions')),
    ).toBe(true);

    // 6. Operation override advertising outputRates for a different operation.
    expect(
      validateCatalogPricing(
        makeCatalog((route) => {
          route.operationCapabilities = {
            'text-to-image': {
              publishedPricing: {
                summary: '$0.035 / image',
                source: { url: 'https://example.com/pricing', checkedAt: '2026-11-30' },
                conditions: ['List price.'],
                outputRates: [
                  {
                    operation: 'image-edit',
                    resolution: '2K',
                    unit: 'image',
                    usdMicros: 35_000,
                  },
                ],
              },
            },
          };
        }),
      ).some((err) => err.includes('lists mismatched operation image-edit')),
    ).toBe(true);

    // 7. Malformed or credential-bearing pricingSource.
    expect(
      validateCatalogPricing(
        makeCatalog((route) => {
          route.pricingSource = {
            url: 'https://user:private@example.com/pricing',
            checkedAt: '2026-11-30',
          };
        }),
      ).some((err) => err.includes('Invalid pricingSource evidence')),
    ).toBe(true);

    // 8. Non-HTTPS publishedPricing.source even when outputRates is omitted.
    expect(
      validateCatalogPricing(
        makeCatalog((route) => {
          route.publishedPricing = {
            summary: '$0.035 / image',
            source: { url: 'http://example.com/pricing', checkedAt: '2026-11-30' },
            conditions: ['List price.'],
          };
        }),
      ).some((err) => err.includes('Invalid publishedPricing source evidence')),
    ).toBe(true);

    // 9. Case-mismatched fixed-rate resolution spelling rejected because admission matches exactly.
    expect(
      validateCatalogPricing(
        makeCatalog((route) => {
          route.rates = [{ resolution: '2k', unit: 'image', usdMicros: 35_000 }];
        }),
      ).some((err) => err.includes('Fixed rate resolution 2k is outside route resolutions')),
    ).toBe(true);

    // 10. Operation-specific fixed rate shadows generic fallback rate without false mismatch.
    expect(
      validateCatalogPricing(
        makeCatalog((route) => {
          route.operations = ['text-to-image', 'image-edit'];
          route.rates = [
            { resolution: '2K', unit: 'image', usdMicros: 35_000 },
            { operation: 'image-edit', resolution: '2K', unit: 'image', usdMicros: 45_000 },
          ];
          route.publishedPricing = {
            summary: '$0.035 / image; $0.045 / edit',
            source: { url: 'https://example.com/pricing', checkedAt: '2026-11-30' },
            conditions: ['List price.'],
            outputRates: [
              { operation: 'text-to-image', resolution: '2K', unit: 'image', usdMicros: 35_000 },
              { operation: 'image-edit', resolution: '2K', unit: 'image', usdMicros: 45_000 },
            ],
          };
        }),
      ),
    ).toEqual([]);

    // 11. Modality-unit mismatch for 3D (`model`) and world (`session-second`) routes.
    const tripoRoute = structuredClone(
      catalog.routes.find((route) => route.modelId === 'tripo/tripo-h3.5')!,
    );
    const tripoModel = structuredClone(
      catalog.models.find((model) => model.id === tripoRoute.modelId)!,
    );
    const tripoDep = structuredClone(
      catalog.deployments.find((dep) => dep.id === tripoRoute.deploymentId)!,
    );
    const tripoProv = structuredClone(
      catalog.providers.find((prov) => prov.id === tripoDep.providerId)!,
    );
    expect(
      validateCatalogPricing({
        providers: [tripoProv],
        deployments: [tripoDep],
        models: [tripoModel],
        routes: [
          {
            ...tripoRoute,
            rates: [{ resolution: '', unit: 'image', usdMicros: 200_000 }],
          },
        ],
      }).some((err) => err.includes('does not match modality unit model')),
    ).toBe(true);

    const worldRoute = structuredClone(
      catalog.routes.find((route) => route.modelId === 'google/genie-4')!,
    );
    const worldModel = structuredClone(
      catalog.models.find((model) => model.id === worldRoute.modelId)!,
    );
    const worldDep = structuredClone(
      catalog.deployments.find((dep) => dep.id === worldRoute.deploymentId)!,
    );
    const worldProv = structuredClone(
      catalog.providers.find((prov) => prov.id === worldDep.providerId)!,
    );
    expect(
      validateCatalogPricing({
        providers: [worldProv],
        deployments: [worldDep],
        models: [worldModel],
        routes: [
          {
            ...worldRoute,
            rates: [{ resolution: '720p', unit: 'output-second', usdMicros: 15_000 }],
          },
        ],
      }).some((err) => err.includes('does not match modality unit session-second')),
    ).toBe(true);
  });

  it('rejects invalid pricing query parameters identically on REST and local fallback', async () => {
    const app = await createApp();
    for (const badQs of [
      '?unknown=1',
      '?operation=not-an-operation',
      '?modality=hologram',
      '?modelId=',
      '?modelId=a&modelId=b',
    ]) {
      expect((await app.inject({ url: `/v1/pricing${badQs}` })).statusCode).toBe(400);
      expect(localCatalog(new Request(`https://opengen.example/v1/pricing${badQs}`))?.status).toBe(
        400,
      );
    }
  });

  it('removes all public quote endpoints from REST, OpenAPI, operations registry, and web proxy allowlist', async () => {
    const app = await createApp();
    expect((await app.inject({ url: '/v1/operations' })).statusCode).toBe(404);
    expect(operationTargets['pricing.list']).toEqual({ method: 'GET', path: '/v1/pricing' });
    expect(
      Object.entries(operationTargets).some(
        ([id, target]) => id.includes('quote') || target.path.includes('quote'),
      ),
    ).toBe(false);
    const fullSpec = openApiDocument({ billing: true, surface: 'all' });
    expect(Object.keys(spec.paths).some((path) => path.includes('quote'))).toBe(false);
    expect(Object.keys(fullSpec.paths).some((path) => path.includes('quote'))).toBe(false);
    expect(Object.keys(fullSpec.paths)).not.toContain('/v1/comparisons/{id}/approve');
    expect(registeredBackendPath('/v1/pricing', 'GET')).toBe(true);
    expect(registeredBackendPath('/v1/comparisons', 'POST')).toBe(true);
    expect(registeredBackendPath('/v1/comparisons/lookup', 'GET')).toBe(true);
    expect(registeredBackendPath('/v1/quotes', 'POST')).toBe(false);
    expect(registeredBackendPath('/v1/quotes/batch', 'POST')).toBe(false);
    expect(registeredBackendPath('/v1/comparisons/quote', 'POST')).toBe(false);
    expect(
      registeredBackendPath('/v1/comparisons/00000000-0000-4000-8000-000000000001/approve', 'POST'),
    ).toBe(false);
  });
});
