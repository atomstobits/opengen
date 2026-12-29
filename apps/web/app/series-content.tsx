'use client';

import { useContext, useEffect, useState } from 'react';
import { selectModelRoutes } from '@media-router/catalog/route-order';
import { isRetired, operationLabel, sortOperations } from '@media-router/contracts/route-helpers';
import type { Catalog, Model, Operation } from '@media-router/contracts';
import { PlaygroundLink, useSeriesQuote } from './series-quote';
import styles from './series-quote.module.css';
import { ModelIcon, McpIcon } from './brand-icons';
import { CopyForAgentButton } from './agent-copy-button';
import { trackClientEvent } from './edition-analytics';
import { useHeaderSession } from './header-session';
import { SelectedVariantContext, useSelectedOperationParam } from './series-query-sync';
import {
  CopyButton,
  hasCompletionSamples,
  Icon,
  ProviderTable,
  useRouteMetrics,
  type LatencyPercentile,
} from './ui';
import { AudioCapabilities, LifecycleNotice } from './audio-capabilities';
import type { ReplacementLink } from './model-replacements';
import { playgroundHref } from './links';

export type VariantCapabilitySummary = {
  operations: string[];
  resolutions: string[];
  aspectRatios: string[];
  qualities: string[];
  duration?: string;
  audio?: string;
  meshFormat?: string;
  maxImageReferences?: number;
  session?: {
    minBillableSeconds: number;
    defaultMaxDurationSeconds: number;
    maxDurationSeconds: number;
    fps?: number;
    controls: string[];
  };
  countMaximum: number;
  promptMaximum?: number;
  arguments: string[];
  schemaHref: string;
};

function isNonCommercialLicense(license: string | undefined | null): boolean {
  return Boolean(license && /non-commercial|by-nc|research\s+only/i.test(license));
}

function formatSessionControl(control: string): string {
  switch (control) {
    case 'keyboard':
      return 'Keyboard (WASD)';
    case 'pointer':
      return 'Pointer';
    case 'prompt-steering':
      return 'Prompt steering';
    case 'camera':
      return 'Camera';
    case 'reset':
      return 'Reset';
    default:
      return control;
  }
}

