'use client';

import { useState, useId, useRef, useEffect, type KeyboardEvent } from 'react';
import { McpIcon, ProviderIcon } from './brand-icons';
import { CopyButton, Icon } from './ui';
import { usePublicOrigin } from './public-origin';
import { playgroundHref } from './links';
import { writePlaygroundPrefill } from './playground-prefill';
import { formatUsdMicros } from './route-pricing-comparison';
import { homePriceInput } from './home-price-input';
import type { HomeModel, HomeRate } from './home-price-data';
import styles from './home-price-comparison.module.css';

function ModelSelect({
  model,
  options,
  onChange,
}: {
  model: HomeModel;
  options: HomeModel[];
  onChange: (model: HomeModel) => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', time: 0 });
  const [active, setActive] = useState<number | null>(null);
  const expanded = active !== null;
  const selected = options.indexOf(model);

  useEffect(() => {
    if (!expanded) return;
    const menu = list.current!,
      button = trigger.current!;
    menu.showPopover();
    const place = () => {
      const rect = button.getBoundingClientRect();
      const w = document.documentElement.clientWidth;
      const h = window.innerHeight;
      if (rect.bottom < 0 || rect.top > h) {
        setActive(null);
        return;
      }
      const width = Math.min(w - 20, Math.max(rect.width, 288));
      const below = h - rect.bottom - 17,
        above = rect.top - 17;
      const up = below < Math.min(305, options.length * 44 + 12) && above > below;
      Object.assign(menu.style, {
        width: width + 'px',
        left: Math.max(10, Math.min(rect.left, w - 10 - width)) + 'px',
        maxHeight: Math.min(392, up ? above : below) + 'px',
        top: up ? 'auto' : rect.bottom + 7 + 'px',
        bottom: up ? h - rect.top + 7 + 'px' : 'auto',
      });
    };
    const dismiss = (event: Event) => {
      if (
        event.target instanceof Node &&
        !button.contains(event.target) &&
        !menu.contains(event.target)
      )
        setActive(null);
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('focusin', dismiss, true);
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('focusin', dismiss, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place);
      if (menu.matches(':popover-open')) menu.hidePopover();
    };
  }, [expanded, options.length]);
  useEffect(() => {
    if (active === null) return;
    const menu = list.current!;
    const row = menu.children[active] as HTMLElement;
    if (row.offsetTop < menu.scrollTop + 5) menu.scrollTop = row.offsetTop - 5;
    else if (row.offsetTop + row.offsetHeight > menu.scrollTop + menu.clientHeight - 5)
      menu.scrollTop = row.offsetTop + row.offsetHeight - menu.clientHeight + 5;
  }, [active]);

  function choose(index: number) {
    setActive(null);
    if (index !== selected) onChange(options[index]!);
    trigger.current?.focus({ preventScroll: true });
  }
  function keyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const key = e.key;
    if (key === 'Tab') {
      setActive(null);
      return;
    }
    if (key === 'Escape' && expanded) setActive(null);
    else if (key === 'ArrowDown' || key === 'ArrowUp')
      setActive(
        active === null
          ? selected
          : Math.min(options.length - 1, Math.max(0, active + (key === 'ArrowDown' ? 1 : -1))),
      );
    else if (key === 'Home' || key === 'End') setActive(key === 'Home' ? 0 : options.length - 1);
    else if (key === 'Enter' || key === ' ') active === null ? setActive(selected) : choose(active);
    else if (key.length === 1) {
      const now = Date.now();
      const prefix = (now - typed.current.time < 800 ? typed.current.text : '') + key.toLowerCase();
      typed.current = { time: now, text: prefix };
      const match = options.findIndex((o) => o.name.toLowerCase().startsWith(prefix));
      if (match >= 0) setActive(match);
    } else return;
    e.preventDefault();
  }
  return (
    <>
      <button
        type="button"
        role="combobox"
        className={styles.field}
        ref={trigger}
        aria-label="Model"
        aria-expanded={expanded}
        aria-controls={id}
        aria-activedescendant={expanded ? id + '-' + active : undefined}
        onKeyDown={keyDown}
        onClick={() => setActive(expanded ? null : selected)}
      >
        <ProviderIcon providerId={model.icon} />
        <span>{model.name}</span>
        <Icon name="chevron" size={16} />
      </button>
      <div
        ref={list}
        id={id}
        popover="manual"
        role="listbox"
        aria-label="Models"
        className={styles.menu}
        onMouseDown={(e) => e.preventDefault()}
      >
        {options.map((item, i) => (
          <div
            key={item.id}
            role="option"
            id={id + '-' + i}
            aria-selected={item === model}
            data-active={active === i}
            onClick={() => choose(i)}
          >
            <ProviderIcon providerId={item.icon} />
            <span>{item.name}</span>
            {item === model && <Icon name="check" size={17} />}
          </div>
        ))}
      </div>
    </>
  );
}

