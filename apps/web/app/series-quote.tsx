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
import { useAgentSetup } from './agent-setup';
import { ModelIcon, ProviderIcon, McpIcon } from './brand-icons';
import { trackClientEvent } from './edition-analytics';
import { buildLoginHref, useHeaderSession } from './header-session';
import {
  buildSeriesHeroSignedInState,
  buildSeriesHeroSignupState,
  isSeriesEstimateFreeOffer,
  resolveSeriesPlaygroundHref,
} from './series-signup-cta';
import { generationSignupLabel, signupLabel, SignupNote, usePublicSignup } from './signup-offer';
import { Icon } from './ui';
import {
  SelectedVariantContext,
  useSelectedVariantParam,
  useSelectedOperationParam,
} from './series-query-sync';
import { playgroundHref, samplePlaygroundHref } from './links';
import { discountColor, discountLabel } from './price-discount';
import { Field, ModelSelect } from './price-controls';
import { formatRouteUnitPrice } from './route-pricing-comparison';
import {
  cheapest,
  playgroundRoute,
  quoteLabel,
  savings,
  seriesEstimates,
  resolveSampleQuote,
  settingsLabel,
  unitLabel,
  type Estimate,
  type Saving,
} from './series-estimates';
import type { HomeModel, HomeRate } from './home-price-data';
import { webEditionClient } from '@opengen/web-edition/client';
import styles from './series-quote.module.css';

type SeriesState = ReturnType<typeof seriesEstimates> & {
  seriesId?: string;
  models: HomeModel[];
  modelId: string;
  operation?: Operation;
  quote?: Estimate;
  choose: (modelId: string, operation?: Operation, quote?: Estimate) => void;
  compare: (saving: Saving) => void;
  openAgentSetup: ReturnType<typeof useAgentSetup>['open'];
};
const SeriesContext = createContext<SeriesState | null>(null);
export function useSeriesQuote() {
  const value = useContext(SeriesContext);
  if (!value) throw new Error('Missing series pricing context');
  return value;
}

