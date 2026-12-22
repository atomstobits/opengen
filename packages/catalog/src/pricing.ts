import {
  withAudioOperationEvidence,
  canonicalModelId,
  resolveCatalogRoute,
  routeDurationsForOperation,
  routePricingSourceForOperation,
  routePublishedPricingForOperation,
  routeResolutionsForOperation,
  type Catalog,
  type Model,
  type Operation,
  type PricingQuery,
  type Rate,
  type Route,
  type RoutePricing,
  type RoutePricingOperationOverride,
  type RoutePublishedPricing,
  type Source,
} from '@media-router/contracts';
import { catalog as defaultCatalog } from './data';
import { expectedRateUnitsForModality } from './rate-units';
import { selectModelRoutes } from './route-order';

export { expectedRateUnitsForModality };

function filterPublishedPricing(
  published: RoutePublishedPricing | undefined,
  operation: Operation | undefined,
): RoutePublishedPricing | null {
  if (!published) return null;
  if (!operation || !published.outputRates) return published;
  const outputRates = published.outputRates.filter(
    (rate) => rate.operation === undefined || rate.operation === operation,
  );
  const { outputRates: _omitted, ...rest } = published;
  return outputRates.length > 0 ? { ...rest, outputRates } : rest;
}

function extractOperationPricing(
  route: Route,
): Partial<Record<Operation, RoutePricingOperationOverride>> | undefined {
  if (!route.operationCapabilities) return undefined;
  const overrides: Partial<Record<Operation, RoutePricingOperationOverride>> = {};
  let hasOverride = false;
  for (const operation of route.operations) {
    const cap = route.operationCapabilities[operation];
    if (!cap || (!cap.resolutions && !cap.durations && !cap.pricingSource && !cap.publishedPricing))
      continue;
    overrides[operation] = {
      ...(cap.resolutions ? { resolutions: [...cap.resolutions] } : {}),
      ...(cap.durations ? { durations: [...cap.durations] } : {}),
      ...(cap.pricingSource ? { pricingSource: cap.pricingSource } : {}),
      ...(cap.publishedPricing ? { publishedPricing: cap.publishedPricing } : {}),
    };
    hasOverride = true;
  }
  return hasOverride ? overrides : undefined;
}

/**
 * Canonical route pricing projection shared across REST (`GET /v1/pricing`),
 * local web fallback, MCP (`pricing.list`), CLI, and SDK.
 *
 * Every rate, published tariff, and source URL comes directly from `catalog.routes`
 * using the same operation-lens helpers as `/v1/routes`, `/v1/catalog`, and `/pricing`.
 */
export function listRoutePricing(
  query: PricingQuery = {},
  sourceCatalog: Catalog = defaultCatalog,
): RoutePricing[] {
  const canonicalModel = query.modelId ? canonicalModelId(query.modelId) : undefined;
  let effectiveOperation: Operation | undefined = query.operation;
  let candidates: Route[];

  if (query.routeId) {
    const resolved = resolveCatalogRoute(sourceCatalog, query.routeId);
    if (!resolved) return [];
    if (
      resolved.alias?.operation &&
      query.operation &&
      resolved.alias.operation !== query.operation
    ) {
      return [];
    }
    effectiveOperation = query.operation ?? resolved.alias?.operation;
    candidates = [resolved.route];
  } else if (canonicalModel) {
    candidates = selectModelRoutes(canonicalModel, sourceCatalog);
  } else {
    candidates = sourceCatalog.routes;
  }

  const modelsById = new Map(sourceCatalog.models.map((model) => [model.id, model]));
  const deploymentsById = new Map(
    sourceCatalog.deployments.map((deployment) => [deployment.id, deployment]),
  );
  const providersById = new Map(sourceCatalog.providers.map((provider) => [provider.id, provider]));

  const entries: RoutePricing[] = [];
  for (const route of candidates) {
    if (canonicalModel && route.modelId !== canonicalModel) continue;
    if (effectiveOperation && !route.operations.includes(effectiveOperation)) continue;

    const model = modelsById.get(route.modelId);
    const deployment = deploymentsById.get(route.deploymentId);
    const provider = deployment ? providersById.get(deployment.providerId) : undefined;
    if (!model || !deployment || !provider) continue;

    if (query.modality && model.modality !== query.modality) continue;
    if (query.providerId && deployment.providerId !== query.providerId) continue;
    if (query.endpointRegion && deployment.endpointRegion !== query.endpointRegion) continue;

    const evidence = withAudioOperationEvidence(route, effectiveOperation);
    const rates = effectiveOperation
      ? route.rates.filter(
          (rate) => rate.operation === undefined || rate.operation === effectiveOperation,
        )
      : route.rates;
    const publishedPricing = filterPublishedPricing(
      routePublishedPricingForOperation(route, effectiveOperation),
      effectiveOperation,
    );
    const pricingSource = routePricingSourceForOperation(route, effectiveOperation);
    const resolutions = effectiveOperation
      ? routeResolutionsForOperation(route, effectiveOperation)
      : route.resolutions;
    const durations = effectiveOperation
      ? routeDurationsForOperation(route, effectiveOperation)
      : route.durations;
    const operationPricing = effectiveOperation ? undefined : extractOperationPricing(route);

    entries.push({
      routeId: route.id,
      modelId: route.modelId,
      modelName: model.name,
      modality: model.modality,
      deploymentId: deployment.id,
      providerId: deployment.providerId,
      providerName: provider.name,
      official: model.authorProviderIds.includes(deployment.providerId),
      endpointRegion: deployment.endpointRegion,
      processingScope: deployment.scope,
      processingRegions: deployment.processingRegions,
      status: evidence.status,
      ...(evidence.liveVerification ? { liveVerification: evidence.liveVerification } : {}),
      ...(route.feature ? { feature: route.feature } : {}),
      operations: effectiveOperation ? [effectiveOperation] : [...route.operations],
      resolutions: [...resolutions],
      durations: [...durations],
      currency: 'USD',
      rates: [...rates],
      publishedPricing,
      pricingSource,
      ...(operationPricing ? { operationPricing } : {}),
    });
  }

  return entries;
}

