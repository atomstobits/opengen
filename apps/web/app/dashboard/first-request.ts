import { catalog, estimateGenerationPricing } from '@media-router/catalog';
import {
  MAX_PRICING_ESTIMATE_BATCH,
  type GenerateInput,
  type PricingEstimateResponse,
  type RoutingPolicy,
} from '@media-router/contracts';
import { firstImage } from '../agent-setup-prompt';
import { privateWorkspaceHeaders, type PrivateWorkspaceAuthority } from './activity-view';

export type FirstRequest =
  | { kind: 'free'; remaining: number; request: GenerateInput }
  | {
      kind: 'paid';
      modelName: string;
      costMicros: number;
      needsCredit: boolean;
      request: GenerateInput;
    };

/** The routing profile saved on a key. It limits what the key can run. */
export interface KeyProfile {
  policy: RoutingPolicy;
  maxCostMicros?: number;
}

export interface FreeImage {
  remaining: number;
  routeId: string;
}

/** The free image, when the live estimate gives this workspace one. The estimate decides. */
export function freeImageFrom(estimate: PricingEstimateResponse | undefined): FreeImage | null {
  const remaining = estimate?.appliedPromotion?.remainingFreeUnits ?? 0;
  return estimate?.selectedRouteId &&
    estimate.recommendedMaxCostMicros === 0 &&
    estimate.appliedPromotion?.kind === 'free-generations' &&
    remaining >= 1
    ? { remaining, routeId: estimate.selectedRouteId }
    : null;
}

/** Every image model that needs only a prompt, starting with the one that can cost least. */
function cheapestImages(billing: 'managed' | 'byok'): GenerateInput[] {
  return catalog.models
    .filter((model) => model.modality === 'image')
    .flatMap((model) => {
      const request: GenerateInput = {
        modelId: model.id,
        operation: firstImage.operation,
        billing,
        input: { ...firstImage.input },
      };
      try {
        const { recommendedMaxCostMicros: cost } = estimateGenerationPricing({
          ...request,
          billing: 'managed',
        });
        return cost ? [{ request, cost }] : [];
      } catch {
        return []; // This model cannot make an image from a prompt alone.
      }
    })
    .sort((a, b) => a.cost - b.cost)
    .map(({ request }) => request);
}

/**
 * What to ask the live estimate, in order: workspace credit first, then the workspace's own
 * provider keys. Only the hosted site has free images, so a self-hosted copy never asks for one.
 * The hosted site runs every provider, so the few cheapest are enough there and answer sooner.
 */
export function firstRequestBatches({
  hosted,
  profile,
}: {
  hosted: boolean;
  profile?: KeyProfile;
}): GenerateInput[][] {
  const limited = (request: GenerateInput): GenerateInput => ({
    ...request,
    ...(profile ? { routing: profile.policy } : {}),
    ...(profile?.maxCostMicros !== undefined && request.maxCostMicros === undefined
      ? { maxCostMicros: profile.maxCostMicros }
      : {}),
  });
  const managed = cheapestImages('managed');
  return [
    [...(hosted ? [firstImage] : []), ...(hosted && !profile ? managed.slice(0, 5) : managed)],
    cheapestImages('byok'),
  ].flatMap((requests) =>
    Array.from({ length: Math.ceil(requests.length / MAX_PRICING_ESTIMATE_BATCH) }, (_, index) =>
      requests
        .slice(index * MAX_PRICING_ESTIMATE_BATCH, (index + 1) * MAX_PRICING_ESTIMATE_BATCH)
        .map(limited),
    ),
  );
}

