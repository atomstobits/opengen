'use client';

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { operationLabel } from '@media-router/contracts/route-helpers';
import type { Operation } from '@media-router/contracts';
import { ProviderIcon, McpIcon } from './brand-icons';
import { Icon, CopyButton } from './ui';
import { useSelectedVariantParam, useSelectedOperationParam } from './series-query-sync';
import { playgroundHref } from './links';
import { writePlaygroundPrefill } from './playground-prefill';
import { Field, ModelSelect } from './price-controls';
import { priceRequest } from './price-request';
import { usePublicOrigin } from './public-origin';
import { formatRouteUnitPrice } from './route-pricing-comparison';
import {
  cheapest,
  quoteLabel,
  requestFor,
  savings,
  seriesEstimates,
  settingsLabel,
  unitLabel,
  type Estimate,
  type Saving,
} from './series-estimates';
import type { HomeModel, HomeRate } from './home-price-data';
import styles from './series-quote.module.css';

type SeriesState = ReturnType<typeof seriesEstimates> & {
  models: HomeModel[];
  modelId: string;
  operation?: Operation;
  quote?: Estimate;
  choose: (modelId: string, operation?: Operation, quote?: Estimate) => void;
  compare: (saving: Saving) => void;
};
const SeriesContext = createContext<SeriesState | null>(null);
export function useSeriesQuote() {
  const value = useContext(SeriesContext);
  if (!value) throw new Error('Missing series pricing context');
  return value;
}

export function SeriesPricing({
  models,
  ids,
  children,
}: {
  models: HomeModel[];
  ids: readonly string[];
  children: ReactNode;
}) {
  const prices = useMemo(() => seriesEstimates(models), [models]);
  const defaultId = prices.lowest?.model.id ?? ids[0]!;
  const queryId = useSelectedVariantParam(ids);
  const queryOperation = useSelectedOperationParam();
  const [selection, setSelection] = useState<{
    modelId: string;
    operation?: Operation;
    quote?: Estimate;
  }>({ modelId: defaultId });
  const [diff, setDiff] = useState<Saving>();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    setSelection({ modelId: queryId ?? defaultId, operation: queryOperation });
  }, [queryId, queryOperation, defaultId]);
  useEffect(() => {
    if (diff) dialog.current?.showModal();
  }, [diff]);
  const quote = selection.quote ?? prices.starts.get(selection.modelId);
  function choose(modelId: string, operation?: Operation, next?: Estimate) {
    setSelection({
      modelId,
      operation,
      quote: next ?? (quote?.model.id === modelId ? quote : undefined),
    });
  }
  function apply(d: Saving) {
    const cost = d.preset.quotes.find(([i]) => d.model.rates[i] === d.low)?.[1];
    if (!cost) return;
    choose(d.model.id, d.model.operation, { model: d.model, rate: d.low, preset: d.preset, cost });
    dialog.current?.close();
    document.getElementById('estimate')?.scrollIntoView({ block: 'center' });
  }
  return (
    <SeriesContext.Provider
      value={{ ...prices, models, ...selection, quote, choose, compare: setDiff }}
    >
      {children}
      <dialog
        ref={dialog}
        aria-labelledby="rate-comparison"
        className={styles.dialog}
        onClose={() => setDiff(undefined)}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        {diff && (
          <div>
            <div className={styles.row}>
              <h2 id="rate-comparison">{diff.model.name} rates</h2>
              <button
                type="button"
                aria-label="Close comparison"
                onClick={() => dialog.current?.close()}
              >
                <Icon name="close" />
              </button>
            </div>
            <p>
              <strong>{diff.percent}% lower list rate</strong> ·{' '}
              {operationLabel(diff.model.operation)} · {settingsLabel(diff.preset)}
            </p>
            {[diff.low, diff.high].map((rate) => (
              <a
                className={styles.source}
                key={rate.id}
                href={rate.source}
                target="_blank"
                rel="noreferrer"
              >
                <ProviderIcon providerId={rate.provider} />
                <span>
                  {rate.label} <Icon name="external" size={12} />
                  <small>Checked {rate.checked}</small>
                </span>
                <b>{unitPrice(rate, diff)}</b>
              </a>
            ))}
            <p>
              These are published prices for the same variant and settings. Final charges can vary
              with usage. {diff.listOnly && 'The lower price is listed for comparison only.'}
            </p>
            {!diff.listOnly && (
              <button className={styles.primary} onClick={() => apply(diff)}>
                Estimate with {diff.low.label} <Icon name="arrow" size={16} />
              </button>
            )}
          </div>
        )}
      </dialog>
    </SeriesContext.Provider>
  );
}