export function SeriesPricing({
  seriesId,
  models,
  ids,
  children,
}: {
  seriesId?: string;
  models: HomeModel[];
  ids: readonly string[];
  children: ReactNode;
}) {
  const setup = useAgentSetup();
  const prices = useMemo(() => seriesEstimates(models), [models]);
  const defaultId = prices.lowest?.model.id ?? ids[0]!;
  const singleModelId = ids.length === 1 ? ids[0] : undefined;
  const queryId = useSelectedVariantParam(ids);
  const queryOperation = useSelectedOperationParam();
  const [selection, setSelection] = useState<{
    modelId: string;
    explicit: boolean;
    operation?: Operation;
    quote?: Estimate;
  }>({ modelId: defaultId, explicit: false });
  const [diff, setDiff] = useState<Saving>();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    // A section jump can emit popstate. Only restore on a new query, so a
    // click on #connect keeps the variant, operation and settings just chosen.
    let previousSearch: string | undefined;
    const restore = () => {
      if (previousSearch === window.location.search) return;
      previousSearch = window.location.search;
      const sampleModelId = queryId ?? singleModelId;
      setSelection({
        quote: resolveSampleQuote(
          models.find((m) => m.id === sampleModelId),
          new URLSearchParams(window.location.search),
          { allowImplicitVariant: singleModelId !== undefined },
        ),
        modelId: queryId ?? defaultId,
        operation: queryOperation,
        explicit: queryId !== undefined,
      });
    };
    restore();
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [queryId, singleModelId, queryOperation, defaultId, models]);
  useEffect(() => {
    if (diff) dialog.current?.showModal();
  }, [diff]);
  const quote = selection.quote ?? prices.starts.get(selection.modelId);
  function choose(modelId: string, operation?: Operation, next?: Estimate) {
    // The page also links to variants that are retired. They have no price to choose.
    if (!ids.includes(modelId)) return;
    setSelection({
      explicit: true,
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
      value={{
        ...prices,
        seriesId,
        models,
        ...selection,
        quote,
        choose,
        compare: setDiff,
        openAgentSetup: setup.open,
      }}
    >
      <SelectedVariantContext.Provider value={selection.explicit ? selection.modelId : undefined}>
        {children}
      </SelectedVariantContext.Provider>
      {setup.dialog}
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
              <h2 id="rate-comparison">
                <ModelIcon modelId={diff.model.id} inline />
                {diff.model.name} rates
              </h2>
              <button
                type="button"
                aria-label="Close comparison"
                onClick={() => dialog.current?.close()}
              >
                <Icon name="close" />
              </button>
            </div>
            <p>
              <strong style={{ color: discountColor(diff.percent) }}>
                {discountLabel(diff.percent)} the higher list rate
              </strong>{' '}
              · {operationLabel(diff.model.operation)} · {settingsLabel(diff.preset)}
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
              These prices are for the same variant and settings, and ≈ marks an estimate. Final
              charges can vary with usage.{' '}
              {diff.listOnly && 'The lower price is listed for comparison only.'}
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
    discountLabel(d.percent) +
    (d.listOnly ? ' · list only' : d.preset.resolution ? ' at ' + d.preset.resolution : '')
  );
}

const usualVideo = (price: string) => `About ${price} for 5 seconds in 1080p`;

export function SeriesHighlights({
  fallback,
  usualVideoPrice,
}: {
  fallback?: string;
  usualVideoPrice?: string;
}) {
  const { lowest, biggest, compare, choose } = useSeriesQuote();
  if (!lowest)
    return (
      <div className={styles.highlights}>
        {usualVideoPrice
          ? usualVideo(usualVideoPrice)
          : fallback
            ? 'From ' + fallback
            : 'See provider pricing'}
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
          <ModelIcon modelId={model.id} size={15} inline />
          {model.name} · {settingsLabel(preset)} · {rate.label}
        </small>
      </a>
      {biggest && (
        <button
          aria-haspopup="dialog"
          data-early-click="open"
          title={savingTitle(biggest)}
          onClick={() => compare(biggest)}
        >
          <span>
            {biggest.percent < 1 ? 'Save ' : 'Save up to '}
            <b style={{ color: discountColor(biggest.percent) }}>
              {biggest.percent < 1 ? '<1' : biggest.percent}%
            </b>{' '}
            <span aria-hidden="true">ⓘ</span>
          </span>
          <small>
            <ModelIcon modelId={biggest.model.id} size={15} inline />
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
        <ModelIcon modelId={id} size={17} />
        <strong>{name}</strong>
        <b>{start ? quoteLabel(start) : '—'}</b>
        <small>{start ? settingsLabel(start.preset) : 'See details'}</small>
      </a>
      {d && (
        <button
          className={styles.badge}
          data-early-click="open"
          style={{ color: discountColor(d.percent) }}
          title={savingTitle(d)}
          aria-haspopup="dialog"
          aria-label={
            'Compare ' + name + ' list rates, ' + discountLabel(d.percent) + ', ' + savingTitle(d)
          }
          onClick={() => compare(d)}
        >
          {savingLabel(d)}
        </button>
      )}
    </div>
  );
}

export function PlaygroundLink({
  quote,
  surface = 'quick_estimate',
  cta = 'open_playground',
  children,
}: {
  quote: Estimate;
  surface?: string;
  cta?: string;
  children: ReactNode;
}) {
  const { seriesId } = useSeriesQuote();
  const headerSession = useHeaderSession();
  const signedIn = Boolean(
    headerSession?.session?.authenticated && !headerSession?.checkingAuthority,
  );
  const { model, preset } = quote;
  const rate = playgroundRoute(quote, webEditionClient.useRoutePromotionMatcher?.());
  return (
    <a
      className={styles.primary}
      href={samplePlaygroundHref(model.id, rate.id, model.operation, preset)}
      rel="nofollow"
      onClick={() =>
        trackClientEvent('series_cta_clicked', {
          cta,
          surface,
          series_id: seriesId ?? model.id,
          model_id: model.id,
          signed_in: signedIn,
        })
      }
    >
      {children}
      <Icon name="arrow" size={16} />
    </a>
  );
}

export function QuickEstimate({ usualVideoPrice }: { usualVideoPrice?: string }) {
  const {
    seriesId,
    models,
    modelId,
    operation,
    quote,
    starts,
    discounts,
    lowest,
    compare,
    choose,
  } = useSeriesQuote();
  const headerSession = useHeaderSession();
  const signedIn = Boolean(
    headerSession?.session?.authenticated && !headerSession?.checkingAuthority,
  );
  const matchOffer = webEditionClient.useRoutePromotionMatcher?.();
  if (!quote || !lowest || (operation && operation !== quote.model.operation))
    return (
      <section id="estimate" className={styles.card} aria-labelledby="estimate-title">
        <h2 id="estimate-title">Pricing details</h2>
        <p>
          {usualVideoPrice
            ? `${usualVideo(usualVideoPrice)}. The final price depends on what the job uses. Open the Playground for an estimate.`
            : 'The price depends on your request. See the provider rates below, or open the Playground for an estimate.'}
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
      </section>
    );
  const { model, preset, rate } = quote;
  const linked = playgroundRoute(quote, matchOffer);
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
    : preset.maxDurationSeconds
      ? 'maxDurationSeconds'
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
                    {d ? ', ' + discountLabel(d.percent) + ', ' + savingTitle(d) : ''}
                  </span>
                </span>
                {d && (
                  <em style={{ color: discountColor(d.percent) }} title={savingTitle(d)}>
                    {savingLabel(d)}
                  </em>
                )}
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
                (p) =>
                  p.duration === preset.duration &&
                  p.maxDurationSeconds === preset.maxDurationSeconds &&
                  p.quality === preset.quality,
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
                  : secondary === 'maxDurationSeconds'
                    ? 'Max duration'
                    : 'Duration'
            }
            options={[...new Set(sameSize.map((p) => String(p[secondary])))]}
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
          <button
            aria-haspopup="dialog"
            className={styles.badge}
            data-early-click="open"
            title={savingTitle(matched)}
            style={{ color: discountColor(matched.percent) }}
            onClick={() => compare(matched)}
          >
            {discountLabel(matched.percent)}
          </button>
        )}
        {overall ? (
          models.length > 1 ? (
            <a href="#providers" className={styles.best}>
              <Icon name="check" size={14} />
              {'Lowest of ' + models.length + ' variants'}
            </a>
          ) : (
            <span className={styles.best}>
              <Icon name="check" size={14} />
              Lowest estimate
            </span>
          )
        ) : (
          <button className={styles.best} onClick={() => select(reset)}>
            {min ? 'Lowest overall' : 'Variant minimum'} · {quoteLabel(reset)} ↺
          </button>
        )}
      </div>
      <div className={styles.actions}>
        <PlaygroundLink quote={quote} surface="quick_estimate" cta="open_playground">
          Playground
        </PlaygroundLink>
        <a
          href="#connect"
          className={styles.secondary}
          onClick={() => {
            choose(quote.model.id, quote.model.operation, quote);
            trackClientEvent('series_cta_clicked', {
              cta: 'jump_connect',
              surface: 'quick_estimate',
              series_id: seriesId ?? quote.model.id,
              model_id: quote.model.id,
              signed_in: signedIn,
            });
          }}
        >
          <McpIcon size={17} />
          MCP &amp; API
        </a>
      </div>
      {linked.id !== rate.id && (
        <div className={styles.summary}>
          The Playground opens {linked.label}, which costs less with the current offer.
        </div>
      )}
    </section>
  );
}

