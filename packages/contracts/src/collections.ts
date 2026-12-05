import type { GenerationProfile } from './generation-types';
import type { Model, ModelSeries, Route } from './index';

export interface CatalogCollectionSummary {
  slug: string;
  name: string;
  description: string;
  /** Explicit factual membership criteria derived from real catalog capabilities (zero subjective rankings). */
  criteria: string;
  modalities: Model['modality'][];
  modelCount: number;
  modelIds: string[];
}

export interface CatalogCollectionDetail extends CatalogCollectionSummary {
  models: Array<Model & { generationProfiles?: GenerationProfile[] }>;
  series: ModelSeries[];
  routes: Route[];
}