function unitPrice(rate: HomeRate, diff: Saving) {
  return formatRouteUnitPrice(rate.list!, diff.model.unit, rate.approximate);
}
function savingTitle(d: Saving) {
  return (
    [d.low, d.high].map((r) => r.label + ' ' + unitPrice(r, d)).join(' vs ') +
    ' · ' +
    settingsLabel(d.preset)
  );
}
function savingLabel(d: Saving) {
  return (
    '↓ ' +
    d.percent +
    '%' +
    (d.listOnly ? ' · list only' : d.preset.resolution ? ' at ' + d.preset.resolution : '')
  );
}

export function SeriesHighlights({ fallback }: { fallback?: string }) {
  const { lowest, biggest, compare, choose } = useSeriesQuote();
  if (!lowest)
    return (
      <div className={styles.highlights}>
        {fallback ? 'From ' + fallback : 'See provider pricing'}
      </div>
    );
  const { model, preset, rate } = lowest;
  return (
    <div className={styles.highlights} data-testid="series-hero-price">
      <a href="#estimate" onClick={() => choose(model.id, model.operation, lowest)}>
        <span>
          From <b>{quoteLabel(lowest)}</b> per {unitLabel(model)}
        </span>
        <small>
          {model.name} · {settingsLabel(preset)} · {rate.label}
        </small>
      </a>
      {biggest && (
        <button
          aria-haspopup="dialog"
          title={savingTitle(biggest)}
          onClick={() => compare(biggest)}
        >
          <span>
            Save up to <b>{biggest.percent}%</b> <span aria-hidden="true">ⓘ</span>
          </span>
          <small>
            {biggest.model.name} · {biggest.preset.resolution && biggest.preset.resolution + ' · '}
            {biggest.low.label} vs {biggest.high.label}
          </small>
        </button>
      )}
    </div>
  );
}

export function VariantLink({
  id,
  name,
  active,
  onClick,
}: {
  id: string;
  name: string;
  active: boolean;
  onClick: () => void;
}) {
  const { starts, discounts, choose, compare } = useSeriesQuote();
  const start = starts.get(id),
    d = discounts.get(id);
  return (
    <div className={styles.variant} data-active={active}>
      <a
        href={'#variant-' + id.replaceAll('/', '-')}
        aria-current={active ? 'location' : undefined}
        onClick={(e) => {
          if (e.metaKey || e.altKey || e.ctrlKey || e.shiftKey) return;
          choose(id, start?.model.operation, start);
          onClick();
        }}
      >
        <ProviderIcon providerId={id.split('/')[0]!} size={17} />
        <strong>{name.replace(/^MiniMax (?=H3)/, '')}</strong>
        <b>{start ? quoteLabel(start) : '—'}</b>
        <small>{start ? settingsLabel(start.preset) : 'See details'}</small>
      </a>
      {d && (
        <button
          className={styles.badge}
          title={savingTitle(d)}
          aria-haspopup="dialog"
          aria-label={
            'Compare ' + name + ' list rates, ' + d.percent + '% lower, ' + savingTitle(d)
          }
          onClick={() => compare(d)}
        >
          {savingLabel(d)}
        </button>
      )}
    </div>
  );
}

export function PlaygroundLink({ quote, children }: { quote: Estimate; children: ReactNode }) {
  const { modelId, operation, routeId, input } = requestFor(quote);
  return (
    <a
      className={styles.primary}
      href={playgroundHref(modelId, routeId, operation)}
      onClick={() =>
        writePlaygroundPrefill({
          modelId,
          operation,
          prompt: input.prompt,
          settings: {
            routeId,
            resolution: input.resolution,
            duration: quote.preset.duration,
            audio: input.audio,
            quality: quote.preset.quality,
          },
        })
      }
    >
      {children}
      <Icon name="arrow" size={16} />
    </a>
  );
}

