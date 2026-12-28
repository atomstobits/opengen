'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { catalog as defaultCatalog } from '@media-router/catalog/data';
import { getGenerationDefinition } from '@media-router/contracts/generation';
import {
  resolveCatalogRoute,
  routePricingSourceForOperation,
  type Catalog,
  type ComparisonChild,
  type ComparisonJob,
  type ComparisonRun,
  type ComparisonSummary,
  type Job,
  type Route,
} from '@media-router/contracts';
import { CopyForAgentButton } from '../../agent-copy-button';
import { GatewayAccess, readCachedBrowserSession, type BrowserSession } from '../../gateway-access';
import { playgroundHref } from '../../links';
import { buildLoginHref } from '../../login-href';
import {
  consumeComparisonPromptHandoff,
  peekComparisonPromptHandoff,
  writeComparisonPromptHandoff,
} from '../../playground-prefill';
import {
  clearRecovery,
  readRecovery,
  recoveryContext,
  recoveryKey,
  writeRecovery,
  type RecoveryContext,
} from '../../playground-recovery';
import { moneyMicros, sumMicros } from '../../dashboard/activity-view';
import { formatUsdPrice } from '../../format-usd';
import { formatDisclosedRegion } from '../../route-identity';
import {
  buildFreeOfferDraft,
  formatFreeOfferActionLabel,
  formatFreeOfferSwitchNotice,
  parsePlaygroundFreeOffer,
  writeFreeOfferHandoff,
  type ResolvedPlaygroundFreeOffer,
} from '../../playground-free-offer';
import {
  pageError,
  RequestError,
  signInExpiredMessage,
  useSignInExpired,
} from '../../sign-in-expired';
import styles from './comparison.module.css';

const runPath = (id: string) => `/v1/comparisons/${encodeURIComponent(id)}`;
const lookupPath = (idempotencyKey: string) =>
  `/v1/comparisons/lookup?idempotencyKey=${encodeURIComponent(idempotencyKey)}`;
const isRunId = (value: unknown): value is string =>
  typeof value === 'string' && /^[\da-f-]{36}$/i.test(value);

interface PendingComparisonSubmission {
  idempotencyKey: string;
  prompt: string;
  routeIds: [string, string];
}

const isPendingSubmission = (value: unknown): value is PendingComparisonSubmission => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.idempotencyKey === 'string' &&
    candidate.idempotencyKey.length >= 1 &&
    candidate.idempotencyKey.length <= 200 &&
    typeof candidate.prompt === 'string' &&
    candidate.prompt.trim().length >= 1 &&
    Array.isArray(candidate.routeIds) &&
    candidate.routeIds.length === 2 &&
    typeof candidate.routeIds[0] === 'string' &&
    candidate.routeIds[0].length > 0 &&
    typeof candidate.routeIds[1] === 'string' &&
    candidate.routeIds[1].length > 0
  );
};

const canAdvance = (job: Job) =>
  ['queued', 'submitting', 'running'].includes(job.status) ||
  (job.status === 'succeeded' &&
    ['pending', 'partial', 'unverified'].includes(job.deliveryStatus ?? '')) ||
  (job.status === 'succeeded' && job.settledMicros === null);

const isDefiniteRejection = (error: unknown): boolean =>
  error instanceof GatewayError &&
  error.status >= 400 &&
  error.status < 500 &&
  error.status !== 408 &&
  error.status !== 409 &&
  error.status !== 429;

class GatewayError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly freeOffer?: unknown,
  ) {
    super(message);
  }
}

function routeChoice(catalog: Catalog, route: Route) {
  const model = catalog.models.find((item) => item.id === route.modelId);
  const deployment = catalog.deployments.find((item) => item.id === route.deploymentId);
  const provider = catalog.providers.find((item) => item.id === deployment?.providerId);
  const official = Boolean(
    model && deployment && model.authorProviderIds.includes(deployment.providerId),
  );
  const modelName = model?.name ?? route.modelId;
  const providerLabel = [
    provider?.name ?? 'Provider',
    route.providerModelName && route.providerModelName !== modelName
      ? route.providerModelName
      : undefined,
    route.feature?.label,
  ]
    .filter(Boolean)
    .join(' · ');
  const region = formatDisclosedRegion(deployment?.endpointRegion);
  const resolution = getGenerationDefinition(route.modelId, 'text-to-image')?.defaults.resolution;
  const rate = route.rates.find(
    (entry) =>
      entry.resolution === resolution &&
      entry.unit === 'image' &&
      (entry.operation === undefined || entry.operation === 'text-to-image'),
  );
  return { route, modelName, providerLabel, region, rate, resolution, official };
}

type Choice = ReturnType<typeof routeChoice>;

export interface ComparisonPrefill {
  hasPrefill: boolean;
  routeIds?: [string, string];
  settingsNote?: string;
}

export function parseComparisonPrefillSearch(
  search: string,
  catalog: Catalog,
  fallbackRoutes: readonly string[] = [],
): ComparisonPrefill {
  const normalizedSearch = search.startsWith('?') ? search.slice(1) : search;
  if (!normalizedSearch) return { hasPrefill: false };
  const params = new URLSearchParams(normalizedSearch);
  // Private prompts are transferred via tab-scoped sessionStorage (playground-prefill.ts),
  // never read from GET query strings.
  const rawRoutes = params.get('routes');
  const rawSettings = params.get('settings');
  const parsedRoutes = (rawRoutes ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => resolveCatalogRoute(catalog, entry)?.route.id ?? entry);
  let routeIds: [string, string] | undefined;
  if (parsedRoutes.length >= 2) {
    routeIds = [parsedRoutes[0]!, parsedRoutes[1]!];
  } else if (parsedRoutes.length === 1) {
    const first = parsedRoutes[0]!;
    const second = fallbackRoutes.find((id) => id && id !== first) ?? '';
    routeIds = [first, second];
  }
  const settingsNote =
    rawSettings !== null && rawSettings.trim().length > 0 ? rawSettings.trim() : undefined;
  const hasPrefill = Boolean(routeIds !== undefined);
  return {
    hasPrefill,
    ...(routeIds !== undefined ? { routeIds } : {}),
    ...(settingsNote !== undefined ? { settingsNote } : {}),
  };
}

export function shouldAutoRestoreSavedComparisonRun({
  pending,
  legacyPending,
  search,
  hasHandoffPrompt = false,
}: {
  pending: unknown;
  legacyPending: unknown;
  search: string;
  hasHandoffPrompt?: boolean;
}): boolean {
  if (pending || legacyPending || hasHandoffPrompt) return false;
  const normalizedSearch = search.startsWith('?') ? search.slice(1) : search;
  if (!normalizedSearch) return true;
  const params = new URLSearchParams(normalizedSearch);
  const hasRoutes = Boolean(
    params
      .get('routes')
      ?.split(',')
      .map((entry) => entry.trim())
      .filter(Boolean).length,
  );
  return !hasRoutes;
}