export function SeriesSignup() {
  const { seriesId, modelId, operation, quote, openAgentSetup } = useSeriesQuote();
  const headerSession = useHeaderSession();
  const initialSignup = usePublicSignup();
  const promotionBanner = webEditionClient.usePromotionBanner?.() ?? null;
  const promotionsPending = webEditionClient.usePromotionsPending?.() ?? false;
  const matchOffer = webEditionClient.useRoutePromotionMatcher?.();
  const checkingAuthority = Boolean(headerSession?.checkingAuthority);
  const authenticated = Boolean(headerSession?.session?.authenticated && !checkingAuthority);
  const oidcDisabled = Boolean(headerSession?.session && !headerSession.session.oidcEnabled);
  const targetModelId = modelId;
  const targetReturnTo = resolveSeriesPlaygroundHref({
    modelId,
    operation,
    quote,
    matchOffer,
  });
  const currentModelHasFreeOffer = isSeriesEstimateFreeOffer({
    modelId,
    operation,
    quote,
    matchOffer,
  });
  const cta = buildSeriesHeroSignupState({
    edition: webEditionClient.edition,
    authenticated,
    checkingAuthority,
    oidcDisabled,
    apiKeyHref: buildLoginHref({ returnTo: '/app/keys' }),
    defaultSignupHref: buildLoginHref({ returnTo: targetReturnTo }),
    initialSignup,
    promotionBanner,
    promotionsPending,
    labels: {
      signup: signupLabel,
      generationSignup: generationSignupLabel,
      apiKey: 'Get free API key',
    },
  });
  const signedInCta = buildSeriesHeroSignedInState({
    edition: webEditionClient.edition,
    authenticated,
    checkingAuthority,
    playgroundHref: targetReturnTo,
    currentModelHasFreeOffer,
    promotionBanner,
    promotionsPending,
    balanceMicros: headerSession?.balance?.availableMicros ?? null,
    balanceStatus: headerSession?.balanceStatus ?? 'idle',
  });
  const primaryCtaKey = cta.offer
    ? 'sign_up_free'
    : webEditionClient.edition === 'ee' && !oidcDisabled
      ? 'sign_up'
      : 'get_api_key';
  const stateAttr = cta.visible ? 'signed-out' : signedInCta.visible ? 'signed-in' : 'checking';
  const reserveNoteSlot =
    cta.showSignupNote ||
    signedInCta.showNoteSlot ||
    (stateAttr === 'checking' && webEditionClient.edition === 'ee');
  const freeUnitsLabel = `${signedInCta.freeRemainingUnits} free ${signedInCta.freeRemainingUnits === 1 ? 'generation' : 'generations'}`;
  return (
    <div
      className="series-hero-cta"
      data-state={stateAttr}
      data-note-slot={reserveNoteSlot ? 'true' : 'false'}
      aria-hidden={(!cta.visible && !signedInCta.visible) || undefined}
    >
      {cta.visible ? (
        <>
          <a
            className="button button-dark series-signup-cta"
            href={cta.href}
            rel={cta.nofollow ? 'nofollow' : undefined}
            data-testid="series-hero-reassurance"
            onClick={() =>
              trackClientEvent('series_cta_clicked', {
                cta: primaryCtaKey,
                surface: 'hero',
                series_id: seriesId ?? targetModelId,
                model_id: targetModelId,
                signed_in: false,
              })
            }
          >
            {cta.label} <Icon name="arrow" size={16} />
          </a>
          <button
            type="button"
            className="button button-outline series-connect-cta"
            aria-haspopup="dialog"
            data-testid="series-hero-connect-mcp"
            onClick={(event) => {
              trackClientEvent('series_cta_clicked', {
                cta: 'connect_mcp',
                surface: 'hero',
                series_id: seriesId ?? targetModelId,
                model_id: targetModelId,
                signed_in: false,
              });
              openAgentSetup(event.currentTarget, false, 'workspace');
            }}
          >
            <McpIcon size={15} />
            Connect Claude / ChatGPT
          </button>
          {cta.showSignupNote && <SignupNote offer={cta.offer} />}
        </>
      ) : signedInCta.visible ? (
        <>
          <a
            className="button button-dark series-signup-cta"
            href={signedInCta.primaryHref}
            rel="nofollow"
            data-testid="series-hero-playground"
            onClick={() =>
              trackClientEvent('series_cta_clicked', {
                cta: signedInCta.primaryCtaKey,
                surface: 'hero',
                series_id: seriesId ?? targetModelId,
                model_id: targetModelId,
                signed_in: true,
              })
            }
          >
            {signedInCta.primaryLabel} <Icon name="arrow" size={16} />
          </a>
          <button
            type="button"
            className="button button-outline series-connect-cta"
            aria-haspopup="dialog"
            data-testid="series-hero-connect-mcp"
            onClick={(event) => {
              trackClientEvent('series_cta_clicked', {
                cta: 'connect_mcp',
                surface: 'hero',
                series_id: seriesId ?? targetModelId,
                model_id: targetModelId,
                signed_in: true,
              });
              openAgentSetup(event.currentTarget, false, 'workspace');
            }}
          >
            <McpIcon size={15} />
            Connect Claude / ChatGPT
          </button>
          {signedInCta.showNoteSlot && (
            <span className="generation-signup-note" data-testid="series-hero-signedin-note">
              {signedInCta.noteKind === 'free_current' ? (
                <>{freeUnitsLabel} ready · No card needed</>
              ) : signedInCta.noteKind === 'free_other' && signedInCta.freeOfferHref ? (
                <a
                  className="series-hero-note-link"
                  href={signedInCta.freeOfferHref}
                  rel="nofollow"
                  title={signedInCta.freeOfferHeadline ?? `${freeUnitsLabel} ready`}
                  data-testid="series-hero-free-offer"
                  onClick={() =>
                    trackClientEvent('series_cta_clicked', {
                      cta: 'open_free_playground',
                      surface: 'hero',
                      series_id: seriesId ?? targetModelId,
                      model_id: targetModelId,
                      signed_in: true,
                    })
                  }
                >
                  {freeUnitsLabel} ready · Try free →
                </a>
              ) : signedInCta.noteKind === 'zero_balance' ? (
                <>
                  <a
                    className="series-hero-note-link"
                    href="/app/providers"
                    rel="nofollow"
                    data-testid="series-hero-byok-link"
                    onClick={() =>
                      trackClientEvent('series_cta_clicked', {
                        cta: 'open_byok',
                        surface: 'hero',
                        series_id: seriesId ?? targetModelId,
                        model_id: targetModelId,
                        signed_in: true,
                      })
                    }
                  >
                    Use own key (BYOK)
                  </a>
                  <span className="series-hero-note-sep" aria-hidden="true">
                    ·
                  </span>
                  <a
                    className="series-hero-note-link"
                    href={signedInCta.billingHref}
                    rel="nofollow"
                    data-testid="series-hero-billing-link"
                    onClick={() =>
                      trackClientEvent('series_cta_clicked', {
                        cta: 'add_credit',
                        surface: 'hero',
                        series_id: seriesId ?? targetModelId,
                        model_id: targetModelId,
                        signed_in: true,
                      })
                    }
                  >
                    Add credit
                  </a>
                </>
              ) : (
                <>Pay-as-you-go · No subscription</>
              )}
            </span>
          )}
        </>
      ) : null}
    </div>
  );
}