function isValidDatedHttpsSource(source: Source): boolean {
  try {
    const url = new URL(source.url);
    if (url.protocol !== 'https:' || url.username || url.password) return false;
  } catch {
    return false;
  }
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(source.checkedAt) && Number.isFinite(Date.parse(source.checkedAt))
  );
}

function validatePublishedRatesBlock(
  published: RoutePublishedPricing,
  route: Route,
  expectedUnits: readonly Rate['unit'][],
  label: string,
  errors: string[],
  fixedOperation?: Operation,
): void {
  if (!isValidDatedHttpsSource(published.source)) {
    errors.push(`Invalid publishedPricing source evidence for ${label}`);
  }
  const { outputRates } = published;
  if (!outputRates?.length) return;
  const routeResolutions = new Set(route.resolutions.map((res) => res.toLowerCase()));
  const seen = new Map<string, number>();

  for (const rate of outputRates) {
    if (!Number.isSafeInteger(rate.usdMicros) || rate.usdMicros <= 0) {
      errors.push(`Non-positive published output rate for ${label}`);
      continue;
    }
    if (!expectedUnits.includes(rate.unit)) {
      errors.push(
        `Published output rate unit ${rate.unit} does not match modality unit ${expectedUnits.join('/')} for ${label}`,
      );
    }
    if (fixedOperation && rate.operation && rate.operation !== fixedOperation) {
      errors.push(
        `Operation pricing override for ${label} lists mismatched operation ${rate.operation}`,
      );
    }
    const effectiveOp = rate.operation ?? fixedOperation;
    if (rate.resolution) {
      const normalizedRes = rate.resolution.toLowerCase();
      if (!routeResolutions.has(normalizedRes)) {
        errors.push(
          `Published output rate resolution ${rate.resolution} is outside route resolutions for ${label}`,
        );
      } else if (effectiveOp && route.operations.includes(effectiveOp)) {
        const opResolutions = new Set(
          routeResolutionsForOperation(route, effectiveOp).map((res) => res.toLowerCase()),
        );
        if (!opResolutions.has(normalizedRes)) {
          errors.push(
            `Published output rate resolution ${rate.resolution} is outside ${effectiveOp} resolutions for ${label}`,
          );
        }
      }
    }
    const key = [
      effectiveOp ?? '*',
      rate.resolution.toLowerCase(),
      rate.unit,
      rate.quality ?? '*',
    ].join('|');
    const prior = seen.get(key);
    if (prior !== undefined && prior !== rate.usdMicros) {
      errors.push(`Conflicting duplicate published output rate (${key}) for ${label}`);
    } else {
      seen.set(key, rate.usdMicros);
    }
  }
}

function sameJsonValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * Enforces single-source pricing integrity across every route and alias in the catalog
 * so newly onboarded models cannot drift between `/v1/pricing`, `/v1/routes`,
 * `/v1/catalog`, `/v1/series`, MCP (`pricing.list` / `catalog_get`), CLI, SDK, and Web UI.
 */
