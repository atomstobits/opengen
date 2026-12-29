'use client';
import { useCallback, useEffect, useState, useRef } from 'react';
import { McpIcon, ProviderIcon, ModelIcon } from '../brand-icons';
import type { HomeModel } from '../home-price-data';
import {
  cheapest,
  quoteLabel,
  settingsLabel,
  unitLabel,
  type Estimate,
  resolveSampleQuote,
} from '../series-estimates';
import { formatUsdMicros } from '../route-pricing-comparison';
import { buildLoginHref, useHeaderSession } from '../header-session';
import { DiscountBadge } from '../discount-badge';
import { percentOff } from '../price-discount';
import { GenerateActions } from './generate-actions';
import { usePublicOrigin } from '../public-origin';
import { ModelSelect } from '../price-controls';
import { CopyButton, Icon } from '../ui';
import { estimateExample, languages, quoteAt, type Language } from './estimate-example';
import styles from './price-lab.module.css';

const modes = [
  ['text-to-image', 'Image', 'grid', 'openai/gpt-image-2.5-flare'],
  ['text-to-video', 'Video', 'play', 'bytedance/seedance-2.5'],
  ['text-to-audio', 'Audio', 'activity', 'bytedance/seed-audio-1.5'],
  ['text-to-speech', 'Speech', 'activity', 'elevenlabs/eleven-v4'],
  ['text-to-3d', '3D', 'box', 'tencent/hunyuan-3d-3.1-pro'],
  ['world-session', 'World', 'globe', 'google/genie-4'],
] as const;
const panels = ['MCP prompt', 'API request', 'Response'] as const;
type Panel = (typeof panels)[number];

function CodePreview({ text }: { text: string }) {
  return (
    <pre tabIndex={0} className={styles.code}>
      {text.split(/("[^"\n]+"|https?:\/\/[^\s]+|\bestimate_cost\b|\bcurl\b)/g).map((token, i) =>
        i % 2 ? (
          <span key={i} className={token.startsWith('"') ? styles.literal : styles.highlight}>
            {token}
          </span>
        ) : (
          token
        ),
      )}
    </pre>
  );
}

