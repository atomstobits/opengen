'use client';
import { useState, useEffect } from 'react';
import type { GenerateInput, Operation } from '@media-router/contracts';
import { ModelSelect } from '../price-controls';
import { ModelIcon, ProviderIcon } from '../brand-icons';
import { CopyButton, Icon } from '../ui';
import type { HomeModel } from '../home-price-data';
import {
  cheapest,
  quoteLabel,
  requestFor,
  settingsLabel,
  unitLabel,
  generationLimit,
  type Estimate,
} from '../series-estimates';
import { priceSampleId } from '../home-price-input';
import { formatUsdMicros } from '../route-pricing-comparison';
import { GenerateActions } from './generate-actions';
import { quoteAt } from './estimate-example';
import styles from './resources.module.css';
import lab from './price-lab.module.css';
import css from './guide-example.module.css';

interface Option {
  id: string;
  name: string;
  href: string;
}
interface GuideModel extends Option {
  sample?: HomeModel;
  template?: GenerateInput;
  routes: number;
}

const inputs: Partial<Record<Operation, string>> = {
  'image-to-video': 'Choose a first frame in Playground to animate your image.',
  'reference-to-video': 'Add reference media in Playground to guide your video.',
  'image-edit': 'Choose the image you want to edit in Playground.',
  'image-upscale': 'Choose the image you want to enlarge in Playground.',
  'background-remove': 'Choose a source image in Playground to remove its background.',
  'video-edit': 'Choose the source clip you want to edit in Playground.',
  'video-extend': 'Choose a source clip or a supported previous job in Playground.',
};

function ModelField({
  model,
  models,
  onChange,
}: {
  model: GuideModel;
  models: GuideModel[];
  onChange: (m: GuideModel) => void;
}) {
  return (
    <div className={css.field}>
      <span>Model</span>
      <ModelSelect
        model={model}
        options={models}
        onChange={onChange}
        disabled={models.length === 1}
        describe={(item, selected, id) => {
          const start = item.sample && cheapest(item.sample);
          return (
            <>
              <strong>
                {item.name} {selected && <Icon name="check" size={14} />}
              </strong>
              {start ? (
                <b>
                  <small>From </small>
                  {quoteLabel(start)}
                </b>
              ) : (
                <b>
                  {item.routes} {item.routes === 1 ? 'route' : 'routes'}
                </b>
              )}
              <span id={id}>
                {start ? start.rate.label + ' · ' + settingsLabel(start.preset) : item.id}
              </span>
              {start && <em>/ {unitLabel(start.model)}</em>}
            </>
          );
        }}
      />
    </div>
  );
}

function SampleFields({
  quote,
  choose,
}: {
  quote: Estimate;
  choose: (q: Estimate | undefined) => void;
}) {
  const { model, preset, rate } = quote;
  return (
    <>
      <label className={css.field}>
        <span>{preset.characters ? 'Text length' : 'Settings'}</span>
        <span className={css.select}>
          <select
            value={model.presets.indexOf(preset)}
            disabled={model.presets.length === 1}
            onChange={(e) => {
              const next = model.presets[Number(e.target.value)]!;
              const idx = next.quotes.findIndex(
                ([i, cost]) => cost !== null && model.rates[i]?.id === rate.id,
              );
              choose(quoteAt(model, next, Math.max(idx, 0)));
            }}
          >
            {model.presets.map((p, i) => (
              <option key={i} value={i}>
                {settingsLabel(p)}
              </option>
            ))}
          </select>
          {model.presets.length > 1 && <Icon name="chevron" size={16} />}
        </span>
      </label>
      <label className={css.field}>
        <span>Provider</span>
        <span className={css.select}>
          <ProviderIcon providerId={rate.provider} size={17} />
          <select
            aria-label="Provider"
            value={rate.id}
            disabled={preset.quotes.length === 1}
            onChange={(e) =>
              choose(
                quoteAt(
                  model,
                  preset,
                  preset.quotes.findIndex(([idx]) => model.rates[idx]?.id === e.target.value),
                ),
              )
            }
          >
            {preset.quotes.map(([idx, cost]) => {
              const r = model.rates[idx]!;
              return (
                <option value={r.id} key={r.id} disabled={cost === null}>
                  {r.label}
                  {r.id !== rate.id
                    ? ' · ' + (cost === null ? 'List only' : formatUsdMicros(cost))
                    : ''}
                </option>
              );
            })}
          </select>
          {preset.quotes.length > 1 && <Icon name="chevron" size={16} />}
        </span>
      </label>
    </>
  );
}