/** This page with its two routes chosen, for coming back after sign-in. */
const comparisonHref = ([first, second]: readonly [string, string]) =>
  first && second
    ? `/playground/compare?routes=${encodeURIComponent(first)},${encodeURIComponent(second)}`
    : '/playground/compare';

export function areComparisonRoutesDistinct(
  first?: { route: { id: string } },
  second?: { route: { id: string } },
): boolean {
  return Boolean(first && second && first.route.id !== second.route.id);
}

export function PrivateComparison({
  catalog = defaultCatalog,
  initialSearch,
}: {
  catalog?: Catalog;
  initialSearch?: string;
}) {
  const [session, setSession] = useState<BrowserSession>(
    () => readCachedBrowserSession() ?? { authenticated: false },
  );
  const { expired: signInExpired, observe: observeSignIn } = useSignInExpired();
  const preAuthEdits = useRef<{ prompt?: string; routeIds?: [string, string] }>({});
  const active = Boolean(session.authenticated && !session.checkingAuthority);
  const context = recoveryContext(
    { ...session, authenticated: active || session.checkingAuthority === true },
    'comparison',
    'text-to-image',
  );
  useEffect(() => {
    if (active) {
      // Clear carried pre-auth edits after the authenticated workspace initializes so
      // a subsequent sign-out or workspace switch never reuses them.
      preAuthEdits.current = {};
    }
  }, [active]);
  const choices = useMemo(
    () =>
      catalog.routes
        .filter(
          (route) =>
            route.status !== 'retired' &&
            route.adapter &&
            route.operations.includes('text-to-image'),
        )
        .map((route) => routeChoice(catalog, route))
        .filter((choice) => choice.rate !== undefined)
        .sort((left, right) => Number(right.official) - Number(left.official)),
    [catalog],
  );

  return (
    <>
      {!active && (
        <PublicComparisonPreview
          catalog={catalog}
          choices={choices}
          checkingAuthority={Boolean(session.checkingAuthority)}
          signInExpired={signInExpired}
          initialSearch={initialSearch}
          onDraftEdit={(patch) => {
            preAuthEdits.current = { ...preAuthEdits.current, ...patch };
          }}
        />
      )}
      {context && context.scopes.includes('read') && (
        <ComparisonWorkspace
          key={JSON.stringify([context.workspaceId, context.recoveryScope, context.scopes])}
          catalog={catalog}
          context={context}
          choices={choices}
          active={active}
          initialSearch={initialSearch}
          initialPreAuthDraft={preAuthEdits.current}
        />
      )}
      {active && context && !context.scopes.includes('read') && (
        <p role="status">This workspace session needs read access to open comparisons.</p>
      )}
      <div className={styles.accessFooter}>
        <GatewayAccess
          compact
          onChange={() => {}}
          onSession={(next) => {
            observeSignIn(next);
            setSession(next);
          }}
        />
      </div>
    </>
  );
}

const DEFAULT_COMPARE_SAMPLE_PROMPT =
  'A handcrafted ceramic pour-over coffee dripper on a sunlit walnut counter, soft morning steam, 85mm editorial studio photo.';

function findProviderPricePair(choices: Choice[]): [string, string] | null {
  const byModel = new Map<string, Choice[]>();
  for (const choice of choices) {
    const bucket = byModel.get(choice.route.modelId) ?? [];
    bucket.push(choice);
    byModel.set(choice.route.modelId, bucket);
  }
  let best: { spread: number; pair: [string, string] } | null = null;
  for (const list of byModel.values()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort(
      (a, b) => (a.rate?.usdMicros ?? Infinity) - (b.rate?.usdMicros ?? Infinity),
    );
    const cheapest = sorted[0]!;
    const priciest = sorted[sorted.length - 1]!;
    const spread = (priciest.rate?.usdMicros ?? 0) - (cheapest.rate?.usdMicros ?? 0);
    if (spread > 0 && (!best || spread > best.spread)) {
      best = { spread, pair: [cheapest.route.id, priciest.route.id] };
    }
  }
  return best?.pair ?? null;
}

