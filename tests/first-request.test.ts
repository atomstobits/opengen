import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  catalog,
  CatalogError,
  estimateGenerationPricing,
  estimateGenerationPricingBatch,
} from '@media-router/catalog';
import {
  MAX_PRICING_ESTIMATE_BATCH,
  type GenerateInput,
  type PricingEstimateResponse,
} from '@media-router/contracts';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import { firstImage } from '../apps/web/app/agent-setup-prompt';
import {
  findFirstRequest,
  firstRequestChoices,
  firstRequestCurl,
  freeImageFrom,
  loadFreeImage,
  pickFirstRequest,
} from '../apps/web/app/dashboard/first-request';

const klingRoute = 'kling-ap-southeast-1/kling-kling-image-4.0';
const token = `og_sk_${'a'.repeat(64)}`;

/** A real estimate for a workspace that can run every route, unless told otherwise. */
function estimate(
  request: GenerateInput,
  {
    runs = true,
    balance = true,
  }: { runs?: boolean | ((modelId: string) => boolean); balance?: boolean } = {},
): PricingEstimateResponse {
  const canRun = typeof runs === 'function' ? runs(request.modelId) : runs;
  const reply = estimateGenerationPricing(request, {
    executableRouteIds: canRun
      ? catalog.routes.filter((r) => r.modelId === request.modelId).map((r) => r.id)
      : [],
  });
  return {
    ...reply,
    workspaceEligibility: {
      billingMode: request.billing === 'byok' ? 'byok' : 'managed',
      policyAllowed: true,
      sufficientBalance: request.billing === 'byok' ? null : balance,
      hasActiveBillingHold: false,
      executableCandidateCount: canRun ? 1 : 0,
      blockers: [],
    },
  };
}

/** What the hosted site answers for the free image while the workspace has some left. */
function freeEstimate(remaining: number): PricingEstimateResponse {
  return {
    ...estimate(firstImage, { runs: false }),
    selectedRouteId: klingRoute,
    recommendedMaxCostMicros: 0,
    appliedPromotion: {
      id: 'promo',
      kind: 'free-generations',
      label: 'Free',
      discountPercent: 100,
      listCostMicros: 56_700,
      effectiveCostMicros: 0,
      discountMicros: 56_700,
      remainingFreeUnits: remaining,
      quotaLimit: 2,
    },
  };
}

const isFreeRequest = (request: GenerateInput) => request.maxCostMicros === 0;