export function GuidePicker({ operation, models }: { operation: Operation; models: GuideModel[] }) {
  const [id, setId] = useState<string>();
  const [chosen, setChosen] = useState<Estimate>();
  useEffect(() => {
    const restore = () =>
      setId(new URLSearchParams(window.location.search).get('model') ?? undefined);
    restore();
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);
  const model = models.find((m) => m.id === id) ?? models[0];
  if (!model) return null;
  function choose(option: GuideModel) {
    const url = new URL(window.location.href);
    url.searchParams.set('model', option.id);
    window.history.replaceState(null, '', url);
    setChosen(undefined);
    setId(option.id);
  }
  const quote =
    chosen && chosen.model === model.sample ? chosen : model.sample && cheapest(model.sample);
  const path = model.href.split('#')[0]!;
  const query = quote
    ? '&' +
      new URLSearchParams({ route: quote.rate.id, sample: priceSampleId(quote.preset) }).toString()
    : '';
  const detailHref = path + query + '#connect';
  return (
    <section className={lab.lab + ' ' + css.example} aria-label="Choose an exact model">
      <div className={css.heading}>
        <h2>{quote ? 'Try this example' : 'Use your own media'}</h2>
        {models.length > 1 && <a href="#supported-models">Compare {models.length} models ↓</a>}
      </div>
      <div className={css.fields} data-sample={!!quote}>
        <ModelField model={model} models={models} onChange={choose} />
        {quote ? (
          <SampleFields quote={quote} choose={setChosen} />
        ) : (
          <p>
            {inputs[operation] ?? 'Check required inputs before generating.'} Pricing depends on
            your inputs.
          </p>
        )}
      </div>
      {quote && (
        <div className={css.sample}>
          <div>
            <span>{operation === 'text-to-speech' ? 'Sample text' : 'Sample prompt'}</span>
            <p>{requestFor(quote).input.prompt}</p>
          </div>
          <div className={css.total} aria-live="polite">
            <span>{unitLabel(quote.model) === 'output second' ? 'Rate' : 'Estimate'}</span>
            <strong>{quoteLabel(quote)}</strong> / {unitLabel(quote.model)}
          </div>
        </div>
      )}
      {quote ? (
        <GenerateActions key={detailHref} quote={quote} limit={generationLimit(quote)} guide />
      ) : model.template ? (
        <GenerateActions key={model.id} template={model.template} guide />
      ) : null}
      <div className={css.footer}>
        <div>
          <code>{model.id}</code>
          <CopyButton key={model.id} text={model.id} label="Copy ID" />
        </div>
        <a href={detailHref}>
          {quote ? 'Edit prompt & settings' : 'View MCP & API details'}{' '}
          <Icon name="arrow" size={15} />
        </a>
      </div>
    </section>
  );
}

export function ModelDirectory({ options }: { options: Option[] }) {
  const [query, setQuery] = useState('');
  const visible = options.filter((m) =>
    (m.name + ' ' + m.id).toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <section className={styles.guide} aria-label="Browse catalog">
      <input
        type="search"
        placeholder={`Search ${options.length} exact models…`}
        aria-label="Filter models"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className={styles.models}>
        {visible.map((m) => (
          <a key={m.id} href={m.href}>
            <ModelIcon modelId={m.id} size={17} />
            <span>
              {m.name}
              <small>{m.id}</small>
            </span>
          </a>
        ))}
        {!visible.length && <p role="status">No matching models. Try another name or ID.</p>}
      </div>
    </section>
  );
}