export function QuickEstimate() {
  const { models, modelId, quote, starts, discounts, lowest, compare, choose } = useSeriesQuote();
  if (!quote || !lowest)
    return (
      <div id="estimate" className={styles.card}>
        <h2>Pricing details</h2>
        <p>
          This variant has no text-only estimate. Check its supported inputs and provider rates
          below.
        </p>
        {lowest && (
          <button
            className={styles.reset}
            onClick={() => choose(lowest.model.id, lowest.model.operation, lowest)}
          >
            Return to lowest estimate · {quoteLabel(lowest)}
          </button>
        )}
        <a className={styles.secondary} href="#connect">
          <McpIcon />
          MCP &amp; API
        </a>
      </div>
    );
  const { model, preset, rate } = quote;
  const start = starts.get(modelId)!;
  const matched = savings(model, [preset], rate.id);
  const min = quote.cost === start.cost,
    overall = quote.cost === lowest.cost;
  const reset = min ? lowest : start;
  const sizes = [...new Set(model.presets.flatMap((p) => (p.resolution ? [p.resolution] : [])))];
  const sameSize = model.presets.filter((p) => p.resolution === preset.resolution);
  function select(q: Estimate) {
    choose(q.model.id, q.model.operation, q);
  }
  const secondary = preset.duration
    ? 'duration'
    : preset.quality
      ? 'quality'
      : preset.characters
        ? 'characters'
        : undefined;
  return (
    <section id="estimate" className={styles.card} aria-labelledby="estimate-title">
      <div className={styles.row}>
        <h2 id="estimate-title">
          {unitLabel(model) === 'output second' ? 'Rate per output second' : 'Quick estimate'}
        </h2>
        <strong aria-live="polite">{quoteLabel(quote)}</strong>
      </div>
      <div className={styles.fields}>
        <ModelSelect
          model={model}
          options={models}
          onChange={(m) => select(starts.get(m.id)!)}
          describe={(m, selected, id) => {
            const q = starts.get(m.id)!,
              d = discounts.get(m.id);
            return (
              <>
                <strong>
                  {m.name} {selected && <Icon name="check" size={15} />}
                </strong>
                <b>
                  <small>From</small> {quoteLabel(q)}
                </b>
                <span id={id}>
                  {q.rate.label} · {settingsLabel(q.preset)}
                  <span className="sr-only">
                    , from {quoteLabel(q)}
                    {d ? ', ' + d.percent + '% lower, ' + savingTitle(d) : ''}
                  </span>
                </span>
                {d && <em title={savingTitle(d)}>{savingLabel(d)}</em>}
              </>
            );
          }}
        />
        {preset.resolution && (
          <Field
            label="Resolution"
            value={preset.resolution}
            options={sizes}
            onChange={(v) => {
              const options = model.presets.filter((p) => p.resolution === v);
              const same = options.find(
                (p) => p.duration === preset.duration && p.quality === preset.quality,
              );
              select(cheapest(model, same ? [same] : options)!);
            }}
          />
        )}
        {secondary && (
          <Field
            label={
              secondary === 'quality'
                ? 'Quality'
                : secondary === 'characters'
                  ? 'Text length'
                  : 'Duration'
            }
            options={sameSize.map((p) => String(p[secondary]))}
            value={String(preset[secondary])}
            onChange={(v) =>
              select(
                cheapest(
                  model,
                  sameSize.filter((p) => String(p[secondary]) === v),
                )!,
              )
            }
          />
        )}
      </div>
      <div className={styles.summary}>
        <ProviderIcon providerId={rate.provider} size={15} />
        <b>{rate.label}</b>
        <span>· {operationLabel(model.operation)}</span>
        {matched && (
          <button aria-haspopup="dialog" className={styles.badge} onClick={() => compare(matched)}>
            ↓ {matched.percent}% vs {matched.high.label}
          </button>
        )}
        {overall ? (
          <span className={styles.best}>
            <Icon name="check" size={14} />
            {models.length > 1 ? 'Lowest of ' + models.length + ' variants' : 'Lowest estimate'}
          </span>
        ) : (
          <button className={styles.best} onClick={() => select(reset)}>
            {min ? 'Lowest overall' : 'Variant minimum'} · {quoteLabel(reset)} ↺
          </button>
        )}
      </div>
      <div className={styles.actions}>
        <PlaygroundLink quote={quote}>Playground</PlaygroundLink>
        <a href="#connect" className={styles.secondary} onClick={() => select(quote)}>
          <McpIcon size={17} />
          MCP &amp; API
        </a>
      </div>
    </section>
  );
}

export function EstimateRequests({ operation }: { operation: Operation }) {
  const { quote } = useSeriesQuote();
  const origin = usePublicOrigin();
  if (!quote || quote.model.operation !== operation) return null;
  const request = JSON.stringify(requestFor(quote), null, 2);
  return (
    <div className={styles.requests}>
      <h3>
        {quote.rate.label} · {settingsLabel(quote.preset)} · {quoteLabel(quote)}
      </h3>
      <p>Check the current estimate before generating. These requests are read-only.</p>
      {(['MCP prompt', 'API request'] as const).map((label) => {
        const snippet = priceRequest(origin, request, label);
        return (
          <details key={label} open={label === 'MCP prompt'}>
            <summary>{label}</summary>
            <CopyButton text={snippet} label={'Copy ' + label} />
            <pre>{snippet}</pre>
          </details>
        );
      })}
    </div>
  );
}