function Field({
  label,
  options,
  value,
  onChange,
}: {
  label: 'Resolution' | 'Duration' | 'Text length';
  options: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className={styles.field}>
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        width="18"
        height="18"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      >
        {label === 'Text length' ? (
          <path d="M5 6V4h14v2M12 4v16M8 20h8" />
        ) : label === 'Resolution' ? (
          <path d="M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5" />
        ) : (
          <>
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3 2" />
          </>
        )}
      </svg>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((v) => (
          <option key={v} value={v}>
            {label === 'Text length'
              ? Number(v).toLocaleString('en-US') + ' chars'
              : v + (label === 'Duration' ? ' sec' : '')}
          </option>
        ))}
      </select>
      <Icon name="chevron" size={16} />
    </label>
  );
}

function listPrice(rate: HomeRate) {
  return rate.list === null ? '—' : formatUsdMicros(rate.list, rate.approximate);
}

export function HomePriceComparison({ models }: { models: HomeModel[] }) {
  const [model, setModel] = useState(models[0]);
  const [index, setIndex] = useState(0);
  const [pin, setPin] = useState<string>();
  const [panel, setPanel] = useState<'MCP prompt' | 'API request' | 'Price sources'>(
    'Price sources',
  );
  const dialog = useRef<HTMLDialogElement>(null);
  const origin = usePublicOrigin();
  const preset = model?.presets[index];
  if (!model || !preset) return null;
  const input = homePriceInput(model.sample, preset);
  const rates = preset.quotes.map(([i, estimate]) => ({ ...model.rates[i]!, estimate }));
  const { id: modelId, operation } = model;
  const video = operation === 'text-to-video';
  const audio = operation === 'text-to-speech';
  const perSecond = audio && model.unit === 'output-second';
  const unit =
    model.unit === 'character-1k' ? '1k chars' : model.unit === 'image' ? 'image' : 'sec';
  const quantity = preset.characters
    ? preset.characters.toLocaleString('en-US') + ' chars'
    : perSecond
      ? 'output sec'
      : video
        ? preset.duration + 's clip'
        : 'image';
  const cheapest = rates[0]!;
  const rate = rates.find((r) => r.id === pin) ?? cheapest;
  const listOnly = rate.estimate === null;
  const high = rates.reduce((a, b) => ((b.list ?? -1) > (a.list ?? -1) ? b : a));
  const savings =
    high.list && rate.list !== null ? Math.round(100 * (1 - rate.list / high.list)) : 0;
  const request = JSON.stringify(
    { modelId, operation, routeId: rate.id, billing: 'managed', input },
    null,
    2,
  );
  const snippet = listOnly
    ? panel === 'MCP prompt'
      ? `Use OpenGen at ${origin}/mcp/readonly. Call get_model with ${JSON.stringify({ id: modelId, operation })}. Show the published rates and explain their units. Do not generate or spend.`
      : `curl '${origin}/v1/models/${modelId}?operation=${operation}'`
    : panel === 'MCP prompt'
      ? `Use OpenGen at ${origin}/mcp/readonly. Call estimate_cost with this request. Keep the exact model and route. Show the published rate and estimated cost separately. Do not generate or spend.\n\n${request}`
      : `curl '${origin}/v1/pricing/estimate' -H 'Content-Type: application/json' --data-binary @- <<'JSON'\n${request}\nJSON`;
  function show(next: typeof panel) {
    setPanel(next);
    dialog.current?.showModal();
  }
  function change(next: HomeModel, option = 0) {
    setModel(next);
    setIndex(option);
    setPin(undefined);
  }
  const sizes = [...new Set(model.presets.flatMap((p) => (p.resolution ? [p.resolution] : [])))];
  const lengths = model.presets
    .filter((p) => p.resolution === input.resolution)
    .map((p) => String(p.duration));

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
        <div className={styles.tabs}>
          {(['text-to-video', 'text-to-image', 'text-to-speech'] as const).map((op) => {
            const first = models.find((m) => m.operation === op);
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
                    ) : (
                      <>
                        <rect x="3" y="3" width="18" height="18" rx="2" />
                        <path d="m3 17 5-5 5 5 4-4 4 4" />
                        <circle cx="14" cy="8" r="1" />
                      </>
                    )}
                  </svg>
                  {op === 'text-to-video' ? 'Video' : op === 'text-to-image' ? 'Image' : 'Audio'}
                </button>
              )
            );
          })}
        </div>
        <div className={styles.fields} data-audio={audio}>
          <ModelSelect
            model={model}
            options={models.filter((m) => m.operation === operation)}
            onChange={change}
          />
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
                <span className={styles.field}>1 image</span>
              )}
            </>
          )}
        </div>
      </div>
      <div className={styles.results}>
        <div className={styles.rates}>
          <div className={styles.labels}>
            <span>Provider</span>
            <span>List / {unit}</span>
            <button onClick={() => show('Price sources')}>
              {perSecond ? 'Billing' : 'Est. cost'} ⓘ
            </button>
          </div>
          {rates.map((r) => (
            <button
              key={r.id}
              type="button"
              aria-pressed={r.estimate !== null && r.id === rate.id}
              className={styles.row}
              aria-label={
                r.estimate === null ? 'About ' + r.label + ' list pricing' : 'Select ' + r.label
              }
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
              <span>{listPrice(r)}</span>
              {r.estimate === null ? (
                <small>List only ⓘ</small>
              ) : perSecond ? (
                <span>By duration</span>
              ) : (
                <strong>{formatUsdMicros(r.estimate)}</strong>
              )}
            </button>
          ))}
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
                <ProviderIcon providerId={rate.provider} size={15} />
                {rate.label}
              </b>
            </div>
            <strong>
              {perSecond || rate.estimate === null
                ? listPrice(rate)
                : formatUsdMicros(rate.estimate)}{' '}
              <small>/ {listOnly ? unit : quantity}</small>
            </strong>
            <p>
              {listOnly ? (
                'Comparison only. Generation is unavailable on OpenGen.'
              ) : perSecond ? (
                'Billed by actual output duration.'
              ) : savings > 0 ? (
                <>
                  <b>≈{savings}% lower</b> list rate than {high.label}
                </>
              ) : rate.list !== null ? (
                'List rate · ' + listPrice(rate) + ' per ' + unit
              ) : (
                'List rate unavailable'
              )}
            </p>
          </div>
          {listOnly ? (
            <a className={styles.try} href={model.href}>
              View model <Icon name="arrow" size={17} />
            </a>
          ) : (
            <a
              className={styles.try}
              href={playgroundHref(modelId, rate.id, operation)}
              onClick={() =>
                writePlaygroundPrefill({
                  modelId,
                  operation,
                  prompt: input.prompt,
                  settings: {
                    routeId: rate.id,
                    resolution: input.resolution,
                    duration: preset.duration,
                    audio: input.audio,
                  },
                })
              }
            >
              Try in Playground <Icon name="arrow" size={17} />
            </a>
          )}
          <div className={styles.actions}>
            <button onClick={() => show('MCP prompt')}>
              <McpIcon size={16} />
              MCP prompt
            </button>
            <button onClick={() => show('API request')}>
              <Icon name="code" size={16} />
              API request
            </button>
          </div>
        </div>
      </div>
      <div className={styles.footer}>
        <span>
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
          <button onClick={() => show('Price sources')}>
            Sources <Icon name="chevron" size={14} />
          </button>
        </div>
      </div>
      <dialog
        className={styles.dialog}
        ref={dialog}
        aria-labelledby="comparison-dialog-title"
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
                List-only routes have no managed estimate for these inputs. Estimates use catalog
                rates and do not check live credentials.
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
                  {listPrice(r)}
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
}
