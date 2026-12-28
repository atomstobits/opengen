import { catalog, estimateGenerationPricing } from '@media-router/catalog';
import {
  MAX_PRICING_ESTIMATE_BATCH,
  type GenerateInput,
  type Job,
  type OutputAsset,
  type PricingEstimateResponse,
  type RoutingPolicy,
} from '@media-router/contracts';
import { firstImage } from '../agent-setup-prompt';
import { privateWorkspaceHeaders, type PrivateWorkspaceAuthority } from './activity-view';
import { ApiResponseError, readApiJson } from './api-response';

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
    !estimate.workspaceEligibility?.hasActiveBillingHold &&
    estimate.recommendedMaxCostMicros === 0 &&
    estimate.appliedPromotion?.kind === 'free-generations' &&
    remaining >= 1
    ? { remaining, routeId: estimate.selectedRouteId }
    : null;
}

/**
 * Every image model that needs only a prompt, starting with the one that can cost least. A new
 * workspace should not start on a model that its maker is withdrawing, unless the key's profile
 * names it: that key may have no other.
 */
function cheapestImages(
  billing: 'managed' | 'byok',
  allowed: readonly string[] = [],
): GenerateInput[] {
  return catalog.models
    .filter(
      (model) => model.modality === 'image' && (!model.lifecycle || allowed.includes(model.id)),
    )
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
export function firstRequestChoices({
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
  const managed = cheapestImages('managed', profile?.policy.modelIds);
  return [
    [...(hosted ? [firstImage] : []), ...(hosted && !profile ? managed.slice(0, 5) : managed)],
    cheapestImages('byok', profile?.policy.modelIds),
  ].map((requests) => requests.map(limited));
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
    // The estimate still names a route during a billing hold, but the server refuses to run it.
    if (estimate.workspaceEligibility?.hasActiveBillingHold) continue;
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
  size = MAX_PRICING_ESTIMATE_BATCH,
): Promise<(PricingEstimateResponse | undefined)[]> {
  const batches = Array.from({ length: Math.ceil(requests.length / size) }, (_, index) =>
    requests.slice(index * size, (index + 1) * size),
  );
  const answers = await Promise.all(
    batches.map(async (batch) => {
      try {
        const { estimates } = await askEstimate<{ estimates: PricingEstimateResponse[] }>(
          '/v1/pricing/estimate/batch',
          { requests: batch },
          authority,
          signal,
        );
        if (!Array.isArray(estimates)) throw new Error('Estimate unavailable');
        return estimates;
      } catch (error) {
        if ((error as { code?: string }).code !== 'no_matching_route') throw error;
        return batch.length === 1 ? [undefined] : askEstimates(batch, authority, signal, 1);
      }
    }),
  );
  return answers.flat();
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
  for (const requests of firstRequestChoices({ hosted, profile })) {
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

/** The request key for a new key's first image. The page and the command must send the same one. */
export const firstRequestKey = (keyId: string) => `first-image-${keyId}`;

/** After this long, Activity is a better place to look. The command stops at the same time. */
const GIVE_UP_AFTER_SECONDS = 240;

const isFinished = (job: Job) =>
  ['failed', 'cancelled', 'submission-unknown'].includes(job.status) ||
  (job.status === 'succeeded' && job.deliveryStatus !== 'pending');

/** Says in plain words why there is no image. `ended` means that asking again gives the same answer. */
export class FirstImageError extends Error {
  constructor(
    message: string,
    readonly ended = false,
  ) {
    super(message);
    this.name = 'FirstImageError';
  }
}

/**
 * Makes the free image with the signed-in session, never with the new key. The command sends the
 * same request with the same request key, and the server keeps one job for both. So whichever comes
 * second gets the first one's image, and only one free image is used.
 */
export async function makeFirstImage({
  request,
  keyId,
  authority,
  signal,
  onAccepted,
  everyMs = 2_500,
}: {
  request: GenerateInput;
  keyId: string;
  authority: PrivateWorkspaceAuthority;
  signal: AbortSignal;
  onAccepted?: () => void;
  everyMs?: number;
}): Promise<OutputAsset> {
  // A press here says nothing about a price, so it may never cost anything.
  if (request.maxCostMicros !== 0) throw new FirstImageError('This image is not free.', true);
  // One limit, counted from the press. It also ends a request or a reply that hangs.
  const timeUp = AbortSignal.timeout(GIVE_UP_AFTER_SECONDS * 1_000);
  const stop = AbortSignal.any([signal, timeUp]);
  const throwIfStopped = () => {
    signal.throwIfAborted();
    // The image may still be made, or be ready. Another press asks for the same one.
    if (timeUp.aborted)
      throw new FirstImageError('This is taking longer than usual. Look in Activity in a while.');
  };
  const ask = async (path: string, init: RequestInit = {}) => {
    let response: Response;
    try {
      response = await fetch(path, {
        ...init,
        headers: { ...init.headers, ...privateWorkspaceHeaders(authority) },
        signal: stop,
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
      });
    } catch {
      throwIfStopped();
      throw new FirstImageError('We got no answer. Check your connection and try again.');
    }
    try {
      return await readApiJson<Job>(response, 'Something went wrong. Try again.', { signal: stop });
    } catch (cause) {
      throwIfStopped();
      throw cause;
    }
  };
  let job = await ask('/api/generations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': firstRequestKey(keyId) },
    body: JSON.stringify(request),
  });
  onAccepted?.();
  while (!isFinished(job)) {
    await new Promise((resolve) => setTimeout(resolve, everyMs));
    throwIfStopped();
    try {
      job = await ask(`/api/generations/${encodeURIComponent(job.id)}`);
    } catch (cause) {
      throwIfStopped();
      // The image is still being made. Only a refusal ends the wait.
      if (cause instanceof ApiResponseError && [401, 403, 404, 409].includes(cause.status))
        throw cause;
    }
  }
  const image = job.outputs.find((output) => output.mediaType.startsWith('image/'));
  if (!image)
    throw new FirstImageError(
      job.structuredError?.message ?? job.error ?? 'The image could not be made.',
      true,
    );
  return image;
}

/**
 * Makes one image and saves it. It repeats the same request with the same request key until the
 * image is ready, so it can never make or pay for a second one. The server holds each request open
 * for up to 25 seconds. A reply that is not an image is printed as it came.
 *
 * The server keeps a failed job under its request key, so a new try needs a new key. Only the free
 * command offers one. It makes that key from the failed job, so however often it then runs, it is
 * one new request. A request that can cost money keeps its one key.
 *
 * The file is named after the job. The same image lands on the same name, and another one never does.
 *
 * It needs only curl, and runs in sh, bash, zsh and dash. It has no comments and no “!”, because an
 * interactive shell changes both. The brackets keep its variables out of the person's own shell.
 */
function saveImageCommand({
  origin,
  requestKey,
  request,
}: {
  origin: string;
  requestKey: string;
  request: GenerateInput;
}): string {
  const free = request.maxCostMicros === 0;
  const retry = free
    ? `
  case \${OPENGEN_RETRY-} in "$key"-*) key=$OPENGEN_RETRY ;; esac`
    : '';
  const failed = free
    ? `echo 'No image was made, and no free image was used. To try again, paste this line, then run the same command again:'
        echo ${quote(`export OPENGEN_RETRY=${requestKey}-`)}"$id" ;;`
    : `echo ${quote(`No image was made. Look in ${origin}/app/activity for the reason and the cost. To try again, use ${origin}/playground, which shows the price first.`)} ;;`;
  return `(
  echo 'Making your image. This can take a minute.'
  key=${quote(requestKey)}${retry}
  stop=$(($(date +%s) + ${GIVE_UP_AFTER_SECONDS})); misses=0
  while :; do
    reply=$(curl -sS --max-time 60 -w '%{http_code}' -X POST ${quote(`${origin}/v1/generations`)} \\
      -H "Authorization: Bearer $OPENGEN_API_KEY" \\
      -H 'Content-Type: application/json' \\
      -H "Idempotency-Key: $key" \\
      -H 'Prefer: wait=25' \\
      -d ${quote(JSON.stringify(request))})
    body=\${reply%???}; code=\${reply#"\${reply%???}"}
    case $code in
      202) echo 'Still working on it.' ;;
      000 | 429 | 5??) misses=$((misses + 1)) ;;
      *) break ;;
    esac
    if [ $misses -ge 3 ] || [ "$(date +%s)" -ge $stop ]; then break; fi
    sleep 2
  done
  id=\${body#*'"id":"'}; id=\${id%%'"'*}
  output=\${body#*'"outputs":['}
  url=\${output#*'"url":"'}; url=\${url%%'"'*}
  type=\${output#*'"mediaType":"image/'}; type=\${type%%'"'*}
  case $url in
    http*)
      file=opengen-$id.$type
      if curl -fsSL --max-time 120 -o "$file.part" "$url" && mv -f "$file.part" "$file"; then
        echo "Saved $PWD/$file"; exit 0
      fi
      rm -f "$file.part"
      echo "The image is ready but was not saved. Open this link: $url" ;;
    *)
      case $body in *'"status":"failed"'* | *'"status":"cancelled"'*)
        ${failed}
      esac
      case $code in 202) ;; *) printf '%s\\n' "$body" ;; esac
      case $code in 202 | 000 | 429 | 5??)
        echo ${quote(`No image yet. Run the same command again later, or look in ${origin}/app/activity`)}
        echo 'It gives you the same image, not a second one.' ;;
      esac ;;
  esac
  exit 1
)`;
}

/** The same, with the new key. The key stays set for the next command in that terminal. */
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
  return `export OPENGEN_API_KEY=${quote(token)}
${saveImageCommand({ origin, requestKey: firstRequestKey(keyId), request })}`;
}
