'use client';

import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { McpIcon, ProviderIcon } from './brand-icons';
import { CopyButton, Icon } from './ui';
import { usePublicOrigin } from './public-origin';
import { samplePlaygroundHref } from './links';
import { formatUsdMicros } from './route-pricing-comparison';
import { formatUsdPrice } from './format-usd';
import { homePriceInput } from './home-price-input';
import type { ComparisonModel, HomeRate, SearchResult } from './home-price-data';
import { ComparisonSearchBox } from './comparison-search-box';
import styles from './home-price-comparison.module.css';

import { modelLookup, priceRequest } from './price-request';
import { DiscountBadge } from './discount-badge';
import { discountLabel, percentOff } from './price-discount';
import { Field, ModelSelect } from './price-controls';

function listPrice(rate: HomeRate) {
  return rate.list === null ? '—' : formatUsdMicros(rate.list, rate.approximate);
}

function shortListPrice(rate: HomeRate) {
  return rate.list === null ? '—' : formatUsdPrice(rate.list, rate.approximate);
}

export const HomePriceComparison = memo(function HomePriceComparison({
  directory,
}: {
  directory: SearchResult[];
}) {
  const models = useMemo(() => directory.filter((entry) => 'presets' in entry), [directory]);
  const modelsByOperation = useMemo(() => {
    const grouped = new Map<ComparisonModel['operation'], ComparisonModel[]>();
    for (const entry of models) {
      const list = grouped.get(entry.operation);
      if (list) list.push(entry);
      else grouped.set(entry.operation, [entry]);
    }
    return grouped;
  }, [models]);
  const [model, setModel] = useState(models[0]);
  const [index, setIndex] = useState(0);
  const [pin, setPin] = useState<string>();
  const [panel, setPanel] = useState<'MCP prompt' | 'API request' | 'Price sources'>(
    'Price sources',
  );
  const [dialogOpen, setDialogOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const origin = usePublicOrigin();
  const show = useCallback((next: 'MCP prompt' | 'API request' | 'Price sources') => {
    setPanel(next);
    setDialogOpen(true);
    dialog.current?.showModal();
  }, []);
  const change = useCallback((next: ComparisonModel, option = 0) => {
    setModel(next);
    setIndex(option);
    setPin(undefined);
  }, []);
  const preset = model?.presets[index];
  if (!model || !preset) return null;
  const input = homePriceInput(model.sample, preset);
  const rates = preset.quotes.map(([i, estimate]) => {
    const { route, list, approximate } = model.rates[i]!;
    return { ...route, list, approximate, estimate };
  });
  const { id: modelId, operation } = model;
  const video = operation === 'text-to-video';
  const audio = operation === 'text-to-speech';
  const threeD = operation === 'text-to-3d';
  const world = operation === 'world-session';
  const perSecRate = video || world;
  const perSecond = audio && model.unit === 'output-second';
  const unit =
    model.unit === 'character-1k'
      ? '1k chars'
      : model.unit === 'image'
        ? 'image'
        : model.unit === 'model'
          ? 'model'
          : model.unit === 'session-second'
            ? 'session sec'
            : 'sec';
  const quantity = preset.characters
    ? preset.characters.toLocaleString('en-US') + ' chars'
    : perSecond
      ? 'output sec'
      : video
        ? preset.duration + 's clip'
        : threeD
          ? '3D model'
          : world
            ? (preset.maxDurationSeconds ?? 60) + 's max'
            : 'image';
  const cheapest = rates[0]!;
  const rate = rates.find((r) => r.id === pin) ?? cheapest;
  const listOnly = rate.estimate === null;
  // Compare like-for-like totals for this preset, never a hold against a unit rate.
  const estimates = rates.flatMap((r) =>
    r.estimate === null || r.unconfirmed ? [] : [r.estimate],
  );
  const highest = estimates.at(-1);
  const difference = highest != null && rate.estimate !== null ? highest - rate.estimate : 0;
  const savings = rate.unconfirmed ? 0 : percentOff(rate.estimate, highest);
  const method = panel === 'MCP prompt' ? panel : 'API request';
  const snippet =
    dialogOpen && panel !== 'Price sources'
      ? listOnly
        ? modelLookup(origin, modelId, operation, method)
        : priceRequest(
            origin,
            JSON.stringify(
              { modelId, operation, routeId: rate.id, billing: 'managed', input },
              null,
              2,
            ),
            method,
          )
      : '';
  const sizes = [...new Set(model.presets.flatMap((p) => (p.resolution ? [p.resolution] : [])))];
  const lengths = model.presets
    .filter((p) => p.resolution === input.resolution)
    .map((p) => String(world ? p.maxDurationSeconds : p.duration));
  const operationModels = modelsByOperation.get(operation) ?? [];

  return (
    <section id="compare" aria-labelledby="compare-title" className={styles.panel}>
      <div className={styles.toolbar}>
        <h2 id="compare-title">
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.6"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M4 6h16M4 12h11M4 18h6" />
          </svg>
          Compare prices
        </h2>
        <button
          type="button"
          className={styles.mobileCost}
          data-early-click="open"
          onClick={() => show('Price sources')}
        >
          {perSecond ? 'Rate / second' : 'Est. cost in USD'}
        </button>
        <ComparisonSearchBox directory={directory} selectedId={model.id} onSelect={change} />
        <div className={styles.tabs} role="group" aria-label="Model type" data-early-click>
          {(
            [
              'text-to-video',
              'text-to-image',
              'text-to-speech',
              'text-to-3d',
              'world-session',
            ] as const
          ).map((op) => {
            const first = modelsByOperation.get(op)?.[0];
            return (
              first && (
                <button
                  key={op}
                  type="button"
                  aria-pressed={op === operation}
                  onClick={() => op !== operation && change(first)}
                >
                  <svg
                    aria-hidden="true"
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinejoin="round"
                  >
                    {op === 'text-to-video' ? (
                      <>
                        <rect x="2" y="5" width="14" height="14" rx="2" />
                        <path d="m16 10 6-4v12l-6-4" />
                      </>
                    ) : op === 'text-to-speech' ? (
                      <path
                        d="M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4"
                        strokeLinecap="round"
                        strokeWidth="2"
                      />
                    ) : op === 'text-to-3d' ? (
                      <>
                        <path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Z" />
                        <path d="M12 12 4 7.5M12 12l8-4.5M12 12v9" />
                      </>
                    ) : op === 'world-session' ? (
                      <>
                        <circle cx="12" cy="12" r="9" />
                        <ellipse cx="12" cy="12" rx="4" ry="9" />
                        <path d="M3 12h18" />
                      </>
                    ) : (
                      <>
                        <rect x="3" y="3" width="18" height="18" rx="2" />
                        <path d="m3 17 5-5 5 5 4-4 4 4" />
                        <circle cx="14" cy="8" r="1" />
                      </>
                    )}
                  </svg>
                  {op === 'text-to-video'
                    ? 'Video'
                    : op === 'text-to-image'
                      ? 'Image'
                      : op === 'text-to-speech'
                        ? 'Audio'
                        : op === 'text-to-3d'
                          ? '3D'
                          : 'World'}
                </button>
              )
            );
          })}
        </div>
      </div>
      <div className={styles.results}>
        <div
          className={styles.rates}
          data-unit-rate={perSecRate || perSecond || listOnly}
          data-video={perSecRate}
        >
          <div className={styles.fields} data-audio={audio}>
            <ModelSelect model={model} options={operationModels} onChange={change} />
            {audio ? (
              perSecond ? (
                <span className={styles.field}>Per output second</span>
              ) : (
                <Field
                  label="Text length"
                  value={String(preset.characters)}
                  options={model.presets.map((p) => String(p.characters))}
                  onChange={(v) =>
                    change(
                      model,
                      model.presets.findIndex((p) => String(p.characters) === v),
                    )
                  }
                />
              )
            ) : threeD ? (
              <>
                {sizes.length > 0 && preset.resolution ? (
                  <Field
                    label="Resolution"
                    value={preset.resolution}
                    options={sizes}
                    onChange={(v) =>
                      change(
                        model,
                        model.presets.findIndex((p) => p.resolution === v),
                      )
                    }
                  />
                ) : (
                  <span className={styles.field}>GLB mesh</span>
                )}
                <span className={styles.field}>1 model</span>
              </>
            ) : world ? (
              <>
                {sizes.length > 0 && preset.resolution && (
                  <Field
                    label="Resolution"
                    value={preset.resolution}
                    options={sizes}
                    onChange={(v) => {
                      const match = model.presets.findIndex(
                        (p) =>
                          p.resolution === v && p.maxDurationSeconds === input.maxDurationSeconds,
                      );
                      change(
                        model,
                        match >= 0 ? match : model.presets.findIndex((p) => p.resolution === v),
                      );
                    }}
                  />
                )}
                <Field
                  label="Max duration"
                  value={String(input.maxDurationSeconds ?? preset.maxDurationSeconds ?? 60)}
                  options={lengths}
                  onChange={(v) =>
                    change(
                      model,
                      model.presets.findIndex(
                        (p) =>
                          p.resolution === input.resolution && String(p.maxDurationSeconds) === v,
                      ),
                    )
                  }
                />
              </>
            ) : (
              <>
                <Field
                  label="Resolution"
                  value={preset.resolution!}
                  options={sizes}
                  onChange={(v) => {
                    const match = model.presets.findIndex(
                      (p) => p.resolution === v && p.duration === input.duration,
                    );
                    change(
                      model,
                      match >= 0 ? match : model.presets.findIndex((p) => p.resolution === v),
                    );
                  }}
                />
                {video ? (
                  <Field
                    label="Duration"
                    value={String(input.duration)}
                    options={lengths}
                    onChange={(v) =>
                      change(
                        model,
                        model.presets.findIndex(
                          (p) => p.resolution === input.resolution && String(p.duration) === v,
                        ),
                      )
                    }
                  />
                ) : (
                  <span className={styles.field}>
                    {input.quality
                      ? input.quality[0]?.toUpperCase() + input.quality.slice(1) + ' quality'
                      : '1 image'}
                  </span>
                )}
              </>
            )}
          </div>
          <div>
            <div className={styles.labels}>
              <span>Provider</span>
              <span>List / {unit}</span>
              <button data-early-click="open" onClick={() => show('Price sources')}>
                {perSecond ? 'Billing' : 'Est. cost'} ⓘ
              </button>
            </div>
            {rates.map((r) => {
              const off = r.unconfirmed ? 0 : percentOff(r.estimate, highest);
              const amount =
                r.estimate === null
                  ? 'List only'
                  : perSecond
                    ? 'By duration'
                    : formatUsdPrice(r.estimate);
              return (
                <button
                  key={r.id}
                  type="button"
                  aria-pressed={r.estimate !== null && r.id === rate.id}
                  data-early-click={r.estimate === null ? 'open' : ''}
                  className={styles.row}
                  aria-label={
                    r.estimate === null ? 'About ' + r.label + ' list pricing' : 'Select ' + r.label
                  }
                  aria-description={[
                    r.list !== null ? shortListPrice(r) + ' per ' + unit : undefined,
                    amount,
                    off ? discountLabel(off) : undefined,
                  ]
                    .filter(Boolean)
                    .join(', ')}
                  onClick={() => (r.estimate === null ? show('Price sources') : setPin(r.id))}
                >
                  <span className={styles.provider}>
                    <i />
                    <ProviderIcon providerId={r.provider} size={18} />
                    <span>
                      {r.label}
                      {r.official && <small>Official</small>}
                    </span>
                  </span>
                  <span className={styles.listPrice} title={listPrice(r)}>
                    {shortListPrice(r)}
                    {perSecRate && r.list !== null && (
                      <span className={styles.mobileRateUnit}>/s</span>
                    )}
                  </span>
                  {r.estimate === null ? (
                    <small>List only ⓘ</small>
                  ) : (
                    <span
                      className={styles.cost}
                      title={perSecond ? listPrice(r) : formatUsdMicros(r.estimate)}
                    >
                      {off > 0 && <DiscountBadge className={styles.discount} percent={off} />}
                      {perSecond ? <span>{amount}</span> : <strong>{amount}</strong>}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
        <div className={styles.quote}>
          <div className={styles.summary} aria-live="polite" aria-atomic="true">
            <div>
              <span>
                {perSecond || listOnly
                  ? 'Published rate'
                  : rate.estimate === cheapest.estimate
                    ? 'Lowest estimate'
                    : 'Estimated cost'}
              </span>
              <b>
                <ProviderIcon providerId={rate.provider} size={18} />
                {rate.label}
              </b>
            </div>
            <strong>
              {perSecond || rate.estimate === null
                ? shortListPrice(rate)
                : formatUsdPrice(rate.estimate)}{' '}
              <small>/ {listOnly ? unit : quantity}</small>
            </strong>
            <p>
              {listOnly ? (
                'Comparison only. Generation is unavailable on OpenGen.'
              ) : highest !== undefined && savings > 0 ? (
                <>
                  <DiscountBadge className={styles.discount} percent={savings} /> Highest{' '}
                  {perSecond ? 'rate' : 'estimate'} {formatUsdPrice(highest)}
                </>
              ) : perSecond ? (
                'Billed by actual output duration.'
              ) : rate.list !== null ? (
                'List rate · ' + shortListPrice(rate) + ' per ' + unit
              ) : (
                'List rate unavailable'
              )}
            </p>
          </div>
          {cheapest.estimate !== null &&
            highest != null &&
            highest > cheapest.estimate &&
            rate.estimate !== null &&
            !rate.unconfirmed &&
            !perSecond && (
              <div className={styles.delta}>
                {rate.estimate === cheapest.estimate ? (
                  <>
                    <span>
                      Saved per{' '}
                      {audio
                        ? 'script'
                        : video
                          ? 'clip'
                          : threeD
                            ? '3D model'
                            : world
                              ? 'session'
                              : 'image'}
                    </span>
                    <strong>{formatUsdPrice(difference)}</strong>
                  </>
                ) : (
                  <button type="button" onClick={() => setPin(undefined)}>
                    Switch to lowest · Save {formatUsdPrice(rate.estimate - cheapest.estimate)}{' '}
                    <Icon name="arrow" size={15} />
                  </button>
                )}
              </div>
            )}
          {listOnly ? (
            <a className={styles.try} href={model.href}>
              View model <Icon name="arrow" size={17} />
            </a>
          ) : (
            <a
              className={styles.try}
              href={samplePlaygroundHref(modelId, rate.id, operation, preset)}
              rel="nofollow"
            >
              Try in Playground <Icon name="arrow" size={17} />
            </a>
          )}
          <div className={styles.actions}>
            <button data-early-click="open" onClick={() => show('MCP prompt')}>
              <McpIcon size={16} />
              MCP prompt
            </button>
            <button data-early-click="open" onClick={() => show('API request')}>
              <Icon name="code" size={16} />
              API request
            </button>
          </div>
        </div>
      </div>
      <div className={styles.footer}>
        <span>
          {model.lifecycleLabel && `${model.lifecycleLabel} · `}
          {listOnly
            ? 'Published pricing only'
            : perSecond
              ? 'Sample audio rates'
              : 'Sample ' + operation + ' estimates'}{' '}
          · Final charges depend on usage.
        </span>
        <div>
          <a href={model.href}>
            Detailed pricing <Icon name="external" size={14} />
          </a>
          <button data-early-click="open" onClick={() => show('Price sources')}>
            Sources <Icon name="chevron" size={14} />
          </button>
        </div>
      </div>
      <dialog
        className={styles.dialog}
        ref={dialog}
        aria-labelledby="comparison-dialog-title"
        onClose={() => setDialogOpen(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        <div>
          <div className={styles.dialogHeader}>
            <h3 id="comparison-dialog-title">{panel}</h3>
            <button aria-label="Close" onClick={() => dialog.current?.close()}>
              <Icon name="close" />
            </button>
          </div>
          <p>
            {model.name} ·{' '}
            {audio
              ? perSecond
                ? 'Per output second'
                : quantity
              : [
                  input.resolution,
                  quantity,
                  input.aspectRatio,
                  input.audio === undefined ? undefined : input.audio ? 'Audio on' : 'Audio off',
                ]
                  .filter(Boolean)
                  .join(' · ')}
          </p>
          {panel === 'Price sources' ? (
            <>
              <p>
                {preset.characters
                  ? 'List rates are per 1,000 characters. Estimates use a sample English script and include provider rounding. Billable character counts vary by language and provider.'
                  : perSecond
                    ? modelId === 'openai/gpt-4o-mini-tts'
                      ? 'The per-second rate is an approximation. This provider bills by input and output tokens.'
                      : 'The final cost depends on generated audio duration. The script length does not set a fixed duration.'
                    : 'The final charge depends on usage.'}{' '}
                Discounts compare unrounded {perSecond ? 'rates' : 'estimates'} with the highest one
                for the same settings. List-only routes have no managed estimate for these inputs.
                Estimates use catalog rates and do not check live credentials.
              </p>
              {rates.map((r) => (
                <a
                  className={styles.source}
                  key={r.id}
                  href={r.source}
                  target="_blank"
                  rel="noreferrer"
                >
                  <ProviderIcon providerId={r.provider} size={18} />
                  <span>
                    {r.label}
                    <small>Checked {r.checked}</small>
                  </span>
                  <span className={styles.sourcePrices}>
                    {r.estimate !== null && !perSecond && (
                      <strong>Est. {formatUsdMicros(r.estimate)}</strong>
                    )}
                    <small>
                      List {listPrice(r)} / {unit}
                    </small>
                  </span>
                  <Icon name="external" size={14} />
                </a>
              ))}
            </>
          ) : (
            <>
              <p>
                {listOnly ? 'Look up published pricing' : 'Estimate via ' + rate.label}. This
                request does not start a generation.
              </p>
              <pre>
                <code>{snippet}</code>
              </pre>
              <CopyButton
                text={snippet}
                label={panel === 'MCP prompt' ? 'Copy MCP prompt' : 'Copy cURL'}
              />
            </>
          )}
        </div>
      </dialog>
    </section>
  );
});
