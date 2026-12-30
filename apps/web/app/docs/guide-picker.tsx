'use client';
import { useState, useEffect, useMemo, useId } from 'react';
import type { GenerateInput, Operation } from '@media-router/contracts';
import { ModelSelect } from '../price-controls';
import { ModelIcon, ProviderIcon } from '../brand-icons';
import { CopyButton, Icon } from '../ui';
import type { HomeModel } from '../home-price-data';
import { cheapest, quoteLabel, settingsLabel, unitLabel, type Estimate } from '../series-estimates';
import { useHeaderSession } from '../header-session';
import { storeGuideText } from '../guide-transfer';
import { useSeriesDraft } from '../series-draft';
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
  'image-to-3d': 'Upload 1 to 8 reference views in Playground to generate a .glb 3D mesh.',
  '3d-retexture': 'Upload a source .glb mesh in Playground to retexture it.',
  '3d-rig': 'Upload a source .glb mesh in Playground to auto-rig it.',
  'world-session': 'Configure max duration and launch an interactive world session in Playground.',
};

function ModelField({
  ready,
  model,
  models,
  onChange,
}: {
  ready: boolean;
  model: GuideModel;
  models: GuideModel[];
  onChange: (m: GuideModel) => void;
}) {
  const cheapestByModel = useMemo(
    () => new Map(models.map((item) => [item.id, item.sample ? cheapest(item.sample) : undefined])),
    [models],
  );
  return (
    <div className={css.field}>
      <span>Model</span>
      <ModelSelect
        model={model}
        options={models}
        onChange={onChange}
        disabled={!ready || models.length === 1}
        describe={(item, selected, id) => {
          const start = cheapestByModel.get(item.id);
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
  ready,
  quote,
  choose,
  edited,
}: {
  ready: boolean;
  edited: boolean;
  quote: Estimate;
  choose: (q: Estimate | undefined) => void;
}) {
  const { model, preset, rate } = quote;
  return (
    <>
      {!(edited && preset.characters) && (
        <label className={css.field}>
          <span>{preset.characters ? 'Text length' : 'Settings'}</span>
          <span className={css.select}>
            <select
              value={model.presets.indexOf(preset)}
              disabled={!ready || model.presets.length === 1}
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
      )}
      <label className={css.field}>
        <span>Provider</span>
        <span className={css.select}>
          <ProviderIcon providerId={rate.provider} size={17} />
          <select
            aria-label="Provider"
            value={rate.id}
            disabled={!ready || preset.quotes.length === 1}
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
                  {!edited && r.id !== rate.id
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

type PickerProps = { operation: Operation; models: GuideModel[] };
export function GuidePicker(props: PickerProps) {
  const { session, checkingAuthority } = useHeaderSession();
  // A private edit belongs to the current workspace and permission boundary.
  const boundary = session?.authenticated
    ? JSON.stringify([session.workspaceId, session.recoveryScope, session.scopes])
    : 'signed-out';
  return <GuideForm key={boundary} {...props} session={checkingAuthority ? null : session} />;
}
function GuideForm({
  operation,
  models,
  session,
}: PickerProps & { session: ReturnType<typeof useHeaderSession>['session'] }) {
  // A native select can accept a change before React has attached its handlers.
  // Enable editing only after the model from the URL and the event handlers are ready.
  const [ready, setReady] = useState(false);
  const [id, setId] = useState<string>();
  const [chosen, setChosen] = useState<Estimate>();
  useEffect(() => {
    const restore = () =>
      setId(new URLSearchParams(window.location.search).get('model') ?? undefined);
    restore();
    setReady(true);
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);
  const model = models.find((m) => m.id === id) ?? models[0];
  const quote = useMemo(() => {
    const sample = model?.sample;
    if (!sample) return;
    return chosen?.model === sample ? chosen : cheapest(sample);
  }, [model, chosen]);
  const draft = useSeriesDraft(undefined, quote);
  const [transferError, setTransferError] = useState(false);
  function openEdited(href: string) {
    try {
      const target =
        draft.prompt && storeGuideText(href, draft.prompt, session, window.sessionStorage);
      if (target) {
        window.location.assign(target);
        return;
      }
    } catch {
      // Keep the editor available if the browser blocks tab storage.
    }
    setTransferError(true);
  }
  const promptId = useId();
  const [revision, setRevision] = useState(0);
  function edit(text?: string) {
    setTransferError(false);
    draft.change(text);
    setRevision((v) => v + 1);
  }
  if (!model) return null;
  function choose(option: GuideModel) {
    const url = new URL(window.location.href);
    url.searchParams.set('model', option.id);
    window.history.replaceState(null, '', url);
    setTransferError(false);
    setChosen(undefined);
    setId(option.id);
  }
  const speech = operation === 'text-to-speech';
  const audio = operation === 'text-to-audio';
  const unit = quote && unitLabel(quote.model);
  const rateOnly = unit === 'output second' && !draft.edited;
  const detailHref = model.href.split('#')[0] + '#connect';
  return (
    <section
      id="guide-example"
      className={lab.lab + ' ' + css.example}
      aria-label="Choose an exact model"
    >
      <div className={css.heading}>
        <h2>{quote ? 'Try this example' : 'Use your own media'}</h2>
        {models.length > 1 && <a href="#supported-models">Compare {models.length} models ↓</a>}
      </div>
      <div
        className={css.fields}
        data-sample={!!quote}
        data-custom-length={draft.edited && !!quote?.preset.characters}
      >
        <ModelField ready={ready} model={model} models={models} onChange={choose} />
        {quote ? (
          <SampleFields ready={ready} quote={quote} choose={setChosen} edited={draft.edited} />
        ) : (
          <p>
            {inputs[operation] ?? 'Check required inputs before generating.'} Pricing depends on
            your inputs.
          </p>
        )}
      </div>
      {quote && (
        <div className={css.editor}>
          <div className={css.editorHeader}>
            <label htmlFor={promptId}>
              {speech ? 'Speech text' : audio ? 'Audio prompt' : 'Prompt'}
            </label>
            {speech && (
              <span>
                {Array.from(draft.prompt ?? '').length.toLocaleString('en-US')} characters
              </span>
            )}
            <button type="button" disabled={!draft.edited} onClick={() => edit()}>
              Reset sample
            </button>
          </div>
          <textarea
            className="og-private-content ph-no-capture"
            data-og-private="true"
            id={promptId}
            disabled={!ready}
            aria-invalid={!!draft.error && !draft.catalogCost}
            aria-describedby={promptId + '-status'}
            rows={speech ? 4 : 2}
            value={draft.prompt ?? ''}
            onChange={(e) => edit(e.target.value)}
            placeholder={speech ? 'Enter the text to speak' : 'Describe what you want to generate'}
          />
          <div className={css.feedback}>
            <div
              role="status"
              id={promptId + '-status'}
              data-error={!!draft.error && !draft.catalogCost}
            >
              {draft.catalogCost
                ? 'This gateway has no active route for this request. You can still edit in Playground.'
                : (draft.error ??
                  (draft.pending
                    ? 'Updating estimate…'
                    : draft.edited
                      ? 'Estimate updated.'
                      : 'Changes update the estimate, MCP prompt and cURL.'))}
              {draft.canRetry && (
                <button type="button" onClick={draft.retry}>
                  Retry estimate
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {quote ? (
        <GenerateActions
          key={JSON.stringify([
            model.id,
            quote.rate.id,
            quote.model.presets.indexOf(quote.preset),
            revision,
          ])}
          quote={quote}
          limit={draft.limit ?? null}
          estimateLabel={
            <div className={css.total} aria-live="polite">
              <span>
                {draft.catalogCost != null
                  ? 'Catalog estimate'
                  : audio && draft.edited && draft.limit != null
                    ? 'Maximum hold'
                    : rateOnly
                      ? 'Rate'
                      : 'Estimate'}
              </span>
              <strong>
                {draft.catalogCost != null
                  ? formatUsdMicros(draft.catalogCost)
                  : draft.cost == null
                    ? '—'
                    : draft.edited
                      ? formatUsdMicros(draft.cost)
                      : quoteLabel(quote)}
              </strong>
              {draft.cost != null && ((!speech && !audio) || rateOnly) && ' / ' + unit}
            </div>
          }
          edit={draft.edited ? { prompt: draft.prompt ?? '', open: openEdited } : undefined}
          pending={draft.pending}
        />
      ) : model.template ? (
        <GenerateActions key={model.id} template={model.template} />
      ) : null}
      {transferError && draft.edited && (
        <p className={css.transferError} role="alert">
          Couldn’t transfer this prompt. Check your session and allow tab storage, then try again.
        </p>
      )}
      {!quote && (
        <div className={css.footer}>
          <div>
            <code>{model.id}</code>
            <CopyButton key={model.id} text={model.id} label="Copy ID" />
          </div>
          <a href={detailHref}>
            View MCP &amp; API details <Icon name="arrow" size={15} />
          </a>
        </div>
      )}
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
