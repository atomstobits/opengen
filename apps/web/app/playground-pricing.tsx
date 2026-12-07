'use client';

import { expectedRateUnitsForModality, getPublishedRate } from '@media-router/catalog';
import {
  resolveRouteUpstreamModelId,
  routeDurationsForOperation,
  routePricingSourceForOperation,
  routePublishedPricingForOperation,
  routeResolutionsForOperation,
  type Catalog,
  type GenerateInput,
  type Job,
  type Model,
  type Route,
} from '@media-router/contracts';
import { Icon } from './ui';
import { formatRouteLabel, routeIdentity } from './route-identity';
export { routeIdentity };
import { eligibleReuseRoutes } from './playground-request';
import styles from './playground-pricing.module.css';

const usdFormatter = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});
export const usd = (micros: number) => `$${usdFormatter.format(micros / 1_000_000)}`;

type PublishedOutputRate = NonNullable<
  NonNullable<Route['publishedPricing']>['outputRates']
>[number];
type PublishedQuality = NonNullable<PublishedOutputRate['quality']>;

function routeDefaultQuality(
  route: Route,
  modelId: string,
  operation: GenerateInput['operation'],
): PublishedQuality | undefined {
  if (modelId.startsWith('openai/gpt-image-')) return 'medium';
  if (modelId === 'xai/grok-imagine-image-2.0') {
    if (route.deploymentId === 'xai-undisclosed' || route.deploymentId === 'fal-undisclosed') {
      return operation === 'image-edit' ? 'medium' : 'low';
    }
    if (
      route.deploymentId === 'replicate-undisclosed' ||
      route.deploymentId === 'runway-undisclosed'
    ) {
      return 'medium';
    }
  }
  return undefined;
}

function routeSupportsDraft(route: Route, modelId: string, draft: GenerateInput): boolean {
  if (!route.operations.includes(draft.operation)) return false;
  const args = draft.input;
  const allowedResolutions = routeResolutionsForOperation(route, draft.operation);
  if (
    args.resolution &&
    !allowedResolutions.some((res) => res.toLowerCase() === args.resolution!.toLowerCase())
  ) {
    return false;
  }
  const falMax = modelId === 'minimax/h3-max' && route.adapter === 'fal';
  const falH3 = modelId === 'minimax/h3' && route.adapter === 'fal';
  const allowedDurations = routeDurationsForOperation(route, draft.operation);
  if (typeof args.duration === 'number' && !falMax && !allowedDurations.includes(args.duration)) {
    return false;
  }
  if (route.adapter === 'minimax' && modelId === 'minimax/h3-max' && args.keyframes?.length) {
    return false;
  }
  if ((falMax || falH3) && (args.references?.length ?? 0) > 12) {
    return false;
  }
  if (
    (route.adapter === 'byteplus' || route.adapter === 'alibaba') &&
    args.references?.length &&
    (args.firstFrame || args.lastFrame || args.keyframes?.length)
  ) {
    return false;
  }
  return true;
}

function runwayTaskMinimumMicros(modelId: string): number {
  if (modelId === 'bytedance/seedance-2.5') return 800_000;
  if (modelId === 'bytedance/seedance-2.0' || modelId === 'bytedance/seedance-2.0-fast') {
    return 440_000;
  }
  if (modelId === 'bytedance/seedance-2.0-mini') return 280_000;
  if (modelId === 'kling/kling-4.0-flash') return 290_000;
  if (modelId === 'google/gemini-omni-1.2-flash') return 60_000;
  return 0;
}

