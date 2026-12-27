import {
  canonicalModelId,
  isRetired,
  type Model,
  type ModelProvider,
  type ModelSeries,
} from '@media-router/contracts';
import { catalog } from './data';
import { selectModelRoutes } from './route-order';
import { companies, modelProviders, modelSeries } from './series-meta';

export { companies, modelProviders, modelSeries };

export function getModelProvider(id: string): ModelProvider | undefined {
  return modelProviders.find((provider) => provider.id === id);
}
/** @deprecated Use getModelProvider. */
export const getCompany = getModelProvider;

export function getSeries(id: string): ModelSeries | undefined {
  return modelSeries.find((series) => series.id === id);
}

export function getSeriesForModel(modelId: string): ModelSeries | undefined {
  modelId = canonicalModelId(modelId);
  return modelSeries.find((series) => series.modelIds.includes(modelId));
}

/**
 * What every list and count shows. A retired model leaves the lists, but it keeps its page and its
 * place in `catalog.models`, where old jobs, links and saved routing policies look it up.
 */
export const listedModels = (): Model[] => catalog.models.filter((model) => !isRetired(model));

/** A series stays listed while one of its models does. */
export function isListedSeries(series: ModelSeries): boolean {
  return catalog.models.some((model) => series.modelIds.includes(model.id) && !isRetired(model));
}
export const listedSeries = (): ModelSeries[] => modelSeries.filter(isListedSeries);

/** Parent provider pages include their explicitly registered creator brands. */
export function getModelProviderSeries(providerId: string): ModelSeries[] {
  if (!getModelProvider(providerId)) return [];
  return modelSeries.filter((series) => {
    let provider = getModelProvider(series.providerId);
    const visited = new Set<string>();
    while (provider && !visited.has(provider.id)) {
      if (provider.id === providerId) return true;
      visited.add(provider.id);
      provider = provider.parentProviderId
        ? getModelProvider(provider.parentProviderId)
        : undefined;
    }
    return false;
  });
}
/** @deprecated Use getModelProviderSeries. */
export const getCompanySeries = getModelProviderSeries;

export function getModelProviderModels(providerId: string): Model[] {
  const ids = new Set(getModelProviderSeries(providerId).flatMap((series) => series.modelIds));
  return catalog.models.filter((model) => ids.has(model.id));
}
/** @deprecated Use getModelProviderModels. */
export const getCompanyModels = getModelProviderModels;

/** One public series projection, shared by REST and MCP discovery. */
export function getSeriesDetail(id: string) {
  const series = getSeries(id);
  if (!series) return undefined;
  const modelIds = new Set(series.modelIds);
  const models = catalog.models.filter((model) => modelIds.has(model.id));
  const routes = models
    .flatMap((model) => selectModelRoutes(model.id, catalog))
    .filter((route) => route.status !== 'retired');
  const deploymentIds = [...new Set(routes.map((route) => route.deploymentId))];
  const deployments = deploymentIds.flatMap((deploymentId) => {
    const deployment = catalog.deployments.find((item) => item.id === deploymentId);
    return deployment ? [deployment] : [];
  });
  const providerIds = [...new Set(deployments.map((deployment) => deployment.providerId))];
  const modelProvider = getModelProvider(series.providerId)!;
  return {
    series,
    modelProvider,
    /** @deprecated Use modelProvider. */
    company: modelProvider,
    models,
    routes,
    deployments,
    providers: providerIds.flatMap((providerId) => {
      const provider = catalog.providers.find((item) => item.id === providerId);
      return provider ? [provider] : [];
    }),
  };
}

export function getModelProviderDetail(id: string) {
  const provider = getModelProvider(id);
  return provider
    ? {
        provider,
        /** @deprecated Use provider. */
        company: provider,
        series: getModelProviderSeries(id),
        models: getModelProviderModels(id),
      }
    : undefined;
}
/** @deprecated Use getModelProviderDetail. */
export const getCompanyDetail = getModelProviderDetail;

export function seriesHref(modelId: string): string | undefined {
  modelId = canonicalModelId(modelId);
  const series = getSeriesForModel(modelId);
  if (!series) return undefined;
  // Single-model series have no variant ambiguity, so link straight to the
  // canonical series path instead of a redundant `?variant=` query string.
  if (series.modelIds.length === 1) return `/${series.id}`;
  // Multi-variant series: bare series URLs choose the lowest estimate. A model
  // link pins the exact canonical ID so variant links stay specific.
  return `/${series.id}?variant=${encodeURIComponent(modelId)}`;
}

export function validateSeriesCatalog(): string[] {
  const errors: string[] = [];
  const providerIds = new Set<string>();
  for (const provider of modelProviders) {
    if (providerIds.has(provider.id)) errors.push(`Duplicate provider ID ${provider.id}`);
    providerIds.add(provider.id);
    if (!/^[a-z0-9-]+$/.test(provider.id)) errors.push(`Invalid provider slug ${provider.id}`);
    if (!provider.website.startsWith('https://'))
      errors.push(`Missing provider website for ${provider.id}`);
    if (provider.parentCompanyId !== provider.parentProviderId)
      errors.push(`Mismatched deprecated parentCompanyId for ${provider.id}`);
  }
  for (const provider of modelProviders) {
    let current: ModelProvider | undefined = provider;
    const visited = new Set<string>();
    while (current) {
      if (visited.has(current.id)) {
        errors.push(`Provider parent cycle at ${provider.id}`);
        break;
      }
      visited.add(current.id);
      if (!current.parentProviderId) break;
      const parent = getModelProvider(current.parentProviderId);
      if (!parent) {
        errors.push(`Unknown parent provider for ${current.id}`);
        break;
      }
      current = parent;
    }
  }
  const seriesIds = new Set<string>();
  const membership = new Map<string, string>();
  for (const series of modelSeries) {
    if (seriesIds.has(series.id)) errors.push(`Duplicate series ID ${series.id}`);
    seriesIds.add(series.id);
    if (!getModelProvider(series.providerId)) errors.push(`Unknown provider for ${series.id}`);
    if (series.companyId !== series.providerId)
      errors.push(`Mismatched deprecated companyId for ${series.id}`);
    if (!series.id.startsWith(`${series.providerId}/`) || series.id.split('/').length !== 2)
      errors.push(`Series slug does not match its provider: ${series.id}`);
    if (!series.modelIds.length) errors.push(`Empty series ${series.id}`);
    for (const modelId of series.modelIds) {
      if (!catalog.models.some((model) => model.id === modelId))
        errors.push(`Unknown model ${modelId} in ${series.id}`);
      if (membership.has(modelId)) errors.push(`Model ${modelId} belongs to multiple series`);
      membership.set(modelId, series.id);
    }
  }
  for (const model of catalog.models) {
    if (!membership.has(model.id)) errors.push(`Model ${model.id} has no public series`);
  }
  return errors;
}