export function PriceLab({
  models,
  fullCatalogUrl,
  quickstart = false,
}: {
  models: HomeModel[];
  fullCatalogUrl?: string;
  quickstart?: boolean;
}) {
  const origin = usePublicOrigin();
  const { session, checkingAuthority } = useHeaderSession();
  const signedIn = session?.authenticated && !checkingAuthority;
  const keyHref =
    signedIn || (session && !session.oidcEnabled)
      ? '/app/keys'
      : buildLoginHref({ returnTo: '/app/keys' });
  const [catalogModels, setCatalogModels] = useState<HomeModel[]>(models);
  const fullCatalogStatusRef = useRef<'idle' | 'loading' | 'loaded'>(
    fullCatalogUrl ? 'idle' : 'loaded',
  );
  const fullCatalogAbortRef = useRef<AbortController | null>(null);
  const prevFullCatalogUrlRef = useRef(fullCatalogUrl);
  const userInteractedRef = useRef(false);
  const resolvedSearchRef = useRef<string | undefined>(undefined);
  const [quote, setQuote] = useState(() => {
    const initial = models.find((m) => m.id === modes[0][3]) ?? models[0];
    return initial && cheapest(initial);
  });
  const [ready, setReady] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [panel, setPanel] = useState<Panel>(quickstart ? 'API request' : 'MCP prompt');
  const [lang, setLang] = useState<Language>('cURL');
  const details = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (prevFullCatalogUrlRef.current !== fullCatalogUrl) {
      prevFullCatalogUrlRef.current = fullCatalogUrl;
      fullCatalogAbortRef.current?.abort();
      fullCatalogAbortRef.current = null;
      fullCatalogStatusRef.current = fullCatalogUrl ? 'idle' : 'loaded';
      resolvedSearchRef.current = undefined;
      setCatalogModels(models);
      return;
    }
    if (!fullCatalogUrl) {
      setCatalogModels(models);
    }
  }, [models, fullCatalogUrl]);

  const ensureFullCatalog = useCallback(() => {
    if (!fullCatalogUrl || fullCatalogStatusRef.current !== 'idle') return;
    fullCatalogStatusRef.current = 'loading';
    const controller = new AbortController();
    fullCatalogAbortRef.current?.abort();
    fullCatalogAbortRef.current = controller;
    void fetch(fullCatalogUrl, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const loaded = (await response.json()) as HomeModel[];
        if (!Array.isArray(loaded) || loaded.length === 0) {
          throw new Error('Empty catalog response');
        }
        if (controller.signal.aborted || fullCatalogAbortRef.current !== controller) return;
        fullCatalogAbortRef.current = null;
        fullCatalogStatusRef.current = 'loaded';
        setCatalogModels(loaded);
      })
      .catch(() => {
        if (fullCatalogAbortRef.current === controller) {
          fullCatalogAbortRef.current = null;
          if (fullCatalogStatusRef.current === 'loading') {
            fullCatalogStatusRef.current = 'idle';
          }
        }
      });
  }, [fullCatalogUrl]);

  useEffect(() => {
    return () => {
      fullCatalogAbortRef.current?.abort();
      fullCatalogAbortRef.current = null;
      if (fullCatalogStatusRef.current === 'loading') {
        fullCatalogStatusRef.current = 'idle';
      }
    };
  }, []);

  useEffect(() => {
    const read = (event?: Event) => {
      const search = window.location.search;
      // Same-page section jumps (#hash) emit popstate without changing location.search;
      // never reset a user's edited sample when the query string is unchanged.
      if (resolvedSearchRef.current === search) return;
      const isPopState = event?.type === 'popstate';
      if (isPopState) {
        userInteractedRef.current = false;
      }
      const query = new URLSearchParams(search);
      const requestedVariant = query.get('variant');
      if (!requestedVariant) {
        resolvedSearchRef.current = search;
        return;
      }
      const model = catalogModels.find((m) => m.id === requestedVariant);
      if (!model) {
        ensureFullCatalog();
        return;
      }
      resolvedSearchRef.current = search;
      if (userInteractedRef.current && !isPopState) return;
      const q = resolveSampleQuote(model, query);
      if (q) {
        setQuote(q);
        setPinned(true);
      }
    };
    read();
    setReady(true);
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, [catalogModels, ensureFullCatalog]);

  useEffect(() => {
    if (!fullCatalogUrl || fullCatalogStatusRef.current !== 'idle') return;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(() => ensureFullCatalog(), { timeout: 2000 });
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(() => ensureFullCatalog(), 1200);
    return () => window.clearTimeout(timer);
  }, [fullCatalogUrl, ensureFullCatalog]);
  if (!quote)
    return (
      <p>
        Sample estimate unavailable. <a href="/models">Browse models</a>
      </p>
    );
  const { model, preset, rate, cost } = quote;
  const unit = unitLabel(model);
  const sample = estimateExample(origin, quote, pinned || !!preset.pinFirst, lang);
  const high = preset.quotes.reduce((a, b) =>
    !model.rates[b[0]]!.unconfirmed && (b[1] ?? 0) > (a[1] ?? 0) ? b : a,
  );
  const expensive = model.rates[high[0]]!;
  const saving = rate.unconfirmed ? 0 : percentOff(cost, high[1]);
  const modelUrl = new URL(model.href, 'https://opengen.dev');
  const sampleParams = new URLSearchParams(sample.query);
  if (!modelUrl.searchParams.has('variant')) sampleParams.delete('variant');
  for (const [key, value] of sampleParams.entries()) {
    modelUrl.searchParams.set(key, value);
  }
  const href = `${modelUrl.pathname}${modelUrl.search}#connect`;
  function choose(next: Estimate | undefined, pin = false) {
    if (!next) return;
    userInteractedRef.current = true;
    setQuote(next);
    setPinned(pin);
  }
  return (
    <>
      <section
        className={styles.lab}
        aria-label="Compare provider prices"
        id="compare"
        data-testid="docs-price-lab"
        onPointerEnter={ensureFullCatalog}
        onFocusCapture={ensureFullCatalog}
        onClickCapture={ensureFullCatalog}
      >
        <div className={styles.toolbar}>
          <h2>
            <svg
              aria-hidden="true"
              width="21"
              height="21"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.8"
              strokeLinecap="round"
            >
              <path d="M3 5h18M3 12h13M3 19h7" />
            </svg>
            Compare prices
          </h2>
          <div className={styles.modes} role="group" aria-label="Media type" data-early-click>
            {modes.map(([op, label, icon, id]) => {
              const first =
                catalogModels.find((m) => m.id === id) ??
                catalogModels.find((m) => m.operation === op);
              return (
                first && (
                  <button
                    type="button"
                    key={op}
                    aria-pressed={model.operation === op}
                    onClick={() => choose(cheapest(first))}
                  >
                    <Icon name={icon} size={16} />
                    {label}
                  </button>
                )
              );
            })}
          </div>
        </div>
        <div className={styles.studio}>
          <div className={styles.quote}>
            <div className={styles.selects}>
              <ModelSelect
                disabled={!ready}
                model={model}
                options={catalogModels.filter((m) => m.operation === model.operation)}
                onChange={(m) => choose(cheapest(m))}
              />
              <label className={styles.settings}>
                <select
                  aria-label="Sample settings"
                  disabled={!ready}
                  value={model.presets.indexOf(preset)}
                  onChange={(e) =>
                    choose(quoteAt(model, model.presets[Number(e.target.value)]!, 0))
                  }
                >
                  {model.presets.map((p, i) => (
                    <option key={i} value={i}>
                      {settingsLabel(p)}
                    </option>
                  ))}
                </select>
                <Icon name="chevron" size={16} />
              </label>
            </div>
            <div className={styles.prices} role="group" aria-label="Provider estimates">
              <div className={styles.labels}>
                <span>Provider</span>
                <span>{unit === 'output second' ? 'Rate / sec' : 'Estimate'}</span>
              </div>
              {preset.quotes.map(([idx, value], i) => {
                const provider = model.rates[idx]!;
                return (
                  <button
                    type="button"
                    key={provider.id}
                    className={styles.rate}
                    aria-pressed={provider.id === rate.id}
                    disabled={!ready || value === null}
                    onClick={() => choose(quoteAt(model, preset, i), true)}
                  >
                    <ProviderIcon providerId={provider.provider} size={16} />
                    <span>{provider.label}</span>
                    {provider.official ? (
                      <small>Official</small>
                    ) : i === 0 && value !== null ? (
                      <small>Lowest</small>
                    ) : null}
                    <strong>
                      <DiscountBadge
                        percent={provider.unconfirmed ? 0 : percentOff(value, high[1])}
                      />
                      {value === null ? 'List only' : formatUsdMicros(value)}
                    </strong>
                  </button>
                );
              })}
            </div>
            <div className={styles.money} aria-live="polite">
              <div>
                <b>{quoteLabel(quote)}</b> / {unit} via {rate.label}
              </div>
              {saving > 0 ? (
                <span>
                  <DiscountBadge percent={saving} /> Highest estimate · {expensive.label}
                </span>
              ) : (
                <span>Same model and settings across providers</span>
              )}
            </div>
          </div>
          <div className={styles.request}>
            <div
              className={styles.panels}
              role="group"
              aria-label="Request preview"
              data-early-click
            >
              {panels.map((name, i) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={panel === name}
                  onClick={() => setPanel(name)}
                >
                  {i === 0 ? (
                    <McpIcon size={16} />
                  ) : i === 1 ? (
                    <Icon name="code" size={16} />
                  ) : null}
                  {name}
                </button>
              ))}
            </div>
            <div className={styles.payload}>
              {panel === 'API request' ? (
                <div className={styles.languages} role="group" aria-label="API language">
                  {languages.map((l) => (
                    <button
                      type="button"
                      aria-pressed={lang === l}
                      key={l}
                      onClick={() => setLang(l)}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              ) : (
                <span>
                  {panel === 'Response' ? 'Example · selected fields' : 'MCP · free estimate'}
                </span>
              )}
              <CodePreview
                text={
                  panel === 'MCP prompt'
                    ? sample.prompt
                    : panel === 'Response'
                      ? sample.result
                      : sample.code
                }
              />
            </div>
            <div className={styles.copies} key={sample.query + lang}>
              <CopyButton
                label="Copy MCP estimate"
                text={sample.prompt}
                onCopyStart={() => setPanel('MCP prompt')}
              />
              <CopyButton
                label={'Copy ' + lang + ' estimate'}
                text={sample.code}
                onCopyStart={() => setPanel('API request')}
              />
            </div>
          </div>
          <GenerateActions quote={quote} limit={sample.limit} key={sample.query} />
        </div>
        <div className={styles.bottom}>
          <span>
            <Icon name="key" size={14} /> Setup
          </span>
          <a href="/docs/clients">Connect agent</a>
          <a href={keyHref} rel="nofollow">
            {signedIn ? 'Manage API keys' : 'Get an API key'}
          </a>
          {!quickstart && <a href={'/docs/quickstart?' + sample.query}>Quickstart</a>}
          <button type="button" onClick={() => details.current?.showModal()}>
            Pricing details
          </button>
          <a href={href}>
            Model &amp; settings <Icon name="arrow" size={15} />
          </a>
        </div>
        <dialog ref={details} className={styles.details} aria-label="Pricing details">
          <div className={styles.toolbar}>
            <h3>
              <ModelIcon modelId={model.id} inline />
              {model.name}
            </h3>
            <button
              type="button"
              aria-label="Close pricing details"
              onClick={() => details.current?.close()}
            >
              <Icon name="close" />
            </button>
          </div>
          <p>
            {rate.label} · {settingsLabel(preset)}
          </p>
          <p>
            {unit === 'output second' ? 'Published rate' : 'Estimate'}{' '}
            <b>
              {quoteLabel(quote)} / {unit}
            </b>
          </p>
          <p>
            Suggested spending cap{' '}
            {sample.limit === null ? 'unavailable' : formatUsdMicros(sample.limit)}. Recheck the
            route and limit before approving generation. Actual charges can vary.
          </p>
          <p>
            Comparisons use the same inputs. List-only routes have no executable estimate. A listed
            price does not confirm availability for your workspace.
          </p>
          <a href={rate.source} target="_blank" rel="noreferrer">
            Provider source · checked {rate.checked} ↗
          </a>
        </dialog>
      </section>
    </>
  );
}