/** The free image if there is one, else the image this workspace can run that can cost least. */
export function pickFirstRequest(
  requests: readonly GenerateInput[],
  estimates: readonly (PricingEstimateResponse | undefined)[],
): FirstRequest | null {
  let best: Extract<FirstRequest, { kind: 'paid' }> | null = null;
  let bestCap = Infinity;
  for (const [index, asked] of requests.entries()) {
    const estimate = estimates[index];
    if (!estimate?.selectedRouteId || estimate.modelId !== asked.modelId) continue;
    // The key's own profile applies on the server, so the request does not repeat it.
    const { routing: _routing, maxCostMicros: _cap, ...request } = asked;
    if (asked.maxCostMicros === 0) {
      const free = freeImageFrom(estimate);
      if (free)
        return {
          kind: 'free',
          remaining: free.remaining,
          request: { ...request, routeId: free.routeId, maxCostMicros: 0 },
        };
      continue;
    }
    const costMicros = estimate.candidates.find(
      (candidate) => candidate.routeId === estimate.selectedRouteId,
    )?.estimatedCostMicros;
    const managed = request.billing !== 'byok';
    // A request that uses the workspace's own provider key has no cap, only an estimate.
    const cap = managed ? estimate.recommendedMaxCostMicros : costMicros;
    if (!costMicros || !cap || cap >= bestCap) continue;
    bestCap = cap;
    best = {
      kind: 'paid',
      modelName:
        catalog.models.find((model) => model.id === request.modelId)?.name ?? request.modelId,
      costMicros,
      needsCredit: managed && estimate.workspaceEligibility?.sufficientBalance === false,
      request: managed ? { ...request, maxCostMicros: cap } : request,
    };
  }
  return best;
}

/** Asks with the browser session. A new API key is never sent here. */
async function askEstimate<T>(
  path: string,
  body: unknown,
  authority: PrivateWorkspaceAuthority,
  signal: AbortSignal,
): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...privateWorkspaceHeaders(authority) },
    body: JSON.stringify(body),
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
  });
  const reply = await response.json();
  if (!response.ok)
    throw Object.assign(new Error('Estimate unavailable'), { code: reply?.error?.code });
  return reply;
}

/**
 * One estimate for each request. The server refuses a whole batch when a key's profile leaves one
 * model with no route. It then gets the requests one at a time, and those it refuses are undefined.
 */
async function askEstimates(
  requests: GenerateInput[],
  authority: PrivateWorkspaceAuthority,
  signal: AbortSignal,
): Promise<(PricingEstimateResponse | undefined)[]> {
  try {
    const { estimates } = await askEstimate<{ estimates: PricingEstimateResponse[] }>(
      '/v1/pricing/estimate/batch',
      { requests },
      authority,
      signal,
    );
    if (!Array.isArray(estimates)) throw new Error('Estimate unavailable');
    return estimates;
  } catch (error) {
    if ((error as { code?: string }).code !== 'no_matching_route') throw error;
    if (requests.length === 1) return [undefined];
    const each = await Promise.all(
      requests.map((request) => askEstimates([request], authority, signal)),
    );
    return each.flat();
  }
}

/** The request to show beside a new key. Null when this workspace can run no image model. */
export async function findFirstRequest({
  hosted,
  profile,
  authority,
  signal,
}: {
  hosted: boolean;
  profile?: KeyProfile;
  authority: PrivateWorkspaceAuthority;
  signal: AbortSignal;
}): Promise<FirstRequest | null> {
  let needsCredit: FirstRequest | null = null;
  for (const requests of firstRequestBatches({ hosted, profile })) {
    // Dearer models would need credit too, so go on to the workspace's own provider keys.
    if (needsCredit && requests[0]!.billing !== 'byok') continue;
    const first = pickFirstRequest(requests, await askEstimates(requests, authority, signal));
    if (first && (first.kind === 'free' || !first.needsCredit)) return first;
    needsCredit ??= first;
  }
  return needsCredit;
}

/** The home page's free image. It is an extra there, so a failed or slow estimate only hides it. */
export async function loadFreeImage(
  authority: PrivateWorkspaceAuthority,
  signal: AbortSignal,
): Promise<FreeImage | null> {
  try {
    const limit = AbortSignal.any([signal, AbortSignal.timeout(3_000)]);
    return freeImageFrom(await askEstimate('/v1/pricing/estimate', firstImage, authority, limit));
  } catch {
    return null;
  }
}

const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

/**
 * The request as a command. The request key is fixed for each API key, so running the command
 * again returns the same image instead of making a second one.
 */
export function firstRequestCurl({
  origin,
  token,
  keyId,
  request,
}: {
  origin: string;
  token: string;
  keyId: string;
  request: GenerateInput;
}): string {
  return `curl --fail-with-body -X POST ${quote(`${origin}/v1/generations`)} \\
  -H ${quote(`Authorization: Bearer ${token}`)} \\
  -H 'Content-Type: application/json' \\
  -H ${quote(`Idempotency-Key: first-image-${keyId}`)} \\
  -H 'Prefer: wait=20' \\
  -d ${quote(JSON.stringify(request, null, 2))}`;
}