function findPlaygroundRate(
  route: Route,
  model: Pick<Model, 'id' | 'modality'>,
  draft: GenerateInput,
):
  | {
      rate: PublishedOutputRate;
      qualified: boolean;
      approximate: boolean;
      quality?: string;
    }
  | undefined {
  if (!routeSupportsDraft(route, model.id, draft)) return undefined;
  const args = draft.input;
  const upstream = resolveRouteUpstreamModelId(route, draft.operation);
  const extraInputs = Boolean(
    args.references?.length ||
    (args.sourceVideo &&
      upstream !== 'blackforestlabs/flux-3/edit-video' &&
      upstream !== 'x-ai/grok-imagine-video/video-to-video') ||
    args.mask ||
    args.elements?.length ||
    args.keyframes?.length ||
    draft.previousJobId,
  );
  const frameSurcharge =
    Boolean(args.firstFrame || args.lastFrame) &&
    ((model.id.startsWith('xai/grok-imagine-video') &&
      route.deploymentId !== 'replicate-undisclosed') ||
      model.id.startsWith('google/gemini-omni-') ||
      (route.deploymentId === 'minimax-undisclosed' && model.id.startsWith('minimax/h3')) ||
      (route.deploymentId === 'runway-undisclosed' &&
        (model.id === 'minimax/h3' || model.id === 'minimax/h3-max')));
  const paidExpansion =
    (route.adapter === 'minimax' &&
      !upstream.startsWith('MiniMax-H3-Image') &&
      args.promptExpansion !== undefined &&
      (upstream !== 'MiniMax-H3-Max' ||
        ![false, 'none', 'disabled'].includes(args.promptExpansion))) ||
    ((model.id.startsWith('minimax/h3') ||
      model.id === 'fal/h3-max-turbo' ||
      model.id === 'pika/h3-flex') &&
      !model.id.startsWith('minimax/h3-image') &&
      ![undefined, false, 'none', 'disabled'].includes(args.promptExpansion));
  if (
    extraInputs ||
    frameSurcharge ||
    paidExpansion ||
    args.size ||
    args.draft ||
    args.draftJobId ||
    args.grounding ||
    args.layers ||
    args.thinking ||
    args.targetAudio ||
    args.shots?.length ||
    args.codec ||
    args.bitrateMode
  ) {
    return undefined;
  }
  const targetQuality = args.quality ?? routeDefaultQuality(route, model.id, draft.operation);
  const grokLowOnly =
    upstream === 'grok-imagine-image-2.0' ||
    upstream === 'xai/grok-imagine-image/v2.0/text-to-image';
  const qualified =
    args.duration !== 'auto' &&
    (!grokLowOnly ||
      ((args.count ?? 1) === 1 && (args.quality === undefined || args.quality === 'low')))
      ? getPublishedRate(route, draft.operation, args.resolution)
      : undefined;
  if (qualified) {
    return {
      rate: qualified,
      qualified: true,
      approximate: false,
      ...(targetQuality ? { quality: targetQuality } : {}),
    };
  }
  if (
    route.deploymentId === 'runway-undisclosed' &&
    model.id.startsWith('openai/gpt-image-2.5-') &&
    args.aspectRatio &&
    args.aspectRatio !== '1:1'
  ) {
    return undefined;
  }
  const allowedUnits = expectedRateUnitsForModality(model.modality);
  const publishedPricing = routePublishedPricingForOperation(route, draft.operation);
  const allRates = (publishedPricing?.outputRates ?? []).filter((entry) =>
    allowedUnits.includes(entry.unit),
  );
  const hasQualityTiers = allRates.some((entry) => entry.quality !== undefined);
  const rates = hasQualityTiers
    ? targetQuality
      ? allRates.filter((entry) => entry.quality === targetQuality)
      : []
    : allRates;
  const target = (args.resolution ?? '').toLowerCase();
  const published =
    rates.find(
      (entry) => entry.resolution.toLowerCase() === target && entry.operation === draft.operation,
    ) ??
    rates.find(
      (entry) => entry.resolution.toLowerCase() === target && entry.operation === undefined,
    ) ??
    (!target ? rates[0] : undefined);
  if (!published) return undefined;
  if (
    route.deploymentId === 'runway-undisclosed' &&
    typeof args.duration === 'number' &&
    published.unit === 'output-second' &&
    published.usdMicros * args.duration < runwayTaskMinimumMicros(model.id)
  ) {
    return undefined;
  }
  const quality = published.quality ?? targetQuality;
  return {
    rate: published,
    qualified: false,
    approximate: Boolean(published.approximate),
    ...(quality ? { quality } : {}),
  };
}