export function SeriesProviders({
  catalog,
  models,
  capabilitiesByModel,
  agentPromptByModel,
  replacementsByModel,
}: {
  catalog: Catalog;
  models: Model[];
  capabilitiesByModel?: Record<string, VariantCapabilitySummary>;
  agentPromptByModel: Record<string, string>;
  replacementsByModel: Record<string, ReplacementLink[]>;
}) {
  const selectedVariant = useContext(SelectedVariantContext);
  const {
    seriesId,
    quote,
    starts,
    choose,
    modelId: selectedId,
    operation: selectedOperation,
  } = useSeriesQuote();
  const headerSession = useHeaderSession();
  const signedIn = Boolean(
    headerSession?.session?.authenticated && !headerSession?.checkingAuthority,
  );
  const metrics = useRouteMetrics();
  const operationParam = useSelectedOperationParam();
  const [filter, setFilter] = useState<Operation | 'all'>('all');
  useEffect(() => {
    setFilter(
      operationParam && catalog.routes.some((route) => route.operations.includes(operationParam))
        ? operationParam
        : 'all',
    );
  }, [operationParam, catalog]);
  const [sort, setSort] = useState<'official' | 'name' | 'latency'>('official');
  const operations = sortOperations(catalog.routes.flatMap((route) => route.operations));
  const [percentile, setPercentile] = useState<LatencyPercentile>('p50');
  const variants = models.map((model) => ({
    model,
    routes: selectModelRoutes(model.id, catalog),
  }));
  const observed = new Map(metrics.filter(hasCompletionSamples).map((m) => [m.routeId, m]));
  function visibleMetrics(operation: typeof filter) {
    return variants.flatMap(({ routes }) =>
      routes.flatMap((route) => {
        const sample = observed.get(route.id);
        return sample && (operation === 'all' || route.operations.includes(operation))
          ? [sample]
          : [];
      }),
    );
  }
  const samples = visibleMetrics(filter);
  const canRank = samples.some((m) => m[`${percentile}CompletionMs`] != null);
  const order = sort === 'latency' && !canRank ? 'official' : sort;
  // The top of the page has the notice then, and there is nothing left to compare.
  const allRetired = models.every(isRetired);
  return (
    <section className="series-providers" id="providers" aria-labelledby="providers-title">
      <div className="series-section-heading">
        <h2 id="providers-title">{allRetired ? 'Model details' : 'Provider pricing'}</h2>
        <div className={styles.filters}>
          {operations.length > 1 && (
            <select
              aria-label="Filter operations"
              value={filter}
              onChange={(e) => {
                const next = e.target.value as typeof filter;
                setFilter(next);
                if (
                  sort === 'latency' &&
                  !visibleMetrics(next).some((m) => m[`${percentile}CompletionMs`] != null)
                )
                  setSort('official');
              }}
            >
              <option value="all">All operations</option>
              {operations.map((op) => (
                <option key={op} value={op}>
                  {operationLabel(op)}
                </option>
              ))}
            </select>
          )}
          {samples.length > 0 && (
            <select
              aria-label="Completion percentile"
              value={percentile}
              onChange={(e) => {
                const next = e.target.value as LatencyPercentile;
                setPercentile(next);
                if (sort === 'latency' && !samples.some((m) => m[`${next}CompletionMs`] != null))
                  setSort('official');
              }}
            >
              {['p50', 'p75', 'p90', 'p95', 'p99'].map((p) => (
                <option key={p} value={p}>
                  {p.toUpperCase()}
                </option>
              ))}
            </select>
          )}
          {!allRetired && (
            <select
              aria-label="Provider order"
              value={order}
              onChange={(e) => setSort(e.target.value as typeof sort)}
            >
              <option value="official">Official first</option>
              <option value="name">Name A–Z</option>
              {canRank && <option value="latency">Fastest {percentile.toUpperCase()}</option>}
            </select>
          )}
        </div>
      </div>
      {!allRetired && (
        <p className="series-section-intro">
          Prices in USD. Savings compare published rates for the same variant, operation, and
          settings. Extra inputs can change the final cost.
        </p>
      )}
      <div className="variant-sections">
        {variants.map(({ model, routes }) => {
          const agentPrompt = agentPromptByModel[model.id];
          const retired = isRetired(model);
          const sample = quote?.model.id === model.id ? quote : starts.get(model.id);
          const available =
            filter === 'all' || routes.some((route) => route.operations.includes(filter));
          const requested =
            model.id === selectedId &&
            selectedOperation &&
            routes.some((route) => route.operations.includes(selectedOperation))
              ? selectedOperation
              : undefined;
          const operation =
            filter !== 'all' && available ? filter : (requested ?? sample?.model.operation);
          const providerCount = new Set(
            routes.map((r) => catalog.deployments.find((d) => d.id === r.deploymentId)?.providerId),
          ).size;
          const label = model.name;
          const tryLabel = (
            <>
              <span className={styles.tryMark}>
                <ModelIcon modelId={model.id} size={15} />
              </span>
              Try {label}
            </>
          );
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
                  <div className={styles.heading}>
                    <h3>
                      <ModelIcon modelId={model.id} size={22} inline />
                      {label}
                    </h3>
                    {!retired && (
                      <span>
                        {providerCount} {providerCount === 1 ? 'provider' : 'providers'}
                      </span>
                    )}
                  </div>
                  <div className="variant-api-id">
                    <code>{model.id}</code>
                    <CopyButton text={model.id} label="Copy model ID" />
                  </div>
                </div>
                <div className="variant-section-actions">
                  {!retired && (
                    <a
                      className={styles.secondary}
                      href="#connect"
                      onClick={() => {
                        choose(model.id, operation);
                        trackClientEvent('series_cta_clicked', {
                          cta: 'jump_connect',
                          surface: 'variant_header',
                          series_id: seriesId ?? model.id,
                          model_id: model.id,
                          signed_in: signedIn,
                        });
                      }}
                    >
                      <McpIcon size={15} />
                      MCP &amp; API
                    </a>
                  )}
                  {routes.length > 0 &&
                    available &&
                    (sample && operation === sample.model.operation ? (
                      <PlaygroundLink quote={sample} surface="variant_header" cta="try_model">
                        {tryLabel}
                      </PlaygroundLink>
                    ) : (
                      <a
                        className={styles.primary}
                        href={playgroundHref(model.id, undefined, operation)}
                        rel="nofollow"
                        onClick={() =>
                          trackClientEvent('series_cta_clicked', {
                            cta: 'try_model',
                            surface: 'variant_header',
                            series_id: seriesId ?? model.id,
                            model_id: model.id,
                            signed_in: signedIn,
                          })
                        }
                      >
                        {tryLabel} <Icon name="arrow" size={14} />
                      </a>
                    ))}
                </div>
              </div>
              <p className="variant-description">{model.description}</p>
              {!allRetired && (
                <LifecycleNotice model={model} replacements={replacementsByModel[model.id] ?? []} />
              )}
              <AudioCapabilities
                model={model}
                operations={routes
                  .filter((r) => r.status !== 'retired')
                  .flatMap((r) => r.operations)}
              />
              {retired ? null : available ? (
                <ProviderTable
                  key={filter}
                  model={model}
                  routes={routes}
                  catalog={catalog}
                  metrics={metrics}
                  percentile={percentile}
                  feature={filter}
                  order={order}
                  tryHref={(routeId, operation) => playgroundHref(model.id, routeId, operation)}
                />
              ) : (
                <p>
                  No matching providers.{' '}
                  <button className={styles.reset} onClick={() => setFilter('all')}>
                    Show all operations
                  </button>
                </p>
              )}
              <div className="variant-facts">
                <div className="variant-attribution">
                  <span className="provider-icon-tile small" aria-hidden="true">
                    <ModelIcon modelId={model.id} size={14} />
                  </span>
                  <span>By {model.creator}</span>
                  <span className="official-tag" title="Original author of this exact variant">
                    Official
                  </span>
                  {selectedVariant === model.id && (
                    <span className="selected-variant-label">SELECTED</span>
                  )}
                </div>
                {!retired && (
                  <CopyForAgentButton variant="table" modelId={model.id} prompt={agentPrompt} />
                )}
                <span className={model.openness === 'open-weights' ? 'weight-tag' : 'hosting-tag'}>
                  {model.openness === 'open-weights' ? 'Open weights' : 'Hosted model'}
                </span>
                {isNonCommercialLicense(model.license) && (
                  <span
                    data-testid="research-only-license-badge"
                    title={model.license}
                    style={{
                      color: 'var(--warning)',
                      background: 'color-mix(in srgb, var(--warning) 12%, transparent)',
                      border: '1px solid color-mix(in srgb, var(--warning) 42%, transparent)',
                      borderRadius: '4px',
                      padding: '3px 7px',
                      fontFamily: 'var(--mono)',
                      fontSize: '12px',
                      fontWeight: 600,
                      letterSpacing: '0.05em',
                      textTransform: 'uppercase',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    Research-only
                  </span>
                )}
                {!retired && (
                  <span>
                    {routes.length} {routes.length === 1 ? 'provider route' : 'provider routes'}
                  </span>
                )}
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
                  specs.session
                    ? `up to ${specs.session.maxDurationSeconds}s${specs.session.fps ? ` @ ${specs.session.fps} fps` : ''}`
                    : null,
                  specs.meshFormat ? '.glb' : null,
                  specs.maxImageReferences && specs.maxImageReferences > 1
                    ? `up to ${specs.maxImageReferences} views`
                    : null,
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
                      {specs.session && (
                        <div>
                          <dt>Session duration</dt>
                          <dd>
                            Min {specs.session.minBillableSeconds}s · default{' '}
                            {specs.session.defaultMaxDurationSeconds}s · max{' '}
                            {specs.session.maxDurationSeconds}s
                          </dd>
                        </div>
                      )}
                      {specs.session?.fps && (
                        <div>
                          <dt>Frame rate</dt>
                          <dd>{specs.session.fps} fps</dd>
                        </div>
                      )}
                      {specs.session && specs.session.controls.length > 0 && (
                        <div>
                          <dt>Interactive controls</dt>
                          <dd>{specs.session.controls.map(formatSessionControl).join(', ')}</dd>
                        </div>
                      )}
                      {specs.meshFormat && (
                        <div>
                          <dt>Output format</dt>
                          <dd>{specs.meshFormat}</dd>
                        </div>
                      )}
                      {specs.maxImageReferences && (
                        <div>
                          <dt>Reference images</dt>
                          <dd>
                            {specs.maxImageReferences === 1
                              ? 'Up to 1 reference image'
                              : `Up to ${specs.maxImageReferences} multi-view images`}
                          </dd>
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
                          <a href={specs.schemaHref} rel="nofollow">
                            Inspect model schema ↗
                          </a>
                        </dd>
                      </div>
                    </dl>
                  </details>
                );
              })()}
            </section>
          );
        })}
      </div>
      {!allRetired && (
        <p className="series-observation-note">
          Endpoint region does not establish inference residency. Success rate describes generation
          outcomes, not uptime. Measurements reflect this installation’s observed jobs across
          settings. A dash beside a supported resolution indicates unavailable unit pricing.
        </p>
      )}
    </section>
  );
}
