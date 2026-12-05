'use client';

import { useMemo, useState } from 'react';
import { selectModelRoutes } from '@media-router/catalog/route-order';
import type { Catalog, Model } from '@media-router/contracts';
import { ProviderIcon } from './brand-icons';
import { CopyForAgentButton } from './agent-copy-button';
import { useSelectedVariantParam } from './series-query-sync';
import {
  CopyButton,
  hasCompletionSamples,
  Icon,
  PercentileControl,
  ProviderTable,
  useRouteMetrics,
  type LatencyPercentile,
} from './ui';
import { playgroundHref } from './links';

export type VariantCapabilitySummary = {
  operations: string[];
  resolutions: string[];
  aspectRatios: string[];
  qualities: string[];
  duration?: string;
  audio?: string;
  countMaximum: number;
  promptMaximum?: number;
  arguments: string[];
  schemaHref: string;
};

export function SeriesProviders({
  catalog,
  models,
  selectedVariant: initialSelectedVariant,
  capabilitiesByModel,
  agentPromptByModel,
}: {
  catalog: Catalog;
  models: Model[];
  selectedVariant?: string;
  capabilitiesByModel?: Record<string, VariantCapabilitySummary>;
  agentPromptByModel: Record<string, string>;
}) {
  const validModelIds = useMemo(() => models.map((model) => model.id), [models]);
  const selectedVariant = useSelectedVariantParam(validModelIds, initialSelectedVariant);
  const metrics = useRouteMetrics();
  const [percentile, setPercentile] = useState<LatencyPercentile>('p50');
  const variants = models.map((model) => ({
    model,
    routes: selectModelRoutes(model.id, catalog),
  }));
  const routeIds = new Set(variants.flatMap(({ routes }) => routes.map((route) => route.id)));
  const showCompletionControl = metrics.some(
    (observation) => routeIds.has(observation.routeId) && hasCompletionSamples(observation),
  );
  return (
    <section className="series-providers" id="providers" aria-labelledby="providers-title">
      <div className="series-section-heading">
        <div>
          <span className="eyebrow">COMPARE SERVING ROUTES</span>
          <h2 id="providers-title">Providers &amp; variants</h2>
        </div>
        {showCompletionControl && <PercentileControl value={percentile} onChange={setPercentile} />}
      </div>
      <p className="series-section-intro">
        Every variant, regional deployment and feature-specific route is listed separately. Choose
        an exact variant when generating; provider routing never substitutes another variant.
      </p>
      <div className="variant-sections">
        {variants.map(({ model, routes }) => {
          const agentPrompt = agentPromptByModel[model.id];
          return (
            <section
              key={model.id}
              className={`variant-section ${selectedVariant === model.id ? 'variant-highlighted' : ''}`}
              id={`variant-${model.id.replaceAll('/', '-')}`}
              data-testid="series-variant"
              data-model-id={model.id}
              data-media={model.modality}
              aria-label={`${model.name} providers`}
            >
              <div className="variant-section-heading">
                <div>
                  <div className="variant-attribution">
                    <span className="provider-icon-tile small" aria-hidden="true">
                      <ProviderIcon
                        providerId={model.id.split('/')[0] ?? ''}
                        fallback={model.creator.slice(0, 1)}
                        size={14}
                      />
                    </span>
                    <span>VARIANT BY {model.creator}</span>
                    <span className="official-tag" title="Original author of this exact variant">
                      Official
                    </span>
                    {selectedVariant === model.id && (
                      <span className="selected-variant-label">SELECTED</span>
                    )}
                  </div>
                  <h2>{model.name}</h2>
                  <div className="variant-api-id">
                    <code>{model.id}</code>
                    <CopyButton text={model.id} label="Copy model ID" />
                  </div>
                </div>
                <div className="variant-section-actions">
                  <CopyForAgentButton variant="banner" modelId={model.id} prompt={agentPrompt} />
                  <a className="button button-outline" href={playgroundHref(model.id)}>
                    Try this variant <Icon name="arrow" size={14} />
                  </a>
                </div>
              </div>
              <p className="variant-description">{model.description}</p>
              <div className="variant-facts">
                <span className={model.openness === 'open-weights' ? 'weight-tag' : 'hosting-tag'}>
                  {model.openness === 'open-weights' ? 'Open weights' : 'Hosted model'}
                </span>
                <span>
                  {routes.length} {routes.length === 1 ? 'provider route' : 'provider routes'}
                </span>
                <a href={model.source.url} target="_blank" rel="noreferrer">
                  Original variant ↗
                </a>
              </div>
              {(() => {
                const specs = capabilitiesByModel?.[model.id];
                if (!specs) return null;
                const summaryParts = [
                  specs.operations.join(', '),
                  specs.resolutions.length ? specs.resolutions.join(' / ') : null,
                  specs.duration ?? null,
                  specs.countMaximum > 1 ? `up to ${specs.countMaximum} outputs` : null,
                ].filter(Boolean);
                return (
                  <details className="variant-specs" data-testid="variant-specs">
                    <summary>
                      <strong>API inputs &amp; limits</strong>
                      <span>{summaryParts.join(' · ')}</span>
                    </summary>
                    <dl className="variant-specs-list">
                      <div>
                        <dt>Operations</dt>
                        <dd>{specs.operations.join(', ')}</dd>
                      </div>
                      {specs.resolutions.length > 0 && (
                        <div>
                          <dt>Resolutions</dt>
                          <dd>{specs.resolutions.join(', ')}</dd>
                        </div>
                      )}
                      {specs.aspectRatios.length > 0 && (
                        <div>
                          <dt>Aspect ratios ({specs.aspectRatios.length})</dt>
                          <dd>{specs.aspectRatios.join(', ')}</dd>
                        </div>
                      )}
                      {specs.qualities.length > 0 && (
                        <div>
                          <dt>Quality</dt>
                          <dd>{specs.qualities.join(', ')}</dd>
                        </div>
                      )}
                      {specs.duration && (
                        <div>
                          <dt>Duration</dt>
                          <dd>{specs.duration}</dd>
                        </div>
                      )}
                      {specs.audio && (
                        <div>
                          <dt>Audio</dt>
                          <dd>{specs.audio}</dd>
                        </div>
                      )}
                      {specs.countMaximum > 1 && (
                        <div>
                          <dt>Max outputs</dt>
                          <dd>Up to {specs.countMaximum} per request</dd>
                        </div>
                      )}
                      {specs.promptMaximum && (
                        <div>
                          <dt>Prompt limit</dt>
                          <dd>Up to {specs.promptMaximum.toLocaleString()} characters</dd>
                        </div>
                      )}
                      {specs.arguments.length > 0 && (
                        <div>
                          <dt>Arguments</dt>
                          <dd>
                            <code>{specs.arguments.join(', ')}</code>
                          </dd>
                        </div>
                      )}
                      <div>
                        <dt>JSON Schema</dt>
                        <dd>
                          <a href={specs.schemaHref}>Inspect model schema ↗</a>
                        </dd>
                      </div>
                    </dl>
                  </details>
                );
              })()}
              <ProviderTable
                model={model}
                routes={routes}
                catalog={catalog}
                metrics={metrics}
                percentile={percentile}
                tryHref={(routeId, operation) => playgroundHref(model.id, routeId, operation)}
              />
            </section>
          );
        })}
      </div>
      <p className="series-observation-note">
        Endpoint region does not establish inference residency. Success rate describes generation
        outcomes, not uptime. Measurements reflect this installation’s observed jobs across
        settings. A dash beside a supported resolution indicates unavailable unit pricing.
      </p>
    </section>
  );
}