describe('which request a new key starts with', () => {
  it('asks the hosted site for the free image first, and never asks a self-hosted copy for it', () => {
    const [hosted] = firstRequestChoices({ hosted: true });
    expect(hosted![0]).toEqual(firstImage);
    expect(hosted!.filter(isFreeRequest)).toHaveLength(1);
    expect(firstRequestChoices({ hosted: false }).flat().some(isFreeRequest)).toBe(false);
  });

  it('sends only valid requests', () => {
    for (const hosted of [true, false])
      for (const request of firstRequestChoices({ hosted }).flat())
        expect(() => parseGenerationRequest(request)).not.toThrow();
  });

  it('asks the hosted site for only a few prices, so the answer is quick', () => {
    const managed = (options: Parameters<typeof firstRequestChoices>[0]) =>
      firstRequestChoices(options)
        .flat()
        .filter((request) => request.billing === 'managed');
    expect(managed({ hosted: true })).toHaveLength(6);
    // Few models may run on a self-hosted copy, or for a key with a routing profile, so ask for all.
    const all = managed({ hosted: false });
    expect(all.length).toBeGreaterThan(20);
    expect(managed({ hosted: true, profile: { policy: { authorOnly: true } } })).toHaveLength(
      all.length + 1,
    );
  });

  it('leaves out no provider that can make an image from a prompt', () => {
    const asked = firstRequestChoices({ hosted: false }).flat();
    const providers = (modelIds: string[]) =>
      new Set(
        catalog.routes
          .filter((route) => modelIds.includes(route.modelId) && route.adapter)
          .map((route) => route.deploymentId),
      );
    const kling = catalog.routes.find((route) => route.id === klingRoute)!;
    for (const billing of ['managed', 'byok'])
      expect(providers(asked.filter((r) => r.billing === billing).map((r) => r.modelId))).toContain(
        kling.deploymentId,
      );
  });

  it('prefers the request that can cost least, not the lowest guess', () => {
    const [low, sure] = firstRequestChoices({ hosted: false })[0]!;
    const picked = pickFirstRequest(
      [low!, sure!],
      [low!, sure!].map((request, index) => {
        const reply = estimate(request);
        const [cost, cap] = index === 0 ? [5_000, 90_000] : [10_000, 10_000];
        return {
          ...reply,
          recommendedMaxCostMicros: cap,
          candidates: reply.candidates.map((c) => ({ ...c, estimatedCostMicros: cost })),
        };
      }),
    );
    expect(picked!.request).toMatchObject({ modelId: sure!.modelId, maxCostMicros: 10_000 });
  });

  it('starts with the free image while the account has one left', () => {
    const [batch] = firstRequestChoices({ hosted: true });
    const picked = pickFirstRequest(
      batch!,
      batch!.map((r) => (isFreeRequest(r) ? freeEstimate(2) : estimate(r))),
    );
    expect(picked).toEqual({
      kind: 'free',
      remaining: 2,
      request: { ...firstImage, routeId: klingRoute },
    });
  });

  it('calls nothing free unless the estimate says all of it', () => {
    const free = freeEstimate(1);
    expect(freeImageFrom(free)).toEqual({ remaining: 1, routeId: klingRoute });
    for (const reply of [
      undefined,
      freeEstimate(0),
      { ...free, selectedRouteId: null },
      { ...free, recommendedMaxCostMicros: 1 },
      { ...free, recommendedMaxCostMicros: null },
      { ...free, appliedPromotion: undefined },
      { ...free, appliedPromotion: { ...free.appliedPromotion!, kind: 'percent-discount' } },
    ])
      expect(freeImageFrom(reply as PricingEstimateResponse | undefined)).toBeNull();
  });

  it('offers the cheapest image at its live price when no free one is left', () => {
    const [batch] = firstRequestChoices({ hosted: true });
    const replies = batch!.map((r) => estimate(r, { runs: !isFreeRequest(r) }));
    const picked = pickFirstRequest(batch!, replies);
    if (picked?.kind !== 'paid') throw new Error('expected a paid request');
    const reply = replies[batch!.findIndex((r) => r.modelId === picked.request.modelId)]!;
    const cheapest = Math.min(...replies.slice(1).map((r) => r.recommendedMaxCostMicros!));
    expect(picked.request).toEqual({
      modelId: reply.modelId,
      operation: 'text-to-image',
      billing: 'managed',
      input: firstImage.input,
      maxCostMicros: cheapest,
    });
    expect(picked.costMicros).toBeGreaterThan(0);
    expect(picked.costMicros).toBeLessThanOrEqual(cheapest);
    expect(picked.needsCredit).toBe(false);
    expect(picked.modelName).toBe(catalog.models.find((m) => m.id === reply.modelId)!.name);
  });

  it('skips a cheaper model this workspace cannot run', () => {
    const [batch] = firstRequestChoices({ hosted: false });
    const only = 'openai/gpt-image-2';
    const picked = pickFirstRequest(
      batch!,
      batch!.map((r) => estimate(r, { runs: (id) => id === only })),
    );
    expect(picked).toMatchObject({ kind: 'paid', request: { modelId: only } });
  });

  it('says when the workspace needs credit first', () => {
    const [batch] = firstRequestChoices({ hosted: true });
    const picked = pickFirstRequest(
      batch!,
      batch!.map((r) => estimate(r, { runs: !isFreeRequest(r), balance: false })),
    );
    expect(picked).toMatchObject({ kind: 'paid', needsCredit: true });
  });

  it('can use the workspace’s own provider key, which needs no credit and takes no cap', () => {
    const own = firstRequestChoices({ hosted: false }).find((b) => b[0]!.billing === 'byok')!;
    expect(own.every((r) => r.billing === 'byok')).toBe(true);
    const picked = pickFirstRequest(
      own,
      own.map((r) => ({ ...estimate(r), recommendedMaxCostMicros: null })),
    );
    if (picked?.kind !== 'paid') throw new Error('expected a paid request');
    expect(picked.needsCredit).toBe(false);
    expect(picked.costMicros).toBeGreaterThan(0);
    expect(picked.request.billing).toBe('byok');
    expect(picked.request).not.toHaveProperty('maxCostMicros');
  });

  it('offers nothing when nothing can run', () => {
    const [batch] = firstRequestChoices({ hosted: false });
    expect(
      pickFirstRequest(
        batch!,
        batch!.map((r) => estimate(r, { runs: false })),
      ),
    ).toBeNull();
  });

  it('offers nothing while a billing hold blocks every generation', () => {
    const [requests] = firstRequestChoices({ hosted: true });
    const held = requests!.map((request) => {
      const reply = isFreeRequest(request) ? freeEstimate(2) : estimate(request);
      const eligibility = { ...reply.workspaceEligibility!, hasActiveBillingHold: true };
      return { ...reply, workspaceEligibility: eligibility };
    });
    expect(freeImageFrom(held[0])).toBeNull();
    expect(pickFirstRequest(requests!, held)).toBeNull();
  });

  it('prices the request under the key’s routing profile without copying the profile into it', () => {
    const policy = { authorOnly: true };
    const [batch] = firstRequestChoices({
      hosted: true,
      profile: { policy, maxCostMicros: 20_000 },
    });
    expect(batch!.every((r) => r.routing === policy)).toBe(true);
    expect(batch![0]!.maxCostMicros).toBe(0);
    expect(batch!.slice(1).every((r) => r.maxCostMicros === 20_000)).toBe(true);
    const picked = pickFirstRequest(
      batch!,
      batch!.map((r) => (isFreeRequest(r) ? freeEstimate(1) : estimate(r))),
    );
    expect(picked!.request).not.toHaveProperty('routing');
  });
});