export function validateCatalogPricing(sourceCatalog: Catalog = defaultCatalog): string[] {
  const errors: string[] = [];
  const modelsById = new Map(sourceCatalog.models.map((model) => [model.id, model]));
  const deploymentsById = new Map(
    sourceCatalog.deployments.map((deployment) => [deployment.id, deployment]),
  );
  const providersById = new Map(sourceCatalog.providers.map((provider) => [provider.id, provider]));

  for (const route of sourceCatalog.routes) {
    const model = modelsById.get(route.modelId);
    const deployment = deploymentsById.get(route.deploymentId);
    const provider = deployment ? providersById.get(deployment.providerId) : undefined;

    if (!isValidDatedHttpsSource(route.pricingSource)) {
      errors.push(`Invalid pricingSource evidence for ${route.id}`);
    }
    if (!model) continue;

    const expectedUnits = expectedRateUnitsForModality(model.modality);
    const routeResolutions = new Set(route.resolutions);
    const seenFixedRates = new Map<string, number>();

    for (const rate of route.rates) {
      if (!Number.isSafeInteger(rate.usdMicros) || rate.usdMicros <= 0) {
        errors.push(`Non-positive fixed rate for ${route.id}`);
        continue;
      }
      if (!expectedUnits.includes(rate.unit)) {
        errors.push(
          `Fixed rate unit ${rate.unit} does not match modality unit ${expectedUnits.join('/')} for ${route.id}`,
        );
      }
      if (rate.resolution) {
        if (!routeResolutions.has(rate.resolution)) {
          errors.push(
            `Fixed rate resolution ${rate.resolution} is outside route resolutions for ${route.id}`,
          );
        } else if (rate.operation && route.operations.includes(rate.operation)) {
          const opResolutions = new Set(routeResolutionsForOperation(route, rate.operation));
          if (!opResolutions.has(rate.resolution)) {
            errors.push(
              `Fixed rate resolution ${rate.resolution} is outside ${rate.operation} resolutions for ${route.id}`,
            );
          }
        }
      }
      const key = [rate.operation ?? '*', rate.resolution.toLowerCase(), rate.unit].join('|');
      const prior = seenFixedRates.get(key);
      if (prior !== undefined && prior !== rate.usdMicros) {
        errors.push(`Conflicting duplicate fixed rate (${key}) for ${route.id}`);
      } else {
        seenFixedRates.set(key, rate.usdMicros);
      }
    }

    if (route.publishedPricing) {
      validatePublishedRatesBlock(route.publishedPricing, route, expectedUnits, route.id, errors);
    }

    if (route.operationCapabilities) {
      for (const [operation, cap] of Object.entries(route.operationCapabilities)) {
        if (!cap) continue;
        const op = operation as Operation;
        if (cap.pricingSource && !isValidDatedHttpsSource(cap.pricingSource)) {
          errors.push(`Invalid operation pricingSource evidence for ${route.id} (${op})`);
        }
        if (cap.publishedPricing) {
          validatePublishedRatesBlock(
            cap.publishedPricing,
            route,
            expectedUnits,
            `${route.id} (${op})`,
            errors,
            op,
          );
        }
      }
    }

    // Ensure qualified fixed rates selected by admission (`getPublishedRate` precedence:
    // operation-specific first, generic fallback otherwise) never contradict exact
    // default-tier published outputRates.
    for (const op of route.operations) {
      const opPublished = routePublishedPricingForOperation(route, op);
      const opOutputRates = (opPublished?.outputRates ?? []).filter(
        (rate) =>
          (rate.operation === undefined || rate.operation === op) &&
          !rate.quality &&
          !rate.approximate,
      );
      for (const pub of opOutputRates) {
        const pubRes = pub.resolution.toLowerCase();
        const selectedFixed =
          route.rates.find(
            (rate) =>
              rate.unit === pub.unit &&
              rate.resolution.toLowerCase() === pubRes &&
              rate.operation === op,
          ) ??
          route.rates.find(
            (rate) =>
              rate.unit === pub.unit &&
              rate.resolution.toLowerCase() === pubRes &&
              rate.operation === undefined,
          );
        if (selectedFixed && selectedFixed.usdMicros !== pub.usdMicros) {
          errors.push(
            `Pricing mismatch between rates (${selectedFixed.usdMicros}) and publishedPricing.outputRates (${pub.usdMicros}) for ${route.id} (${op}, ${selectedFixed.resolution})`,
          );
        }
      }
    }

    // Verify canonical pricing projection matches route & operation lenses identically.
    if (deployment && provider) {
      const projected = listRoutePricing({ routeId: route.id }, sourceCatalog);
      if (
        projected.length !== 1 ||
        !sameJsonValue(projected[0]!.rates, route.rates) ||
        !sameJsonValue(projected[0]!.publishedPricing, route.publishedPricing ?? null) ||
        !sameJsonValue(projected[0]!.pricingSource, route.pricingSource)
      ) {
        errors.push(`Pricing API projection drifted from catalog route ${route.id}`);
      }
      for (const op of route.operations) {
        const opProjected = listRoutePricing({ routeId: route.id, operation: op }, sourceCatalog);
        if (
          opProjected.length !== 1 ||
          !sameJsonValue(
            opProjected[0]!.pricingSource,
            routePricingSourceForOperation(route, op),
          ) ||
          !sameJsonValue(opProjected[0]!.resolutions, routeResolutionsForOperation(route, op)) ||
          !sameJsonValue(opProjected[0]!.durations, routeDurationsForOperation(route, op))
        ) {
          errors.push(`Operation pricing projection drifted for ${route.id} (${op})`);
        }
      }
    }
  }

  for (const alias of sourceCatalog.routeAliases ?? []) {
    const aliasProjected = listRoutePricing({ routeId: alias.id }, sourceCatalog);
    const canonicalProjected = listRoutePricing(
      { routeId: alias.routeId, ...(alias.operation ? { operation: alias.operation } : {}) },
      sourceCatalog,
    );
    if (!sameJsonValue(aliasProjected, canonicalProjected)) {
      errors.push(`Route alias pricing projection drifted for ${alias.id} -> ${alias.routeId}`);
    }
  }

  return errors;
}