function PublishedRate({
  route,
  model,
  draft,
  details = false,
}: {
  route: Route;
  model: Pick<Model, 'id' | 'modality'>;
  draft: GenerateInput;
  details?: boolean;
}) {
  const resolved = findPlaygroundRate(route, model, draft);
  const rate = resolved?.rate;
  const tariff = routePublishedPricingForOperation(route, draft.operation);
  const pricingSource = routePricingSourceForOperation(route, draft.operation);
  const source = resolved?.qualified ? pricingSource : (tariff?.source ?? pricingSource);
  return (
    <div className={styles.rate}>
      {rate ? (
        <strong>
          {resolved?.approximate && '≈'}
          {usd(rate.usdMicros)} USD /{' '}
          {rate.unit === 'image'
            ? 'output image'
            : rate.unit === 'megapixel'
              ? 'output megapixel'
              : rate.unit === 'character-1k'
                ? '1k characters'
                : 'output second'}
          {rate.resolution ? ` · ${rate.resolution}` : ''}
        </strong>
      ) : tariff ? (
        <strong>{tariff.summary}</strong>
      ) : (
        <strong>Price unavailable for these settings</strong>
      )}
      <a href={source.url} target="_blank" rel="noreferrer">
        Price source ↗
      </a>
      {details && rate?.note && <p>{rate.note}</p>}
      {details && !resolved?.qualified && tariff && (
        <details>
          <summary>Tariff conditions</summary>
          {rate && <p>{tariff.summary}</p>}
          <ul>
            {tariff.conditions.map((condition) => (
              <li key={condition}>{condition}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function shortRateUnit(unit: PublishedOutputRate['unit']): string {
  if (unit === 'image') return 'image';
  if (unit === 'megapixel') return 'megapixel';
  if (unit === 'character-1k') return '1k chars';
  return 'second';
}

type StartingRateCandidate = {
  usdMicros: number;
  unit: PublishedOutputRate['unit'];
  approximate: boolean;
};

function pickLowerStartingRate(
  current: StartingRateCandidate | null,
  candidate: StartingRateCandidate,
): StartingRateCandidate {
  if (
    !current ||
    candidate.usdMicros < current.usdMicros ||
    (candidate.usdMicros === current.usdMicros && !candidate.approximate && current.approximate)
  ) {
    return candidate;
  }
  return current;
}

/**
 * Derives the lowest published starting rate for the active model/operation strictly from
 * `@media-router/catalog` route definitions (never hardcoded; returns null when unpriced).
 */
function lowestPublishedStartingRate(
  routes: readonly Route[],
  model: Pick<Model, 'modality'>,
  operation: GenerateInput['operation'],
): string | null {
  const allowedUnits = expectedRateUnitsForModality(model.modality);
  let best: StartingRateCandidate | null = null;
  for (const route of routes) {
    if (route.status === 'retired' || !route.operations.includes(operation)) continue;
    for (const rate of route.rates) {
      if (rate.operation !== undefined && rate.operation !== operation) continue;
      if (
        !Number.isSafeInteger(rate.usdMicros) ||
        rate.usdMicros <= 0 ||
        !allowedUnits.includes(rate.unit)
      ) {
        continue;
      }
      best = pickLowerStartingRate(best, {
        usdMicros: rate.usdMicros,
        unit: rate.unit,
        approximate: false,
      });
    }
    const published = routePublishedPricingForOperation(route, operation);
    for (const entry of published?.outputRates ?? []) {
      if (entry.operation !== undefined && entry.operation !== operation) continue;
      if (
        !Number.isSafeInteger(entry.usdMicros) ||
        entry.usdMicros <= 0 ||
        !allowedUnits.includes(entry.unit)
      ) {
        continue;
      }
      best = pickLowerStartingRate(best, {
        usdMicros: entry.usdMicros,
        unit: entry.unit,
        approximate: Boolean(entry.approximate),
      });
    }
  }
  if (!best) return null;
  return `${best.approximate ? '≈' : ''}${usd(best.usdMicros)}/${shortRateUnit(best.unit)}`;
}

export function PlaygroundPricing({
  catalog,
  model,
  routes,
  draft,
  job,
  readiness,
  mobileStatus,
  busy,
  canGenerate,
  onGenerate,
  submissionLabel = 'Generate',
  error,
  creditNotice,
  signInNotice,
}: {
  catalog: Catalog;
  model: Model;
  routes: Route[];
  draft: GenerateInput;
  job: Job | null;
  readiness: string;
  mobileStatus: string;
  busy: boolean;
  canGenerate: boolean;
  onGenerate: () => void;
  submissionLabel?: string;
  error: string;
  creditNotice?: {
    kind: 'zero-balance' | 'insufficient-balance';
    billingHref?: string;
    showByokOption?: boolean;
  };
  signInNotice?: {
    loginHref: string;
    billingEnabled: boolean;
    hasDraft: boolean;
    onNavigate?: () => void;
  };
}) {
  const active = routes.find((entry) => entry.id === draft.routeId);
  const activeIdentity = active && routeIdentity(catalog, active, draft.operation, routes);
  const direct = draft.billing === 'byok';
  const priceRoutes = eligibleReuseRoutes(
    model,
    routes,
    catalog.deployments,
    draft,
    draft.operation,
  ).filter(
    (route) =>
      route.status !== 'retired' &&
      (!draft.routeId || route.id === draft.routeId) &&
      routeSupportsDraft(route, model.id, draft),
  );
  const displayRoute =
    priceRoutes.find((route) => route.id === active?.id) ??
    (priceRoutes.length === 1 ? priceRoutes[0] : undefined);
  const displayIdentity =
    displayRoute && routeIdentity(catalog, displayRoute, draft.operation, routes);
  const resolvedRates = priceRoutes.map((route) => findPlaygroundRate(route, model, draft));
  const sources = priceRoutes.map((route, index) => {
    const pricingSource = routePricingSourceForOperation(route, draft.operation);
    const published = routePublishedPricingForOperation(route, draft.operation);
    return resolvedRates[index]?.qualified
      ? pricingSource.url
      : (published?.source.url ?? pricingSource.url);
  });
  const priceSource = sources.every((url) => url === sources[0]) ? sources[0] : undefined;
  const unit = resolvedRates[0]?.rate.unit;
  const quality = resolvedRates[0]?.quality;
  const comparable =
    resolvedRates.length > 0 &&
    resolvedRates.every(
      (entry) => entry !== undefined && entry.rate.unit === unit && entry.quality === quality,
    );
  const approximateRange = comparable && resolvedRates.some((entry) => entry!.approximate);
  const minimum = comparable
    ? Math.min(...resolvedRates.map((entry) => entry!.rate.usdMicros))
    : null;
  const maximum = comparable
    ? Math.max(...resolvedRates.map((entry) => entry!.rate.usdMicros))
    : null;
  const displayTariff = displayRoute
    ? routePublishedPricingForOperation(displayRoute, draft.operation)
    : undefined;
  const displayResolved = displayRoute ? findPlaygroundRate(displayRoute, model, draft) : undefined;

  const detailsSummary =
    !displayRoute && priceRoutes.length > 1
      ? `View ${priceRoutes.length} regional route prices`
      : 'Pricing details';
  const startingRateLabel = signInNotice?.billingEnabled
    ? lowestPublishedStartingRate(
        priceRoutes.length > 0 ? priceRoutes : routes,
        model,
        draft.operation,
      )
    : null;

  const resolvedBillingHref =
    creditNotice?.billingHref === '/billing'
      ? '/billing?topup=1&returnTo=%2Fplayground'
      : creditNotice?.billingHref;

  return (
    <section
      className={styles.pricing}
      id="playground-pricing"
      tabIndex={-1}
      aria-label={`${model.name} pricing`}
    >
      <div className={styles.summaryStrip}>
        {displayRoute ? (
          <div className={styles.rateSummary}>
            <PublishedRate route={displayRoute} model={model} draft={draft} />
            <span className={styles.routeBadge}>{formatRouteLabel(displayIdentity!)}</span>
          </div>
        ) : (
          <div className={styles.rateSummary}>
            <strong className={styles.rangeLabel}>
              {minimum !== null && maximum !== null
                ? `${approximateRange ? '≈' : ''}${usd(minimum)}${minimum === maximum ? '' : `–${usd(maximum)}`} USD / ${unit === 'image' ? 'output image' : unit === 'megapixel' ? 'output megapixel' : unit === 'character-1k' ? '1k characters' : 'output second'}${draft.input.resolution ? ` · ${draft.input.resolution}` : ''}`
                : priceRoutes.length
                  ? 'Rates vary by provider and endpoint region'
                  : 'Price unavailable for these settings'}
            </strong>
            {priceSource && minimum !== null && (
              <a href={priceSource} target="_blank" rel="noreferrer">
                Price source ↗
              </a>
            )}
          </div>
        )}

        <details className={styles.details}>
          <summary>{detailsSummary}</summary>
          <div className={styles.detailsBody}>
            {displayRoute && displayResolved?.rate.note && (
              <p className={styles.explainer}>{displayResolved.rate.note}</p>
            )}
            {displayRoute && !displayResolved?.qualified && displayTariff && (
              <div className={styles.tariffConditions}>
                {displayResolved?.rate && <p>{displayTariff.summary}</p>}
                <ul>
                  {displayTariff.conditions.map((condition) => (
                    <li key={condition}>{condition}</li>
                  ))}
                </ul>
              </div>
            )}

            {!displayRoute && priceRoutes.length > 1 && (
              <ul className={styles.routeList}>
                {priceRoutes.map((route) => {
                  const identity = routeIdentity(catalog, route, draft.operation, routes);
                  return (
                    <li key={route.id}>
                      <b>{formatRouteLabel(identity)}</b>
                      <PublishedRate route={route} model={model} draft={draft} details />
                    </li>
                  );
                })}
              </ul>
            )}

            <dl className={styles.facts}>
              <div>
                <dt>Active route selection</dt>
                <dd>
                  {activeIdentity
                    ? formatRouteLabel(activeIdentity)
                    : 'Automatic · selected at submission'}
                </dd>
              </div>
              <div>
                <dt>Billing source</dt>
                <dd>{direct ? 'Your provider account' : 'OpenGen workspace credit'}</dd>
              </div>
              {(!draft.routeId || draft.maxCostMicros != null) && (
                <div>
                  <dt>Maximum spend</dt>
                  <dd>
                    {draft.maxCostMicros != null ? `${usd(draft.maxCostMicros)} USD` : 'No cap set'}
                  </dd>
                </div>
              )}
              <div>
                <dt>Credit hold at submission</dt>
                <dd>{direct ? 'No OpenGen hold' : 'Reserved at submission'}</dd>
              </div>
              <div>
                <dt>Actual settlement</dt>
                <dd>{direct ? 'Billed by provider' : 'Shown in private result'}</dd>
              </div>
            </dl>
            <p className={styles.explainer}>
              {direct
                ? 'Your provider sets the final charge. With unknown pricing, OpenGen cannot enforce a provider charge limit.'
                : draft.routeId && draft.maxCostMicros == null
                  ? 'Published rates are list prices. Eligibility and workspace/key caps are checked at admission.'
                  : 'Published rates are list prices. Eligibility and spend caps are checked again at admission.'}
            </p>
          </div>
        </details>
      </div>

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {creditNotice && (
        <div
          className={styles.creditCallout}
          data-testid="playground-credit-callout"
          aria-live="polite"
        >
          <p>
            <strong>
              {creditNotice.kind === 'insufficient-balance'
                ? 'Insufficient workspace credit.'
                : '$0.00 available credit.'}
            </strong>{' '}
            {creditNotice.kind === 'insufficient-balance'
              ? resolvedBillingHref
                ? 'Top up your workspace credit, then try generating again.'
                : 'Add workspace credit on your gateway or switch Pay with to BYOK, then try generating again.'
              : resolvedBillingHref
                ? creditNotice.showByokOption
                  ? 'Add prepaid credit or switch Pay with to your provider account.'
                  : 'Add prepaid credit to generate with OpenGen.'
                : creditNotice.showByokOption
                  ? 'Switch Pay with to your provider account (BYOK) or fund workspace credit on your gateway.'
                  : 'Connect a provider key (BYOK) or fund workspace credit on your gateway.'}
          </p>
          {resolvedBillingHref ? (
            <a className={styles.creditAction} href={resolvedBillingHref}>
              Add workspace credit →
            </a>
          ) : (
            <a className={styles.creditAction} href="/app/providers">
              Configure provider keys (BYOK) →
            </a>
          )}
        </div>
      )}
      {signInNotice && (
        <div className={styles.signInCallout} data-testid="playground-signin-callout">
          <p>
            {signInNotice.billingEnabled ? (
              <>
                <strong>Pay as you go.</strong> Cheapest official &amp; aggregator routes
                {startingRateLabel ? ` from ${startingRateLabel}` : ''}.{' '}
                {signInNotice.hasDraft
                  ? 'Your current draft is saved through sign-in.'
                  : 'Your prompt and settings stay saved through sign-in.'}
              </>
            ) : (
              <>
                <strong>0% markup on official routes.</strong>{' '}
                {signInNotice.hasDraft
                  ? 'Your current draft is saved through sign-in.'
                  : 'Your prompt and settings stay saved through sign-in.'}
              </>
            )}
          </p>
        </div>
      )}
      <div className={styles.actionDock}>
        {(!signInNotice || error) && (
          <p className={styles.desktopStatus} role="status" aria-atomic="true">
            {error ? 'Review the request error above.' : readiness}
          </p>
        )}
        <p className={styles.mobileStatus} role="status" aria-atomic="true">
          {error ? 'Review the request error above.' : mobileStatus}
        </p>
        <div className={styles.actionRow}>
          {signInNotice ? (
            <a
              className={`button button-dark ${styles.primaryAction}`}
              href={signInNotice.loginHref}
              rel="nofollow"
              onClick={signInNotice.onNavigate}
              data-testid="playground-signin-cta"
            >
              <span>Sign up / Sign in &amp; Generate</span>
              <kbd className={styles.shortcutHint} aria-hidden="true">
                ⌘↵
              </kbd>
              <Icon name="arrow" size={14} />
            </a>
          ) : (
            <button
              className="button button-dark"
              type="button"
              disabled={busy || !canGenerate}
              onClick={onGenerate}
            >
              {busy ? 'Submitting…' : submissionLabel}
              {!busy && canGenerate && (
                <kbd className={styles.shortcutHint} aria-hidden="true">
                  ⌘↵
                </kbd>
              )}
              <Icon name="arrow" size={14} />
            </button>
          )}
        </div>
        <nav className={styles.jumps} aria-label="Playground sections">
          <a href="#playground-input">Input</a>
          <a href="#playground-pricing">Pricing</a>
          <a href="#playground-account">Account</a>
          <a href="#playground-result">
            Result{job ? ` · ${job.status.replaceAll('-', ' ')}` : ''}
          </a>
        </nav>
      </div>
    </section>
  );
}