describe('the command beside a new key', () => {
  const origin = 'https://opengen.dev';
  const request = { ...firstImage, routeId: klingRoute };

  /** Runs the command in a real shell with a stand-in for curl, and returns what curl was given. */
  function run(command: string): string[] {
    const output = execFileSync(
      'sh',
      ['-c', `curl() { for a in "$@"; do printf '%s\\0' "$a"; done; }\n${command}`],
      { encoding: 'utf8' },
    );
    return output.split('\0').slice(0, -1);
  }

  it('sends one valid generation with the key, a spend cap and a fixed request key', () => {
    const args = run(firstRequestCurl({ origin, token, keyId: 'key-1', request }));
    expect(args).toContain(`${origin}/v1/generations`);
    const headers = args.filter((_, i) => args[i - 1] === '-H');
    expect(headers).toEqual([
      `Authorization: Bearer ${token}`,
      'Content-Type: application/json',
      'Idempotency-Key: first-image-key-1',
      'Prefer: wait=20',
    ]);
    const body = JSON.parse(args[args.indexOf('-d') + 1]!);
    expect(body).toEqual(request);
    expect(body.maxCostMicros).toBe(0);
    expect(() => parseGenerationRequest(body)).not.toThrow();
  });

  it('puts the key in the Authorization header and nowhere else', () => {
    const args = run(firstRequestCurl({ origin, token, keyId: 'key-1', request }));
    expect(args.filter((arg) => arg.includes(token))).toEqual([`Authorization: Bearer ${token}`]);
  });

  it('gives the same command each time, so a second run returns the same image', () => {
    const options = { origin, token, keyId: 'key-1', request };
    expect(firstRequestCurl(options)).toBe(firstRequestCurl(options));
    expect(firstRequestCurl({ ...options, keyId: 'key-2' })).toContain('first-image-key-2');
  });

  it('keeps quotes safe in the shell', () => {
    const quoted = { ...request, input: { prompt: `A cat's "boat" $(whoami)` } };
    const args = run(
      firstRequestCurl({ origin: "https://a'b.test", token, keyId: 'k', request: quoted }),
    );
    expect(args).toContain("https://a'b.test/v1/generations");
    expect(JSON.parse(args[args.indexOf('-d') + 1]!)).toEqual(quoted);
  });
});