function PublicComparisonPreview({
  catalog,
  choices,
  checkingAuthority,
  signInExpired,
  initialSearch,
  onDraftEdit,
}: {
  catalog: Catalog;
  choices: Choice[];
  checkingAuthority: boolean;
  signInExpired: boolean;
  initialSearch?: string;
  onDraftEdit?: (patch: { prompt?: string; routeIds?: [string, string] }) => void;
}) {
  const canonicalRouteId = (id?: string) =>
    (id ? resolveCatalogRoute(catalog, id)?.route.id : undefined) ?? id;
  const crossModelPair: [string, string] = [
    choices[0]?.route.id ?? '',
    choices.find((choice) => choice.route.modelId !== choices[0]?.route.modelId)?.route.id ??
      choices.find((choice) => choice.route.id !== choices[0]?.route.id)?.route.id ??
      '',
  ];
  const providerSpreadPair = useMemo(() => findProviderPricePair(choices), [choices]);
  const initialPrefill = parseComparisonPrefillSearch(
    initialSearch ?? (typeof window !== 'undefined' ? window.location.search : ''),
    catalog,
    choices.map((choice) => choice.route.id),
  );
  const [hydrated, setHydrated] = useState(false);
  const [prompt, setPrompt] = useState(DEFAULT_COMPARE_SAMPLE_PROMPT);
  const userEditedPrompt = useRef(false);
  const [routeIds, setRouteIds] = useState<[string, string]>(
    initialPrefill.routeIds ?? crossModelPair,
  );
  useEffect(() => {
    setHydrated(true);
    if (userEditedPrompt.current) return;
    const incoming = peekComparisonPromptHandoff({
      routeIds: initialPrefill.routeIds,
    });
    if (incoming) {
      setPrompt(incoming);
    }
    // Restore incoming Playground handoff once after hydration before seeding the sample.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const selected = routeIds.map((id) =>
    choices.find((item) => item.route.id === canonicalRouteId(id)),
  );
  const distinct = areComparisonRoutesDistinct(selected[0], selected[1]);
  const firstRate = selected[0]?.rate?.usdMicros ?? null;
  const secondRate = selected[1]?.rate?.usdMicros ?? null;
  const combinedListedMicros =
    distinct && firstRate !== null && secondRate !== null ? firstRate + secondRate : null;
  const savingsInfo =
    distinct && firstRate !== null && secondRate !== null && firstRate !== secondRate
      ? (() => {
          const cheaper = firstRate < secondRate ? selected[0]! : selected[1]!;
          const pricier = firstRate < secondRate ? selected[1]! : selected[0]!;
          const low = Math.min(firstRate, secondRate);
          const high = Math.max(firstRate, secondRate);
          const percent = Math.round(((high - low) / high) * 100);
          return {
            cheaper,
            pricier,
            percent,
            sameModel: cheaper.route.modelId === pricier.route.modelId,
          };
        })()
      : null;

  const returnTo = comparisonHref(routeIds);
  /** Both sign-in links bring back the prompt and routes that this preview shows. */
  const keepDraft = () => {
    if (prompt.trim() && routeIds[0] && routeIds[1]) {
      writeComparisonPromptHandoff({ prompt, routeIds });
    }
  };

  return (
    <>
      {signInExpired && (
        <p role="alert" className="error-notice">
          <RequestError text={signInExpiredMessage} returnTo={returnTo} onSignIn={keepDraft} />
        </p>
      )}
      <div className={styles.workspace} data-testid="comparison-public-preview">
        <section className={styles.panel} aria-labelledby="comparison-preview-input">
          <span className="eyebrow">01 / SIDE-BY-SIDE COMPARE</span>
          <h2 id="comparison-preview-input">One prompt, two models or providers</h2>
          <p className={styles.note}>
            Compare output quality and per-image pricing across any two text-to-image routes before
            committing to one. Your prompt and selected routes carry straight through sign-in.
          </p>
          <div
            className={styles.presetRow}
            role="group"
            aria-label="Comparison presets"
            data-early-click
          >
            <button
              type="button"
              className={styles.presetChip}
              onClick={() => {
                setRouteIds(crossModelPair);
                onDraftEdit?.({ routeIds: crossModelPair });
              }}
            >
              Two models A vs B
            </button>
            {providerSpreadPair && (
              <button
                type="button"
                className={styles.presetChip}
                onClick={() => {
                  setRouteIds(providerSpreadPair);
                  onDraftEdit?.({ routeIds: providerSpreadPair });
                }}
              >
                Cheapest vs. alternate provider
              </button>
            )}
          </div>
          <fieldset disabled={!hydrated}>
            <legend className={styles.srOnly}>Comparison preview settings</legend>
            <label className={styles.field} htmlFor="comparison-preview-prompt">
              Shared prompt
              <textarea
                id="comparison-preview-prompt"
                rows={3}
                maxLength={32_000}
                placeholder="Describe the image you want to compare across both routes…"
                value={prompt}
                onChange={(event) => {
                  userEditedPrompt.current = true;
                  setPrompt(event.target.value);
                  onDraftEdit?.({ prompt: event.target.value });
                }}
              />
            </label>
            <div className={styles.pair}>
              {routeIds.map((routeId, index) => (
                <div key={index} className={styles.route}>
                  <label className={styles.field}>
                    Model {index + 1} and route
                    <select
                      value={routeId}
                      onChange={(event) => {
                        const next: [string, string] = [...routeIds];
                        next[index] = event.target.value;
                        setRouteIds(next);
                        onDraftEdit?.({ routeIds: next });
                      }}
                    >
                      <option value="">Choose a route</option>
                      {choices.map((choice) => (
                        <option key={choice.route.id} value={choice.route.id}>
                          {[choice.modelName, choice.providerLabel, choice.region]
                            .filter(Boolean)
                            .join(' · ')}
                        </option>
                      ))}
                    </select>
                  </label>
                  {selected[index] && <RouteRate choice={selected[index]} />}
                </div>
              ))}
            </div>
          </fieldset>
          <div className={styles.actions}>
            {checkingAuthority ? (
              <button type="button" className="button button-dark" disabled>
                Checking workspace access…
              </button>
            ) : (
              <a
                className="button button-dark"
                href={buildLoginHref({ returnTo })}
                rel="nofollow"
                data-testid="comparison-signin-cta"
                onClick={keepDraft}
              >
                Sign in to run comparison →
              </a>
            )}
          </div>
          {!distinct && (
            <p className={styles.note}>
              Choose two different exact routes with priced text-to-image support.
            </p>
          )}
        </section>

        <section className={styles.panel} aria-labelledby="comparison-preview-cost">
          <span className="eyebrow">02 / LIVE COST COMPARISON</span>
          <h2 id="comparison-preview-cost">Published route pricing</h2>
          <dl className={styles.money}>
            <div>
              <dt>{selected[0]?.modelName ?? 'Model 1'}</dt>
              <dd>{firstRate !== null ? formatUsdPrice(firstRate) : '—'}</dd>
            </div>
            <div>
              <dt>{selected[1]?.modelName ?? 'Model 2'}</dt>
              <dd>{secondRate !== null ? formatUsdPrice(secondRate) : '—'}</dd>
            </div>
            {combinedListedMicros !== null && (
              <div>
                <dt>Combined 2-image listed rate</dt>
                <dd>{formatUsdPrice(combinedListedMicros)}</dd>
              </div>
            )}
          </dl>
          {savingsInfo && savingsInfo.percent > 0 && (
            <p className={styles.savingsCallout} data-testid="comparison-savings-callout">
              <strong>{savingsInfo.percent}% lower per image</strong> on{' '}
              {savingsInfo.sameModel
                ? savingsInfo.cheaper.providerLabel
                : `${savingsInfo.cheaper.modelName} (${savingsInfo.cheaper.providerLabel})`}
              .
            </p>
          )}
          <p className={styles.note}>
            Sign in to generate both outputs side by side in your private workspace, or test single
            models in{' '}
            <a className="text-link" href="/playground">
              Playground
            </a>
            .
          </p>
        </section>
      </div>
    </>
  );
}

export function ComparisonWorkspace({
  catalog,
  context,
  choices,
  active,
  initialSearch,
  initialPreAuthDraft,
}: {
  catalog: Catalog;
  context: RecoveryContext;
  choices: Choice[];
  active: boolean;
  initialSearch?: string;
  initialPreAuthDraft?: { prompt?: string; routeIds?: [string, string] };
}) {
  const canonicalRouteId = (id?: string) =>
    (id ? resolveCatalogRoute(catalog, id)?.route.id : undefined) ?? id;
  const defaultRouteIds: [string, string] = [
    choices[0]?.route.id ?? '',
    choices.find((choice) => choice.route.modelId !== choices[0]?.route.modelId)?.route.id ??
      choices.find((choice) => choice.route.id !== choices[0]?.route.id)?.route.id ??
      '',
  ];
  const initialPrefill = parseComparisonPrefillSearch(
    initialSearch ?? (typeof window !== 'undefined' ? window.location.search : ''),
    catalog,
    choices.map((choice) => choice.route.id),
  );
  const carriedPreAuthPrompt = useRef(initialPreAuthDraft?.prompt);
  const carriedPreAuthRoutes = useRef(initialPreAuthDraft?.routeIds);
  const [prompt, setPrompt] = useState(initialPreAuthDraft?.prompt ?? '');
  const [routeIds, setRouteIds] = useState<[string, string]>(
    initialPreAuthDraft?.routeIds ?? initialPrefill.routeIds ?? defaultRouteIds,
  );
  const [settingsNote, setSettingsNote] = useState<string | null>(
    initialPrefill.settingsNote ?? null,
  );
  const consumedHandoffPrompt = useRef<string | null>(null);
  const [run, setRun] = useState<ComparisonRun | null>(null);
  const [history, setHistory] = useState<ComparisonSummary[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [errorFreeOffer, setErrorFreeOffer] = useState<ResolvedPlaygroundFreeOffer | null>(null);
  const [notice, setNotice] = useState('');
  const [restoring, setRestoring] = useState(true);
  const [pendingSubmission, setPendingSubmission] = useState<PendingComparisonSubmission | null>(
    null,
  );
  const [pendingLegacyApproval, setPendingLegacyApproval] = useState<string | null>(null);
  const [pendingChecked, setPendingChecked] = useState(false);
  const [recoveryBlocked, setRecoveryBlocked] = useState(false);
  // Each tab keeps its own paid intent; another tab's completed pair must not erase it.
  const pendingSubmissionRef = useRef<PendingComparisonSubmission | null>(null);
  const pendingLegacyApprovalRef = useRef<string | null>(null);
  const promptField = useRef<HTMLTextAreaElement>(null);
  const requestInFlight = useRef(false);
  const activeRef = useRef(active);
  activeRef.current = active;
  const draftRevision = useRef(0);
  const currentRunId = useRef<string | null>(null);
  currentRunId.current = run?.id ?? null;
  const namespace = `opengen.comparison.v1:${encodeURIComponent(context.workspaceId)}:${encodeURIComponent(context.recoveryScope)}`;
  const expectedHeaders = {
    'x-opengen-workspace': context.workspaceId,
    'x-opengen-recovery-scope': context.recoveryScope,
  };

  async function gateway<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(path, {
      ...init,
      cache: 'no-store',
      headers: { ...expectedHeaders, ...init.headers },
    });
    const body = await response.json();
    if (!response.ok)
      throw new GatewayError(
        pageError(
          response,
          typeof body.error === 'string'
            ? body.error
            : (body.error?.message ?? 'The comparison gateway could not complete this request.'),
        ),
        response.status,
        typeof body.error === 'object' && body.error ? body.error.code : undefined,
        typeof body.error === 'object' && body.error ? body.error.freeOffer : undefined,
      );
    return body as T;
  }

  function remember(id: string) {
    try {
      localStorage.setItem(namespace, id);
    } catch {
      // Workspace history still recovers admitted comparisons when storage is unavailable.
    }
  }

  function forget() {
    try {
      localStorage.removeItem(namespace);
    } catch {
      // Only the opaque run ID is stored.
    }
  }

  function clearPending() {
    clearRecovery(sessionStorage, context, 'comparison-submission');
    pendingSubmissionRef.current = null;
    setPendingSubmission(null);
    setPendingChecked(false);
  }

  function clearLegacyPending() {
    clearRecovery(sessionStorage, context, 'comparison-approval');
    pendingLegacyApprovalRef.current = null;
    setPendingLegacyApproval(null);
  }

  function show(value: ComparisonRun, clearPendingSubmission = false) {
    if (
      !value ||
      typeof value !== 'object' ||
      !isRunId(value.id) ||
      !Array.isArray(value.children) ||
      value.children.length !== 2 ||
      !value.children.every(
        (child) =>
          child &&
          typeof child === 'object' &&
          child.input &&
          typeof child.input === 'object' &&
          child.input.input &&
          typeof child.input.input === 'object',
      ) ||
      !Array.isArray(value.jobs)
    ) {
      throw new Error('The comparison gateway returned an invalid comparison response.');
    }
    const nextPrompt = value.children[0]!.input.input.prompt ?? '';
    const nextRouteIds = value.children.map(
      (child) => canonicalRouteId(child.input.routeId) ?? '',
    ) as [string, string];
    if (clearPendingSubmission) clearPending();
    setRun(value);
    setPrompt(nextPrompt);
    setRouteIds(nextRouteIds);
    remember(value.id);
  }

  async function refreshHistory(signal?: AbortSignal) {
    const { data } = await gateway<{ data: ComparisonSummary[] }>('/v1/comparisons', { signal });
    if (activeRef.current && !signal?.aborted) setHistory(data);
  }

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const revision = draftRevision.current;
    void refreshHistory(controller.signal).catch(() => {});
    let pending: PendingComparisonSubmission | null = null;
    let legacyPending: string | null = null;
    let savedRunId: string | null = null;
    const currentSearch =
      initialSearch ?? (typeof window !== 'undefined' ? window.location.search : '');
    const urlPrefill = parseComparisonPrefillSearch(
      currentSearch,
      catalog,
      choices.map((choice) => choice.route.id),
    );
    try {
      const raw = sessionStorage.getItem(recoveryKey(context, 'comparison-submission'));
      pending = readRecovery(sessionStorage, context, 'comparison-submission', isPendingSubmission);
      const rawLegacy = sessionStorage.getItem(recoveryKey(context, 'comparison-approval'));
      legacyPending = readRecovery(sessionStorage, context, 'comparison-approval', isRunId);
      if ((raw !== null && !pending) || (rawLegacy !== null && !legacyPending)) {
        setRecoveryBlocked(true);
        setNotice(
          'Submission recovery is damaged. Ask the installation operator to reconcile existing comparisons before creating another pair.',
        );
        setRestoring(false);
        return () => controller.abort();
      }
      pendingSubmissionRef.current = pending;
      setPendingSubmission(pending);
      pendingLegacyApprovalRef.current = legacyPending;
      setPendingLegacyApproval(legacyPending);
      if (pending) {
        setPrompt(pending.prompt);
        setRouteIds(pending.routeIds);
      } else if (!legacyPending) {
        const handoffPrompt =
          consumedHandoffPrompt.current ??
          consumeComparisonPromptHandoff({
            routeIds: urlPrefill.routeIds,
            workspaceId: context.workspaceId,
          });
        if (handoffPrompt) consumedHandoffPrompt.current = handoffPrompt;
        const preAuthPrompt =
          draftRevision.current === 0
            ? (carriedPreAuthPrompt.current ?? initialPreAuthDraft?.prompt)
            : undefined;
        const preAuthRoutes =
          draftRevision.current === 0
            ? (carriedPreAuthRoutes.current ?? initialPreAuthDraft?.routeIds)
            : undefined;
        // Consume carried pre-auth edits once so a later same-workspace authority recheck
        // never reapplies stale mount-time edits over newer authenticated draft changes.
        carriedPreAuthPrompt.current = undefined;
        carriedPreAuthRoutes.current = undefined;
        const hasPreAuthPrompt = preAuthPrompt !== undefined;
        const hasPreAuthRoutes = preAuthRoutes !== undefined;
        if (hasPreAuthPrompt) setPrompt(preAuthPrompt);
        if (hasPreAuthRoutes) setRouteIds(preAuthRoutes);
        if (hasPreAuthPrompt || hasPreAuthRoutes) {
          // Mark the workspace draft as user-authored so a later same-boundary session
          // recheck never overwrites the carried draft with an older localStorage savedRunId.
          draftRevision.current += 1;
        }
        if (
          draftRevision.current > 0 ||
          urlPrefill.hasPrefill ||
          handoffPrompt ||
          hasPreAuthPrompt ||
          hasPreAuthRoutes
        ) {
          if (revision === 0) {
            if (!hasPreAuthPrompt && handoffPrompt !== null) setPrompt(handoffPrompt);
            if (!hasPreAuthRoutes && urlPrefill.routeIds !== undefined) {
              setRouteIds(urlPrefill.routeIds);
            }
            if (urlPrefill.settingsNote !== undefined) setSettingsNote(urlPrefill.settingsNote);
          }
        } else {
          savedRunId = localStorage.getItem(namespace);
        }
      }
    } catch {
      setRecoveryBlocked(true);
      setNotice('Browser submission recovery is unavailable. No new comparison can be submitted.');
      setRestoring(false);
      return () => controller.abort();
    }

    if (pending) {
      const currentPending = pending;
      void gateway<ComparisonRun>(lookupPath(currentPending.idempotencyKey), {
        signal: controller.signal,
      })
        .then((value) => {
          if (
            activeRef.current &&
            !controller.signal.aborted &&
            revision === draftRevision.current
          ) {
            show(value, true);
            void refreshHistory(controller.signal).catch(() => {});
          }
        })
        .catch((cause: unknown) => {
          if (
            activeRef.current &&
            !controller.signal.aborted &&
            revision === draftRevision.current
          ) {
            if (cause instanceof GatewayError && cause.status === 404) {
              setPendingChecked(true);
              setNotice(
                'Submission is still unresolved. Check again or retry this original submission; a new pair remains blocked.',
              );
            } else {
              setNotice(
                'The original submission is still unresolved. Check it again or ask the installation operator to reconcile it.',
              );
            }
          }
        })
        .finally(() => {
          if (activeRef.current && !controller.signal.aborted) setRestoring(false);
        });
    } else if (legacyPending) {
      const currentLegacyId = legacyPending;
      void gateway<ComparisonRun>(runPath(currentLegacyId), { signal: controller.signal })
        .then((value) => {
          if (
            activeRef.current &&
            !controller.signal.aborted &&
            revision === draftRevision.current
          ) {
            show(value);
            clearLegacyPending();
            void refreshHistory(controller.signal).catch(() => {});
          }
        })
        .catch(() => {
          if (
            activeRef.current &&
            !controller.signal.aborted &&
            revision === draftRevision.current
          ) {
            setNotice(
              'A pre-upgrade comparison approval is still unresolved. Check it again or ask the installation operator to reconcile it before creating another pair.',
            );
          }
        })
        .finally(() => {
          if (activeRef.current && !controller.signal.aborted) setRestoring(false);
        });
    } else if (savedRunId && !currentRunId.current && isRunId(savedRunId)) {
      void gateway<ComparisonRun>(runPath(savedRunId), { signal: controller.signal })
        .then((value) => {
          if (
            activeRef.current &&
            !controller.signal.aborted &&
            revision === draftRevision.current
          ) {
            show(value);
          }
        })
        .catch((cause: unknown) => {
          if (
            activeRef.current &&
            !controller.signal.aborted &&
            revision === draftRevision.current
          ) {
            if (cause instanceof GatewayError && cause.status === 404) forget();
            else setNotice('The saved comparison could not be loaded. Check Recent comparisons.');
          }
        })
        .finally(() => {
          if (activeRef.current && !controller.signal.aborted) setRestoring(false);
        });
    } else {
      setRestoring(false);
    }
    return () => controller.abort();
    // Keyed by workspace, recovery scope, and scopes; same-boundary authority rechecks preserve newer edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, namespace]);

  const runId = run?.id;
  const polling = Boolean(run && run.jobs.some(canAdvance));
  useEffect(() => {
    if (!active || !runId || !polling) return;
    const controller = new AbortController();
    let pending = false;
    let reads = 0;
    const timer = window.setInterval(async () => {
      if (pending || requestInFlight.current || document.hidden) return;
      if (reads >= 120) {
        window.clearInterval(timer);
        return;
      }
      reads += 1;
      const revision = draftRevision.current;
      pending = true;
      try {
        const value = await gateway<ComparisonRun>(runPath(runId), { signal: controller.signal });
        if (
          activeRef.current &&
          !controller.signal.aborted &&
          currentRunId.current === runId &&
          revision === draftRevision.current
        )
          setRun(value);
      } catch {
        // A transient read failure never changes the existing run or authorizes a retry.
      } finally {
        pending = false;
      }
    }, 4000);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, runId, polling]);

  function editDraft() {
    draftRevision.current += 1;
    setError('');
    setErrorFreeOffer(null);
    setNotice('');
  }

  async function perform(label: string, action: () => Promise<void>) {
    if (requestInFlight.current || !activeRef.current) return;
    requestInFlight.current = true;
    draftRevision.current += 1;
    setBusy(label);
    setError('');
    setErrorFreeOffer(null);
    setNotice('');
    try {
      await action();
    } catch (cause) {
      if (activeRef.current) {
        setError(cause instanceof Error ? cause.message : 'Comparison action failed.');
        setErrorFreeOffer(
          cause instanceof GatewayError &&
            cause.status === 402 &&
            cause.code === 'insufficient_balance'
            ? parsePlaygroundFreeOffer(cause.freeOffer, catalog)
            : null,
        );
      }
    } finally {
      requestInFlight.current = false;
      setBusy('');
    }
  }

  async function submitWithKey(submission: PendingComparisonSubmission, firstAttempt: boolean) {
    if (!writeRecovery(sessionStorage, context, 'comparison-submission', submission))
      throw new Error(
        'Browser submission recovery could not be saved. This comparison has not been submitted.',
      );
    pendingSubmissionRef.current = submission;
    setPendingSubmission(submission);
    setPendingChecked(false);
    try {
      const admitted = await gateway<ComparisonRun>('/v1/comparisons', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'Idempotency-Key': submission.idempotencyKey,
        },
        body: JSON.stringify({ prompt: submission.prompt, routeIds: submission.routeIds }),
      });
      if (!activeRef.current) return;
      show(admitted, true);
      setNotice('Comparison admitted. Both jobs have been queued.');
      void refreshHistory().catch(() => {});
    } catch (cause) {
      if (firstAttempt && isDefiniteRejection(cause)) {
        clearPending();
        throw cause;
      }
      if (
        !firstAttempt &&
        cause instanceof GatewayError &&
        cause.status >= 400 &&
        cause.status < 500
      ) {
        throw new Error(
          `${cause.message} The original submission key was preserved because the earlier submission outcome remains unknown. Check the original comparison or reconcile before creating another pair.`,
        );
      }
      throw new Error(
        'Submission could not be confirmed. Check this original comparison before trying again. A new pair remains blocked.',
      );
    }
  }

  function runComparison() {
    if (
      restoring ||
      recoveryBlocked ||
      pendingSubmissionRef.current ||
      pendingLegacyApprovalRef.current
    )
      return;
    const submission: PendingComparisonSubmission = {
      idempotencyKey: crypto.randomUUID(),
      prompt: prompt.trim(),
      routeIds: [...routeIds] as [string, string],
    };
    void perform('run', () => submitWithKey(submission, true));
  }

  function retryPendingSubmission() {
    const submission = pendingSubmissionRef.current;
    if (
      !submission ||
      restoring ||
      recoveryBlocked ||
      pendingLegacyApprovalRef.current ||
      !pendingChecked
    )
      return;
    void perform('retry', () => submitWithKey(submission, false));
  }

  function checkPendingSubmission() {
    const submission = pendingSubmissionRef.current;
    if (!submission) return;
    void perform('recover', async () => {
      try {
        const value = await gateway<ComparisonRun>(lookupPath(submission.idempotencyKey));
        if (!activeRef.current) return;
        show(value, true);
        setNotice('Recovered the original comparison.');
        void refreshHistory().catch(() => {});
      } catch (cause) {
        if (!activeRef.current) return;
        if (cause instanceof GatewayError && cause.status === 404) {
          setPendingChecked(true);
          setNotice(
            'No admitted comparison is visible for this key yet. You can check again or retry only this original submission; a new pair remains blocked.',
          );
          return;
        }
        throw cause;
      }
    });
  }

  function checkLegacyApproval() {
    const legacyId = pendingLegacyApprovalRef.current;
    if (!legacyId) return;
    void perform('recover', async () => {
      try {
        const value = await gateway<ComparisonRun>(runPath(legacyId));
        if (!activeRef.current) return;
        show(value);
        clearLegacyPending();
        setNotice('Recovered the original comparison.');
        void refreshHistory().catch(() => {});
      } catch (cause) {
        if (!activeRef.current) return;
        if (cause instanceof GatewayError && cause.status === 404) {
          setNotice(
            'No admitted comparison is visible for the pre-upgrade approval yet. Check again or ask the installation operator to reconcile it; a new pair remains blocked.',
          );
          return;
        }
        throw cause;
      }
    });
  }

  function open(id: string) {
    if (pendingSubmissionRef.current || pendingLegacyApprovalRef.current) return;
    void perform('open', async () => {
      const value = await gateway<ComparisonRun>(runPath(id));
      if (!activeRef.current) return;
      show(value);
      void refreshHistory().catch(() => {});
      setNotice('Opened the existing comparison.');
    });
  }

  function checkJob(job: Job) {
    const activeRunId = currentRunId.current;
    if (!activeRunId) return;
    void perform(job.id, async () => {
      const current = await gateway<ComparisonRun>(runPath(activeRunId));
      if (!activeRef.current) return;
      setRun(current);
      const value = current.jobs.find((item) => item.id === job.id);
      setNotice(
        value
          ? `Existing job status: ${value.status.replaceAll('-', ' ')}.`
          : 'This job is unavailable.',
      );
    });
  }

  function openInPlayground(job: Job) {
    if (!activeRef.current || job.workspaceId !== context.workspaceId) return;
    const receipt = { id: job.id, modelId: job.input.modelId, operation: job.input.operation };
    let saved = false;
    try {
      saved = writeRecovery(sessionStorage, context, 'last-result', receipt);
    } catch {
      // The browser can deny access to sessionStorage itself.
    }
    if (!saved) {
      setError('Browser recovery is unavailable. Open this job from Workspace activity.');
      return;
    }
    window.location.assign(
      playgroundHref(receipt.modelId, canonicalRouteId(job.routeId), receipt.operation),
    );
  }

  const selected = routeIds.map((id) =>
    choices.find((item) => item.route.id === canonicalRouteId(id)),
  );
  const distinct = areComparisonRoutesDistinct(selected[0], selected[1]);
  const combinedListedMicros =
    distinct && selected[0]?.rate && selected[1]?.rate
      ? selected[0].rate.usdMicros + selected[1].rate.usdMicros
      : null;
  const authorized = context.scopes.includes('generate');

  if (!active) return null;

  return (
    <div aria-busy={Boolean(busy)}>
      <div className={styles.workspace}>
        <section className={styles.panel} aria-labelledby="comparison-input">
          <span className="eyebrow">01 / SHARED INPUT</span>
          <h2 id="comparison-input">One prompt, one image per model</h2>
          <p className={styles.note}>
            Each route uses its own rendering defaults. This mode uses workspace credits and
            supports text-to-image with a shared prompt.
          </p>
          {settingsNote && (
            <p className={styles.note} data-testid="comparison-settings-note">
              <strong>Playground settings:</strong> <code>{settingsNote}</code>
            </p>
          )}
          <fieldset disabled={Boolean(busy) || restoring}>
            <legend className={styles.srOnly}>Comparison settings</legend>
            <label className={styles.field} htmlFor="comparison-prompt">
              Shared prompt
              <textarea
                id="comparison-prompt"
                ref={promptField}
                rows={4}
                maxLength={32_000}
                value={prompt}
                onChange={(event) => {
                  editDraft();
                  setPrompt(event.target.value);
                }}
              />
            </label>
            <div className={styles.pair}>
              {routeIds.map((routeId, index) => (
                <div key={index} className={styles.route}>
                  <label className={styles.field}>
                    Model {index + 1} and route
                    <select
                      value={routeId}
                      onChange={(event) => {
                        editDraft();
                        const next: [string, string] = [...routeIds];
                        next[index] = event.target.value;
                        setRouteIds(next);
                      }}
                    >
                      <option value="">Choose a route</option>
                      {routeId && !selected[index] && <option value={routeId}>{routeId}</option>}
                      {choices.map((choice) => (
                        <option key={choice.route.id} value={choice.route.id}>
                          {[choice.modelName, choice.providerLabel, choice.region]
                            .filter(Boolean)
                            .join(' · ')}
                        </option>
                      ))}
                    </select>
                  </label>
                  {selected[index] && <RouteRate choice={selected[index]} />}
                </div>
              ))}
            </div>
          </fieldset>
          <button
            className="button button-dark"
            disabled={
              !authorized ||
              !prompt.trim() ||
              !distinct ||
              Boolean(busy) ||
              restoring ||
              recoveryBlocked ||
              Boolean(pendingSubmission) ||
              Boolean(pendingLegacyApproval)
            }
            onClick={runComparison}
          >
            {busy === 'run' ? 'Running comparison…' : 'Run comparison'}
          </button>
          {!distinct && (
            <p className={styles.note}>
              Choose two different exact routes with priced text-to-image support.
            </p>
          )}
          {!authorized && (
            <p className={styles.note}>This session needs generation access to run a comparison.</p>
          )}
        </section>

        <section className={styles.panel} aria-labelledby="comparison-budget">
          <span className="eyebrow">02 / COMPARISON BUDGET</span>
          <h2 id="comparison-budget">Comparison budget</h2>
          {pendingSubmission && (
            <>
              <p className={styles.note}>
                The original submission must be recovered before another pair can run.
              </p>
              <div className={styles.actions}>
                <button
                  className="button button-outline"
                  disabled={Boolean(busy) || restoring}
                  onClick={checkPendingSubmission}
                >
                  {busy === 'recover' ? 'Checking…' : 'Recover original comparison'}
                </button>
                <button
                  className="button button-dark"
                  disabled={
                    !authorized ||
                    Boolean(busy) ||
                    restoring ||
                    recoveryBlocked ||
                    Boolean(pendingLegacyApproval) ||
                    !pendingChecked
                  }
                  onClick={retryPendingSubmission}
                >
                  {busy === 'retry' ? 'Retrying…' : 'Retry original submission'}
                </button>
              </div>
            </>
          )}
          {!pendingSubmission && pendingLegacyApproval && (
            <>
              <p className={styles.note}>
                A pre-upgrade comparison approval must be recovered before another pair can run.
              </p>
              <div className={styles.actions}>
                <button
                  className="button button-outline"
                  disabled={Boolean(busy) || restoring}
                  onClick={checkLegacyApproval}
                >
                  {busy === 'recover' ? 'Checking…' : 'Recover original comparison'}
                </button>
              </div>
            </>
          )}
          {combinedListedMicros !== null && (
            <dl className={styles.money}>
              <div>
                <dt>Combined listed rate</dt>
                <dd>{formatUsdPrice(combinedListedMicros)}</dd>
              </div>
            </dl>
          )}
          {run ? (
            <dl className={styles.money}>
              <div>
                <dt>Approved maximum</dt>
                <dd>{moneyMicros(run.ceilingMicros)}</dd>
              </div>
              <div>
                <dt>Actual settled charge</dt>
                <dd>
                  {run.jobs.length === 2 && run.jobs.every((job) => job.settledMicros !== null)
                    ? moneyMicros(sumMicros(run.jobs.map((job) => job.settledMicros!)))
                    : 'Pending or unknown'}
                </dd>
              </div>
            </dl>
          ) : (
            <p className={styles.note}>
              Running submits both models together using workspace credit and reserves their credit
              atomically.
            </p>
          )}
          <p role="status" className={styles.notice}>
            {notice}
          </p>
          {error && (
            <div role="alert" className="error-notice">
              <RequestError
                text={error}
                returnTo={comparisonHref(routeIds)}
                onSignIn={() =>
                  writeComparisonPromptHandoff({
                    prompt,
                    routeIds,
                    workspaceId: context.workspaceId,
                  })
                }
              />
              {errorFreeOffer &&
                (() => {
                  const handoffFreeOffer = (event: { preventDefault: () => void }) => {
                    const { draft: freeDraft, preservedPrompt } = buildFreeOfferDraft(
                      errorFreeOffer,
                      {
                        modelId: errorFreeOffer.model.id,
                        operation: 'text-to-image',
                        input: { prompt },
                      },
                      catalog,
                    );
                    const saved = writeFreeOfferHandoff(
                      {
                        workspaceId: context.workspaceId,
                        recoveryScope: context.recoveryScope,
                        scopes: context.scopes,
                        modelId: errorFreeOffer.model.id,
                        operation: errorFreeOffer.operation,
                      },
                      {
                        draft: freeDraft,
                        notice: formatFreeOfferSwitchNotice(errorFreeOffer, preservedPrompt),
                      },
                    );
                    if (!saved) {
                      event.preventDefault();
                      setError(
                        'Browser tab storage could not save the clean managed free-offer draft. Free up tab storage or switch to managed billing directly in Playground.',
                      );
                    }
                  };
                  return (
                    <>
                      {' '}
                      <a
                        className="text-link"
                        href={errorFreeOffer.href}
                        data-testid="comparison-error-free-offer-cta"
                        onClick={handoffFreeOffer}
                        onAuxClick={handoffFreeOffer}
                      >
                        {formatFreeOfferActionLabel(errorFreeOffer)} →
                      </a>
                    </>
                  );
                })()}
            </div>
          )}
        </section>
      </div>

      {run && (
        <section className={styles.results} aria-labelledby="comparison-results">
          <div className={styles.resultHeading}>
            <div>
              <span className="eyebrow">03 / PRIVATE RESULTS</span>
              <h2 id="comparison-results">One comparison run</h2>
              <p className={styles.note}>
                These outputs reflect this prompt and these routes. Run ID <code>{run.id}</code>
              </p>
            </div>
            <button
              className="button button-outline"
              disabled={Boolean(busy)}
              onClick={() => {
                show(run);
                setRun(null);
                setError('');
                setNotice('Copied to a new draft. Review settings before running it.');
                forget();
                promptField.current?.focus();
              }}
            >
              Copy comparison settings
            </button>
          </div>
          <p className={styles.approvedPrompt}>
            <strong>Approved prompt</strong>
            {run.children[0].input.input.prompt}
          </p>
          <div className={styles.pair}>
            {run.children.map((child, index) => {
              const targetId = canonicalRouteId(child.input.routeId);
              const choice = choices.find((item) => item.route.id === targetId);
              const job = run.jobs.find((item) => canonicalRouteId(item.routeId) === targetId);
              return (
                <ChildCard
                  key={targetId ?? child.input.routeId}
                  position={index}
                  child={child}
                  choice={choice}
                  job={job}
                  routeId={canonicalRouteId(job?.routeId) ?? targetId}
                  busy={Boolean(busy)}
                  onCheck={checkJob}
                  onPlayground={openInPlayground}
                />
              );
            })}
          </div>
        </section>
      )}

      {history.length > 0 && (
        <details className={styles.history}>
          <summary>Recent comparisons</summary>
          <ul>
            {history.map((item) => (
              <li key={item.id}>
                <button
                  className="text-link"
                  disabled={Boolean(busy) || Boolean(pendingSubmission)}
                  onClick={() => open(item.id)}
                >
                  {new Date(item.admittedAt).toLocaleString()} ·{' '}
                  {item.routeIds
                    .map(
                      (id) =>
                        choices.find((choice) => choice.route.id === canonicalRouteId(id))
                          ?.modelName ?? id,
                    )
                    .join(' + ')}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function RouteRate({ choice }: { choice: Choice }) {
  return (
    <>
      <p className={styles.routeLabel}>
        {choice.region ? `${choice.providerLabel} · ${choice.region}` : choice.providerLabel}
      </p>
      <p className={styles.note}>
        {choice.rate
          ? `Listed ${formatUsdPrice(choice.rate.usdMicros)} per ${choice.resolution} image`
          : 'Published rate unavailable'}
        {' · '}
        <a
          className="text-link"
          href={routePricingSourceForOperation(choice.route, 'text-to-image').url}
        >
          Price source
        </a>
      </p>
    </>
  );
}

function ChildCard({
  position,
  child,
  choice,
  job,
  routeId,
  busy,
  onCheck,
  onPlayground,
}: {
  position: number;
  child: ComparisonChild;
  choice?: Choice;
  job?: ComparisonJob;
  routeId?: string;
  busy: boolean;
  onCheck: (job: Job) => void;
  onPlayground: (job: Job) => void;
}) {
  const childRegion = formatDisclosedRegion(child.endpointRegion);
  const childProviderLabel = choice?.providerLabel ?? child.providerId;
  return (
    <article className={styles.child}>
      <span className="eyebrow">MODEL {position + 1}</span>
      <h3>{choice?.modelName ?? child.input.modelId}</h3>
      <p className={styles.routeLabel}>
        {childRegion ? `${childProviderLabel} · ${childRegion}` : childProviderLabel}
      </p>
      <dl className={styles.money}>
        <div>
          <dt>Request estimate</dt>
          <dd>{formatUsdPrice(child.estimatedMicros)}</dd>
        </div>
        {job ? (
          <>
            <div>
              <dt>Credit reservation</dt>
              <dd>{moneyMicros(job.reservedMicros)}</dd>
            </div>
            <div>
              <dt>Actual settlement</dt>
              <dd>
                {job.settledMicros === null ? 'Pending or unknown' : moneyMicros(job.settledMicros)}
              </dd>
            </div>
          </>
        ) : (
          <div>
            <dt>Maximum charge</dt>
            <dd>{moneyMicros(child.ceilingMicros)}</dd>
          </div>
        )}
      </dl>
      <p className={styles.note}>
        One {child.input.input.resolution ?? choice?.resolution ?? 'default-resolution'} image.{' '}
        {choice?.rate?.note}
      </p>
      {child.notices.map((notice) => (
        <p className={styles.note} key={notice}>
          {notice}
        </p>
      ))}
      {job && (
        <>
          <p className="job-status" role="status">
            {job.status.replaceAll('-', ' ')}
            {job.deliveryStatus ? ` · delivery ${job.deliveryStatus}` : ''}
          </p>
          <p className={styles.note}>
            Job <code>{job.id}</code>
            {' · '}
            <a className="text-link" href="/app/activity">
              Workspace activity
            </a>
          </p>
          <p className={styles.note}>
            {job.executionTiming
              ? `${(job.executionTiming.durationMs / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 })} s execution · ${job.executionTiming.source === 'provider' ? 'provider-reported' : 'gateway-observed'}`
              : 'Execution duration unavailable.'}
          </p>
          {job.structuredError?.message && (
            <p className={styles.note}>{job.structuredError.message}</p>
          )}
          {job.status === 'submission-unknown' && (
            <p className={styles.note}>
              Ask the installation operator to reconcile this original job.
            </p>
          )}
          {job.outputs.map((output, index) => {
            const expired = Boolean(output.expiresAt && Date.parse(output.expiresAt) <= Date.now());
            const purged = Boolean(job.outputsPurgedAt || job.deliveryStatus === 'expired');
            return expired ? (
              <div key={index}>
                <p className={styles.note}>
                  {purged
                    ? 'Private outputs for this job have been purged or are no longer stored.'
                    : 'Private preview link expired. Refresh this job for a fresh signed link.'}
                </p>
                {!purged && (
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className="button button-outline"
                      disabled={busy}
                      onClick={() => onCheck(job)}
                    >
                      {busy ? 'Refreshing…' : 'Refresh preview link'}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div key={index}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  className={styles.preview}
                  src={output.url}
                  referrerPolicy="no-referrer"
                  alt={`Image from ${choice?.modelName ?? child.input.modelId}`}
                />
                <a className="text-link" href={output.url} rel="noreferrer" target="_blank">
                  Open private image
                </a>
              </div>
            );
          })}
          <div className={styles.actions}>
            <button className="button button-outline" disabled={busy} onClick={() => onCheck(job)}>
              Check same job
            </button>
            <button
              className="button button-outline"
              disabled={busy}
              onClick={() => onPlayground(job)}
            >
              Open in Playground
            </button>
            <CopyForAgentButton
              modelId={job.input.modelId}
              routeId={routeId}
              operation={job.input.operation}
              region={childRegion}
              variant="hero"
              className={styles.agentCta}
              ariaLabel={`Agent prompt (${choice?.modelName ?? child.input.modelId})`}
            />
          </div>
        </>
      )}
    </article>
  );
}