export function SeriesMobileStickyBar() {
  const { seriesId, models, modelId, operation, quote, lowest } = useSeriesQuote();
  const headerSession = useHeaderSession();
  const signedIn = Boolean(
    headerSession?.session?.authenticated && !headerSession?.checkingAuthority,
  );
  const [visible, setVisible] = useState(false);
  const matchOffer = webEditionClient.useRoutePromotionMatcher?.();

  const hasOperationMismatch = Boolean(
    operation && (!quote || operation !== quote.model.operation),
  );

  useEffect(() => {
    const estimateEl = document.getElementById('estimate');
    if (estimateEl && typeof IntersectionObserver !== 'undefined') {
      const observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          setVisible(!entry.isIntersecting && entry.boundingClientRect.bottom < 40);
        },
        { threshold: 0 },
      );
      observer.observe(estimateEl);
      return () => observer.disconnect();
    }
    const onScroll = () => setVisible(window.scrollY > 420);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [hasOperationMismatch, quote?.model.id, operation]);

  if (hasOperationMismatch && operation) {
    const selectedModel = models.find((m) => m.id === modelId);
    const displayName = selectedModel?.name ?? modelId;
    const href = playgroundHref(modelId, undefined, operation);
    return (
      <div
        className={styles.mobileStickyBar}
        data-visible={visible ? 'true' : 'false'}
        data-testid="series-mobile-sticky-cta"
        aria-hidden={!visible}
      >
        <div className={styles.stickyMeta}>
          <strong className={styles.stickyModel}>
            <ModelIcon modelId={modelId} size={15} inline />
            <span>{displayName}</span>
          </strong>
          <span className={styles.stickySub}>{operationLabel(operation)} · No subscription</span>
        </div>
        <a
          className={styles.stickyPrimary}
          href={href}
          tabIndex={visible ? 0 : -1}
          onClick={() =>
            trackClientEvent('series_cta_clicked', {
              cta: 'open_playground',
              surface: 'mobile_sticky',
              series_id: seriesId ?? modelId,
              model_id: modelId,
              signed_in: signedIn,
            })
          }
        >
          <span>Playground</span>
          <Icon name="arrow" size={14} />
        </a>
      </div>
    );
  }

  const active = quote ?? lowest;
  if (!active) return null;

  const { model, preset, rate } = active;
  const saving = savings(model, [preset], rate.id);
  const { id: routeId } = playgroundRoute(active, matchOffer);
  const href = samplePlaygroundHref(model.id, routeId, model.operation, preset);

  return (
    <div
      className={styles.mobileStickyBar}
      data-visible={visible ? 'true' : 'false'}
      data-testid="series-mobile-sticky-cta"
      aria-hidden={!visible}
    >
      <div className={styles.stickyMeta}>
        <strong className={styles.stickyModel}>
          <ModelIcon modelId={model.id} size={15} inline />
          <span>{model.name}</span>
          <em>{quoteLabel(active)}</em>
        </strong>
        <span className={styles.stickySub}>
          {saving ? (
            <>
              <b style={{ color: discountColor(saving.percent) }}>
                {discountLabel(saving.percent)}
              </b>{' '}
              · No subscription
            </>
          ) : (
            <>{rate.label} · No subscription</>
          )}
        </span>
      </div>
      <a
        className={styles.stickyPrimary}
        href={href}
        tabIndex={visible ? 0 : -1}
        onClick={() =>
          trackClientEvent('series_cta_clicked', {
            cta: 'open_playground',
            surface: 'mobile_sticky',
            series_id: seriesId ?? model.id,
            model_id: model.id,
            signed_in: signedIn,
          })
        }
      >
        <span>Playground</span>
        <Icon name="arrow" size={14} />
      </a>
    </div>
  );
}