describe('asking the live estimate', () => {
  const authority = { workspaceId: 'studio', recoveryScope: 'scope' };
  const signal = new AbortController().signal;
  afterEach(() => vi.unstubAllGlobals());

  /** Answers each estimate call from the requests it was sent, and records the calls. */
  function gateway(answer: (request: GenerateInput) => PricingEstimateResponse) {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const body = JSON.parse(String(init.body));
      return Response.json(
        body.requests ? { estimates: body.requests.map(answer) } : answer(body as GenerateInput),
      );
    });
    return calls;
  }

  it('uses the signed-in session for this workspace, never the new key', async () => {
    const calls = gateway((r) => (isFreeRequest(r) ? freeEstimate(2) : estimate(r)));
    const first = await findFirstRequest({ hosted: true, authority, signal });
    expect(first).toMatchObject({ kind: 'free', remaining: 2 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/v1/pricing/estimate/batch');
    expect(calls[0]!.init.credentials).toBe('same-origin');
    expect(calls[0]!.init.headers).toEqual({
      'Content-Type': 'application/json',
      'x-opengen-workspace': 'studio',
      'x-opengen-recovery-scope': 'scope',
    });
  });

  it('tries the workspace’s own provider keys before it asks for credit', async () => {
    const managedOnly = (balance: boolean, own: boolean) => (r: GenerateInput) =>
      estimate(r, { runs: r.billing === 'byok' ? own : !isFreeRequest(r), balance });
    gateway(managedOnly(false, true));
    expect(await findFirstRequest({ hosted: true, authority, signal })).toMatchObject({
      kind: 'paid',
      needsCredit: false,
      request: { billing: 'byok' },
    });
    gateway(managedOnly(false, false));
    expect(await findFirstRequest({ hosted: false, authority, signal })).toMatchObject({
      kind: 'paid',
      needsCredit: true,
      request: { billing: 'managed' },
    });
  });

  it('compares every model, whether or not there is credit for one', async () => {
    const models = firstRequestChoices({ hosted: false })[0]!.map((r) => r.modelId);
    expect(models.length).toBeGreaterThan(MAX_PRICING_ESTIMATE_BATCH);
    // The published prices put this model last. Here it is the one that can cost least.
    const cheapest = models.at(-1)!;
    for (const balance of [true, false]) {
      const calls = gateway((r) => ({
        ...estimate(r, { runs: r.billing === 'managed', balance }),
        ...(r.modelId === cheapest && { recommendedMaxCostMicros: 1 }),
      }));
      expect(await findFirstRequest({ hosted: false, authority, signal })).toMatchObject({
        needsCredit: !balance,
        request: { modelId: cheapest, maxCostMicros: 1 },
      });
      for (const { init } of calls)
        expect(JSON.parse(String(init.body)).requests.length).toBeLessThanOrEqual(
          MAX_PRICING_ESTIMATE_BATCH,
        );
    }
  });

  describe('for a key whose routing profile rules models out', () => {
    /** Like the server, refuses the whole call when the profile leaves one model with no route. */
    function strictGateway(free = 0) {
      const sizes: number[] = [];
      vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        const { requests } = JSON.parse(String(init.body)) as { requests: GenerateInput[] };
        sizes.push(requests.length);
        try {
          const reply = estimateGenerationPricingBatch(requests, {
            executableRouteIds: catalog.routes.map((route) => route.id),
          });
          return Response.json({
            ...reply,
            estimates: reply.estimates.map((item, index) =>
              free && isFreeRequest(requests[index]!) ? freeEstimate(free) : item,
            ),
          });
        } catch (error) {
          const { code, message } = error as CatalogError;
          return Response.json({ error: { code, message } }, { status: 400 });
        }
      });
      return sizes;
    }
    const only = (providerId: string) => ({ policy: { providerIds: [providerId] } });

    it('finds the free image, or else a model the profile allows', async () => {
      const ask = (hosted: boolean) =>
        findFirstRequest({ hosted, profile: only('kling'), authority, signal });
      strictGateway(2);
      expect(await ask(true)).toMatchObject({ kind: 'free', remaining: 2 });
      strictGateway();
      expect(await ask(false)).toMatchObject({
        kind: 'paid',
        request: { modelId: 'kling/kling-image-4.0', billing: 'managed' },
      });
    });

    it('says nothing can run, not that the check failed, when the profile allows none', async () => {
      strictGateway();
      expect(
        await findFirstRequest({ hosted: true, profile: only('none'), authority, signal }),
      ).toBeNull();
    });

    it('does not ask one at a time when the profile rules nothing out', async () => {
      const sizes = strictGateway(1);
      await findFirstRequest({
        hosted: true,
        profile: { policy: { preference: 'cost' } },
        authority,
        signal,
      });
      expect(sizes.every((size) => size > 1)).toBe(true);
    });

    it('still reports any other refusal, without asking again', async () => {
      const refuse = vi.fn(async () =>
        Response.json({ error: { code: 'invalid_input' } }, { status: 400 }),
      );
      vi.stubGlobal('fetch', refuse);
      await expect(findFirstRequest({ hosted: true, authority, signal })).rejects.toThrow();
      expect(refuse).toHaveBeenCalledTimes(1);
    });
  });

  it('fails loudly for a new key and quietly for the home page', async () => {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 503 }));
    await expect(findFirstRequest({ hosted: true, authority, signal })).rejects.toThrow();
    expect(await loadFreeImage(authority, signal)).toBeNull();
    vi.stubGlobal('fetch', async () => Response.json({ unexpected: true }));
    await expect(findFirstRequest({ hosted: true, authority, signal })).rejects.toThrow();
    expect(await loadFreeImage(authority, signal)).toBeNull();
  });

  it('tells the home page about the free image from the same estimate', async () => {
    const calls = gateway(() => freeEstimate(1));
    expect(await loadFreeImage(authority, signal)).toEqual({ remaining: 1, routeId: klingRoute });
    expect(calls.map((call) => call.url)).toEqual(['/v1/pricing/estimate']);
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual(firstImage);
  });
});
