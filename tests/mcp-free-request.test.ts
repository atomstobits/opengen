import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { catalog } from '@media-router/catalog';
import { modelLifecycles } from '@media-router/contracts';
import { validateGenerationInput } from '@media-router/contracts/generation';
import type { AccountStore } from '@media-router/engine';
import { buildApp, type EngineLike } from '../apps/server/src/app';
import {
  formatFreeImageUploadTip,
  formatFreeOfferInsteadText,
  formatFreeOfferUseText,
  offerFreeOfferArguments,
  useFreeOfferArguments,
  type ServerExtension,
  type ServerWorkspaceFreeOffer,
} from '../apps/server/src/extensions';
import { generationSchema } from '../apps/server/src/validation';

const id = 'acb44a4c-3cc8-4c24-a44c-8c78829d585d';
const modelId = 'kling/kling-image-4.0';
const routeId = 'kling-ap-southeast-1/kling-kling-image-4.0';
const standingNote = 'New accounts get 2 free Kling Image 4.0 generations.';
const usedUp: ServerWorkspaceFreeOffer = {
  note: 'This workspace has used its 2 free Kling Image 4.0 generations.',
  routeId,
};
const freeArguments = {
  modelId,
  operation: 'text-to-image' as const,
  billing: 'managed' as const,
  maxCostMicros: 0 as const,
  waitMs: 40_000,
};
const twoLeft: ServerWorkspaceFreeOffer = {
  note: 'This workspace has 2 free Kling Image 4.0 generations left.',
  routeId,
  freeOffer: {
    modelId,
    operation: 'text-to-image',
    routeId,
    remainingFreeUnits: 2,
    arguments: freeArguments,
  },
};
const engineRefusal =
  'This request needs a hold of 31500 micro-USD, above the effective maxCostMicros of 0. No job was admitted.';

const result = {
  id,
  workspaceId: 'owner',
  status: 'succeeded',
  deliveryStatus: 'available',
  routeId,
  deploymentId: 'kling-ap-southeast-1',
  input: {
    modelId,
    operation: 'text-to-image',
    billing: 'managed',
    input: { prompt: 'A quiet shore' },
  } as Record<string, unknown>,
  outputs: [],
  error: null,
  createdAt: '2026-12-24T10:00:00.000Z',
  updatedAt: '2026-12-24T10:00:30.000Z',
  reservedMicros: 0,
  settledMicros: 0 as number | null,
  attemptCount: 1,
};

interface Options {
  /** What the free offer lookup says about this workspace. */
  own?: ServerWorkspaceFreeOffer | (() => Promise<ServerWorkspaceFreeOffer>);
  job?: Record<string, unknown>;
  refuseWith?: Record<string, unknown>;
  estimate?: () => Promise<unknown>;
  availableMicros?: number;
}

const priced = (sufficientBalance: boolean) => ({
  modelId,
  operation: 'text-to-image',
  estimateOnly: true,
  currency: 'USD',
  selectedRouteId: routeId,
  candidates: [{ routeId, estimatedCostMicros: 31_500, executable: true, reason: null }],
  notices: [],
  lowestEstimatedCostMicros: 31_500,
  recommendedMaxCostMicros: 31_500,
  workspaceEligibility: {
    billingMode: 'managed',
    policyAllowed: true,
    sufficientBalance,
    hasActiveBillingHold: false,
    executableCandidateCount: 1,
    blockers: sufficientBalance
      ? []
      : ['Workspace available balance is below the estimated reservation.'],
  },
});

async function start(options: Options = {}) {
  const refuse = async () => {
    throw Object.assign(new Error(engineRefusal), {
      statusCode: 402,
      code: 'budget_exceeded',
      ...(options.refuseWith ?? {}),
    });
  };
  const submit = vi.fn(options.job ? async () => options.job : refuse);
  const estimateGeneration = vi.fn(options.estimate ?? (async () => priced(true)));
  const hosted: ServerExtension = {
    id: 'test-free-offer',
    getRouteOffers: () => [{ routeIds: [routeId], freeNote: standingNote }],
    getWorkspaceFreeOffer: () => (typeof options.own === 'function' ? options.own() : options.own),
    getInsufficientBalanceExtras: ({ surface, requiredMicros, availableMicros }) =>
      surface === 'rest'
        ? { billingUrl: `https://opengen.example/billing?${requiredMicros}-${availableMicros}` }
        : { topUpTool: 'create_topup_link', minTopUpUsd: 10 },
  };
  const app = await buildApp({
    engine: {
      accounts: {
        authenticate: async () => ({ workspaceId: 'owner', scopes: ['read', 'generate'] }),
      } as unknown as AccountStore,
      getExecutableRouteIds: () => [routeId],
      submit,
      estimateGeneration,
      getJob: async () => options.job ?? null,
      lookupJob: async () => options.job ?? null,
      listJobs: async () => [],
      cancel: async () => null,
      getBalance: async () => ({
        availableMicros: options.availableMicros ?? 0,
        reservedMicros: 0,
        currency: 'USD',
      }),
      routeMetrics: async () => [],
    } as unknown as EngineLike,
    publicUrl: 'https://opengen.example',
    extensions: options.own === undefined ? [] : [hosted],
    env: { NODE_ENV: 'test' },
  });
  const rpc = async (method: string, params: object, url = '/mcp') =>
    (
      await app.inject({
        method: 'POST',
        url,
        headers: { accept: 'application/json', authorization: 'Bearer fixture' },
        payload: { jsonrpc: '2.0', id: 1, method, params },
      })
    ).json().result;
  const post = async (more: object = {}) =>
    app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: { authorization: 'Bearer fixture', 'idempotency-key': 'first-image' },
      payload: {
        modelId,
        operation: 'text-to-image',
        billing: 'managed',
        input: { prompt: 'A quiet shore' },
        maxCostMicros: 0,
        ...more,
      },
    });
  return {
    app,
    post,
    submit,
    estimateGeneration,
    rpc,
    call: (name: string, args: object = {}, url?: string) =>
      rpc('tools/call', { name, arguments: args }, url),
  };
}
type Server = Awaited<ReturnType<typeof start>>;
const generate = (server: Server, more: object = {}) =>
  server.call('generate', {
    modelId,
    operation: 'text-to-image',
    billing: 'managed',
    input: { prompt: 'A quiet shore' },
    maxCostMicros: 0,
    idempotencyKey: 'first-image',
    ...more,
  });

describe('a request with a $0 cap that is not free', () => {
  let server: Server | undefined;
  afterEach(async () => {
    await server?.app.close();
    server = undefined;
  });
  const refused = async (options: Options, more?: object) => {
    server = await start(options);
    const answer = await generate(server, more);
    expect(answer.isError).toBe(true);
    return answer.structuredContent.error;
  };

  it('says why, what it costs, and to ask before paying', async () => {
    const error = await refused({ own: usedUp, availableMicros: 5_000_000 });
    expect(error.code).toBe('budget_exceeded');
    expect(error.message).toContain('made no job');
    expect(error.message).toContain(usedUp.note);
    expect(error.message).toContain('$0.0315');
    expect(error.message).toContain(routeId);
    expect(error).toMatchObject({ routeId, recommendedMaxCostMicros: 31_500 });
    expect(error.nextAction).toMatch(/tell the user this price/i);
    expect(error.nextAction).toMatch(/say yes/i);
    expect(error.nextAction).toContain('maxCostMicros 31500 and a new idempotencyKey');
    expect(error).not.toHaveProperty('topUpTool');
    expect(error).not.toHaveProperty('freeOffer');
    // The price has to be the one without the cap that refused it.
    const [asked] = server!.estimateGeneration.mock.calls[0] as unknown as [object];
    expect(asked).not.toHaveProperty('maxCostMicros');
    // It explains the refusal. It never sends the request again.
    expect(server!.submit).toHaveBeenCalledTimes(1);
  });

  it('names the top-up when the credit is missing too', async () => {
    const error = await refused({ own: usedUp, estimate: async () => priced(false) });
    expect(error).toMatchObject({
      code: 'budget_exceeded',
      topUpTool: 'create_topup_link',
      minTopUpUsd: 10,
      shortfallMicros: 31_500,
    });
    const { nextAction } = error;
    expect(nextAction).toContain(
      'Call create_topup_link with amountUsd 10 directly (never charges; reuses any open $10 link)',
    );
    expect(nextAction).toContain('Pay $10 directly on Stripe via checkoutUrl');
    expect(nextAction).toContain('Choose another amount via chooseOtherAmountUrl');
    // The yes to the price comes before the payment.
    expect(nextAction.search(/wait for a yes/i)).toBeGreaterThanOrEqual(0);
    expect(nextAction.search(/wait for a yes/i)).toBeLessThan(
      nextAction.indexOf('create_topup_link'),
    );
  });

  it.each([
    ['with credit', { availableMicros: 5_000_000 }],
    ['without credit', { estimate: async () => priced(false) }],
    ['without a price', { estimate: async () => Promise.reject(new Error('no price')) }],
  ])(
    'offers a free image for another model last, and only with a yes, %s',
    async (_name, options) => {
      const error = await refused({ own: twoLeft, ...options });
      expect(error.freeOffer).toEqual(twoLeft.freeOffer);
      // What the person asked for comes first: its price, and what to do about it.
      expect(error.message).not.toContain('2 free Kling Image 4.0 generations left');
      expect(error.nextAction).toMatch(/^(?:Tell the user this price|Call estimate_cost without)/);
      const [request, offer] = error.nextAction.split(twoLeft.note);
      expect(request).not.toContain('freeOffer');
      expect(offer).toMatch(
        /you may offer .*only if they say yes, call generate with freeOffer\.arguments/i,
      );
    },
  );

  it('promises nothing free on a gateway without an offer', async () => {
    const error = await refused({});
    expect(error.code).toBe('budget_exceeded');
    expect(error.message).toContain('$0.0315');
    expect(JSON.stringify(error)).not.toMatch(/free (?:image|generation|one)/i);
  });

  it('still explains itself when the price or the offer cannot be read', async () => {
    const fail = async () => {
      throw new Error('database unavailable');
    };
    const error = await refused({ own: fail, estimate: fail });
    expect(error.code).toBe('budget_exceeded');
    expect(error.message).toContain('made no job');
    expect(error.nextAction).toContain('estimate_cost');
    expect(error.nextAction).toMatch(/only after the user says yes/i);
  });

  it('leaves a refusal above a real cap as it is', async () => {
    const error = await refused({ own: usedUp }, { maxCostMicros: 10_000 });
    expect(error).toEqual({ code: 'budget_exceeded', message: engineRefusal });
    expect(server!.estimateGeneration).not.toHaveBeenCalled();
  });

  it('offers remaining free generations before topUpTool when positive-cap budget_exceeded also lacks workspace credit', async () => {
    const error = await refused(
      {
        own: twoLeft,
        availableMicros: 38_320,
        refuseWith: { requiredMicros: 280_000, availableMicros: 38_320 },
      },
      { maxCostMicros: 38_320 },
    );
    expect(error).toMatchObject({
      code: 'budget_exceeded',
      fundingRequired: true,
      requiredMicros: 280_000,
      availableMicros: 38_320,
      shortfallMicros: 241_680,
      topUpTool: 'create_topup_link',
      minTopUpUsd: 10,
      freeOffer: twoLeft.freeOffer,
    });
    expect(error.billingUrl).toBeUndefined();
    expect(error.nextAction).toContain(
      'Call create_topup_link with amountUsd 10 directly (never charges; reuses any open $10 link)',
    );
    expect(error.nextAction).toContain('Pay $10 directly on Stripe via checkoutUrl');
    expect(error.nextAction).toContain('Choose another amount via chooseOtherAmountUrl');
    expect(error.nextAction).toContain('maxCostMicros 280000');
    expect(error.nextAction).toContain(twoLeft.note);
    // Free offer must precede paid approval and top-up guidance.
    expect(error.nextAction.indexOf(twoLeft.note)).toBeLessThan(
      error.nextAction.indexOf('create_topup_link'),
    );
    expect(error.nextAction.indexOf(twoLeft.note)).toBeLessThan(
      error.nextAction.indexOf('wait for a yes'),
    );
    expect(server!.estimateGeneration).not.toHaveBeenCalled();
  });

  it('distinguishes a blocking credential ceiling before prescribing a funded retry', async () => {
    const error = await refused(
      {
        own: usedUp,
        availableMicros: 38_320,
        refuseWith: {
          requiredMicros: 280_000,
          availableMicros: 38_320,
          credentialCeilingMicros: 40_000,
        },
      },
      { maxCostMicros: 38_320 },
    );
    expect(error).toMatchObject({
      code: 'budget_exceeded',
      fundingRequired: true,
      shortfallMicros: 241_680,
      credentialCeilingMicros: 40_000,
      topUpTool: 'create_topup_link',
    });
    expect(error.nextAction).toContain('per-request limit of $0.04');
    expect(error.nextAction).toContain('raises or replaces that credential limit');
    expect(error.nextAction).not.toContain('call generate with maxCostMicros 280000');
    expect(server!.estimateGeneration).not.toHaveBeenCalled();
  });

  it('does not attach top-up advice when positive-cap budget_exceeded has sufficient credit', async () => {
    const error = await refused(
      {
        own: usedUp,
        availableMicros: 5_000_000,
        refuseWith: { requiredMicros: 280_000, availableMicros: 5_000_000 },
      },
      { maxCostMicros: 38_320 },
    );
    expect(error).toEqual({ code: 'budget_exceeded', message: engineRefusal });
    expect(server!.estimateGeneration).not.toHaveBeenCalled();
  });
});

describe('the same refusal over REST', () => {
  let server: Server | undefined;
  afterEach(async () => {
    await server?.app.close();
    server = undefined;
  });
  const refused = async (options: Options, more?: object) => {
    server = await start(options);
    const response = await server.post(more);
    expect(response.statusCode).toBe(402);
    const { error } = response.json();
    expect(error.code).toBe('budget_exceeded');
    return error.message as string;
  };
  const price =
    'This request is not free, so OpenGen made no job and charged nothing. It costs $0.0315 on route kling-ap-southeast-1/kling-kling-image-4.0.';
  const again = 'send it again with maxCostMicros 31500 and a new Idempotency-Key.';

  it('gives the price, how to pay, and why no free image is left', async () => {
    expect(await refused({ own: usedUp, availableMicros: 5_000_000 })).toBe(
      `${price} If this price is approved, ${again} ${usedUp.note}`,
    );
    const [asked] = server!.estimateGeneration.mock.calls[0] as unknown as [object];
    expect(asked).not.toHaveProperty('maxCostMicros');
    expect(server!.submit).toHaveBeenCalledTimes(1);
  });

  it('says where to add credit when that is missing too', async () => {
    expect(await refused({ own: usedUp, estimate: async () => priced(false) })).toBe(
      `${price} If this price is approved, add credit at https://opengen.example/billing?31500-0, then ${again} ${usedUp.note}`,
    );
  });

  it('names free images for another model last, without the tools that only MCP has', async () => {
    const message = await refused({ own: twoLeft, availableMicros: 5_000_000 });
    expect(message.startsWith(price)).toBe(true);
    expect(message.endsWith(twoLeft.note)).toBe(true);
    expect(message).not.toMatch(/freeOffer|call generate|create_topup_link/);
  });

  it('gives only the price on a gateway without an offer', async () => {
    expect(await refused({ availableMicros: 5_000_000 })).toBe(
      `${price} If this price is approved, ${again}`,
    );
    await server!.app.close();
    // Nobody can buy credit here, so it names no page for that.
    const poor = await refused({ estimate: async () => priced(false) });
    expect(poor).toContain(price);
    expect(poor).not.toMatch(/billing|free (?:image|generation)/i);
  });

  it('keeps the words of the engine when the price cannot be read', async () => {
    const fail = async () => {
      throw new Error('database unavailable');
    };
    expect(await refused({ own: usedUp, estimate: fail })).toBe(`${engineRefusal} ${usedUp.note}`);
    await server!.app.close();
    expect(await refused({ own: fail, estimate: fail })).toBe(engineRefusal);
  });

  it('leaves other refusals as they are', async () => {
    expect(await refused({ own: usedUp }, { maxCostMicros: 10_000 })).toBe(engineRefusal);
    await server!.app.close();
    expect(await refused({ own: usedUp }, { billing: 'byok' })).toBe(engineRefusal);
    expect(server!.estimateGeneration).not.toHaveBeenCalled();
  });
});

describe('a refusal that takes long to explain', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** The answer, and how long it took. */
  async function timed<T>(request: Promise<T>) {
    const startedAt = Date.now();
    let answer: { value: T } | undefined;
    void request.then((value) => {
      answer = { value };
    });
    while (!answer && Date.now() - startedAt < 60_000) {
      vi.advanceTimersByTime(250);
      for (let turn = 0; turn < 6; turn += 1) await new Promise((done) => setImmediate(done));
    }
    if (!answer) throw new Error('No answer within a minute.');
    return { value: answer.value, took: Date.now() - startedAt };
  }
  const never = () => new Promise<never>(() => {});

  it('still arrives before the stream closes', async () => {
    const server = await start({ own: usedUp, estimate: never });
    try {
      const { value, took } = await timed(generate(server));
      expect(value.structuredContent.error.code).toBe('budget_exceeded');
      expect(took).toBeLessThan(43_500);
    } finally {
      await server.app.close();
    }
  });

  // What is left for free is an extra. The price must not wait for it.
  it('gives the price without the free offer when that lookup hangs', async () => {
    const server = await start({ own: never, availableMicros: 5_000_000 });
    try {
      const mcp = await timed(generate(server));
      expect(mcp.value.structuredContent.error).toMatchObject({
        code: 'budget_exceeded',
        recommendedMaxCostMicros: 31_500,
      });
      expect(mcp.value.structuredContent.error).not.toHaveProperty('freeOffer');
      expect(mcp.took).toBeLessThan(3_000);
      const rest = await timed(server.post());
      expect(rest.value.statusCode).toBe(402);
      expect(rest.value.json().error.message).toContain('It costs $0.0315');
      expect(rest.took).toBeLessThan(3_000);
    } finally {
      await server.app.close();
    }
  });
});

describe('what an assistant says after a result', () => {
  let server: Server | undefined;
  afterEach(async () => {
    await server?.app.close();
    server = undefined;
  });
  const nextActions = async (options: Options) => {
    server = await start(options);
    const replies = [
      await generate(server),
      await server.call('job_get', { id }),
      await server.call('job_preview', { id }),
    ];
    return replies.map((reply) => reply.structuredContent.nextAction as string | undefined);
  };

  it('names the model and the route of a free one, and how many are left', async () => {
    const oneLeft = {
      ...twoLeft,
      note: 'This workspace has 1 free Kling Image 4.0 generation left.',
      freeOffer: { ...twoLeft.freeOffer!, remainingFreeUnits: 1 },
    };
    for (const nextAction of await nextActions({ job: result, own: oneLeft })) {
      expect(nextAction).toContain('Kling Image 4.0');
      expect(nextAction).toContain('the official Kling AI route');
      expect(nextAction).toMatch(/it was free/);
      expect(nextAction).toContain(oneLeft.note);
      expect(nextAction).toContain('create_topup_link');
      expect(nextAction).toContain('$10+');
      expect(nextAction).toContain('Seedance 2.6');
      expect(nextAction).not.toContain('Seedance 2.5');
    }
    const oneLeftReply = await generate(server!);
    expect(oneLeftReply.structuredContent.freeOfferExhausted).toBeUndefined();
  });

  it('names no model that is shutting down when it offers paid ones', async () => {
    const leaving = catalog.models.filter(({ id }) => modelLifecycles[id]).map(({ name }) => name);
    expect(leaving).toContain('GPT Image 2');
    for (const nextAction of await nextActions({ job: result, own: usedUp })) {
      const [, listed] = /such as (.+?) \(/.exec(nextAction!)!;
      const named = listed!.split(/, | or /).filter(Boolean);
      expect(named.length).toBeGreaterThan(2);
      for (const name of named) {
        expect(catalog.models.map((model) => model.name)).toContain(name);
        expect(leaving).not.toContain(name);
      }
    }
  });

  it('allows direct non-charging create_topup_link + upgradeBridge when free starter quota is exhausted, while keeping wait-for-yes when quota remains or is held', async () => {
    for (const nextAction of await nextActions({ job: result, own: usedUp })) {
      const offer = nextAction!.slice(nextAction!.indexOf(usedUp.note) + usedUp.note.length);
      expect(offer).toMatch(/^ If the user wants to keep going /);
      expect(offer).toContain('video or image-editing models');
      expect(offer).toContain('Seedance 2.6');
      expect(offer).toContain('never charges; reuses any open $10 link');
      expect(offer).toContain('paying $10 directly or choosing another amount ($10+)');
      expect(offer).toContain('do not link raw /billing');
      expect(offer).not.toMatch(/wait for a yes/i);
      expect(offer).toContain(
        'confirm the estimated price before calling generate on a paid model',
      );
    }
    const exhaustedReply = await generate(server!);
    expect(exhaustedReply.structuredContent.freeOfferExhausted).toBe(true);
    expect(exhaustedReply.structuredContent.upgradeBridge).toEqual({
      reason: 'free_starter_exhausted',
      recommendedModels: [
        { id: 'bytedance/seedance-2.6', name: 'Seedance 2.6', category: 'video' },
        { id: 'kling/kling-4.0', name: 'Kling 4.0', category: 'video' },
        { id: 'google/nano-banana-3', name: 'Nano Banana 3', category: 'image-edit' },
        { id: 'openai/gpt-image-2.5-flare', name: 'GPT Image 2.5 Flare', category: 'image-edit' },
      ],
      topUpTool: 'create_topup_link',
      defaultAmountUsd: 10,
    });
    await server!.app.close();

    // Quota held for in-flight jobs must not be flagged as permanently exhausted and still waits for a yes.
    const heldQuota: ServerWorkspaceFreeOffer = {
      note: 'This account’s 2 free Kling Image 4.0 generations are used, or held for jobs that are still running.',
      routeId,
      freeUnitsHeld: true,
    };
    server = await start({ job: result, own: heldQuota });
    const heldReply = await generate(server);
    expect(heldReply.structuredContent.freeOfferExhausted).toBeUndefined();
    expect(heldReply.structuredContent.upgradeBridge).toBeUndefined();
    expect(heldReply.structuredContent.topUpTool).toBe('create_topup_link');
    expect(heldReply.structuredContent.nextAction).toContain(heldQuota.note);
    expect(heldReply.structuredContent.nextAction).toMatch(/wait for a yes/i);
    expect(heldReply.structuredContent.nextAction).not.toContain(
      'video or image-editing models that need credit',
    );
  });

  it('names no top-up tool on the read-only connection, which does not have it', async () => {
    server = await start({ job: result, own: usedUp });
    const tools = (await server.rpc('tools/list', {}, '/mcp/readonly')).tools as { name: string }[];
    expect(tools.map(({ name }) => name)).toContain('job_get');
    expect(tools.map(({ name }) => name)).not.toContain('create_topup_link');
    const reply = await server.call('job_get', { id }, '/mcp/readonly');
    expect(reply.structuredContent.nextAction).toMatch(/it was free/);
    expect(reply.structuredContent.nextAction).toContain(usedUp.note);
    expect(JSON.stringify(reply)).not.toContain('create_topup_link');
    expect(reply.structuredContent).not.toHaveProperty('topUpTool');
  });

  it('says that a result is missing when only some of them could be delivered', async () => {
    const partial = {
      ...result,
      deliveryStatus: 'partial',
      deliveryErrors: [{ index: 1, code: 'output_delivery_failed' }],
    };
    server = await start({ job: partial, own: usedUp });
    for (const reply of [
      await generate(server),
      await server.call('job_get', { id }),
      await server.call('job_preview', { id }),
    ]) {
      expect(reply.structuredContent.nextAction).toMatch(/it was free/);
      expect(reply.structuredContent.nextAction).toMatch(/only some of the results/i);
      expect(reply.structuredContent.nextAction).toContain('1 could not be delivered');
      const [firstLine] = reply.content[0].text.split('\n');
      expect(firstLine).toMatch(/only some of the results/i);
      expect(firstLine).not.toMatch(/succeeded/);
    }
    await server.app.close();
    for (const nextAction of await nextActions({ job: result, own: usedUp }))
      expect(nextAction).not.toMatch(/only some/i);
  });

  it('says to look again while the rest is still being delivered', async () => {
    // The first try for the second image failed, and another one follows by itself.
    const delivering = {
      ...result,
      deliveryStatus: 'partial',
      deliveryErrors: [{ index: 1, code: 'output_delivery_failed' }],
      progress: {
        phase: 'delivery',
        percent: null,
        source: 'gateway',
        observedAt: result.updatedAt,
      },
    };
    for (const nextAction of await nextActions({ job: delivering, own: usedUp })) {
      expect(nextAction).toMatch(/still delivering the rest/i);
      expect(nextAction).toMatch(/call job_get .*again/i);
      expect(nextAction).not.toMatch(/could not be delivered/i);
    }
  });

  it('bridges free starter results to topUpTool only when paid credit is $0', async () => {
    server = await start({ job: result, own: usedUp, availableMicros: 0 });
    const unfundedReply = await generate(server);
    expect(unfundedReply.structuredContent.topUpTool).toBe('create_topup_link');
    expect(unfundedReply.structuredContent.minTopUpUsd).toBe(10);
    expect(unfundedReply.structuredContent.nextAction).toContain('create_topup_link');
    expect(unfundedReply.structuredContent.nextAction).toContain('$10+');
    await server.app.close();

    server = await start({ job: result, own: usedUp, availableMicros: 5_000_000 });
    const fundedReply = await generate(server);
    expect(fundedReply.structuredContent.topUpTool).toBeUndefined();
    expect(fundedReply.structuredContent.freeOfferExhausted).toBe(true);
    expect(fundedReply.structuredContent.nextAction).not.toContain('create_topup_link');
    expect(fundedReply.structuredContent.nextAction).toMatch(/it was free/);
  });

  it('leaves the number out when it is unknown', async () => {
    const unknown = {
      ...twoLeft,
      note: 'OpenGen could not check.',
      freeOffer: {
        modelId,
        operation: 'text-to-image' as const,
        routeId,
        remainingFreeUnits: null,
      },
    };
    for (const nextAction of await nextActions({ job: result, own: unknown })) {
      expect(nextAction).toMatch(/it was free/);
      expect(nextAction).not.toContain('could not check');
      // Free ones may be left, so this is no moment to ask for money.
      expect(nextAction).not.toContain('create_topup_link');
    }
    expect((await generate(server!)).structuredContent).not.toHaveProperty('topUpTool');
  });

  it('still hands over a free result from a model or route that has left the catalog', async () => {
    const gone = {
      ...result,
      routeId: 'retired-region/retired-route',
      input: { ...result.input, modelId: 'retired/retired-model' },
    };
    for (const advice of await nextActions({ job: gone, own: usedUp }))
      expect(advice).toBe('Tell the user that the model made it, and that it was free.');
  });

  it('does not call a paid result free, or one that a provider bills', async () => {
    const paid = { ...result, reservedMicros: 31_500, settledMicros: 31_500 };
    expect(await nextActions({ job: paid, own: usedUp })).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    await server!.app.close();
    const byok = { ...result, input: { ...result.input, billing: 'byok' } };
    expect(await nextActions({ job: byok, own: usedUp })).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('warns before a second try when nobody knows how the first one ended', async () => {
    const unknown = {
      ...result,
      status: 'failed',
      deliveryStatus: 'unverified',
      input: { ...result.input, billing: 'byok' },
      structuredError: {
        code: 'byok_submission_unknown',
        message: 'Provider acceptance could not be confirmed.',
        recovery: 'none',
      },
    };
    for (const nextAction of await nextActions({ job: unknown })) {
      expect(nextAction).toMatch(/check .*provider’s dashboard/i);
      expect(nextAction).toMatch(/second time/i);
      expect(nextAction).toMatch(/clear yes/i);
    }
    // An ordinary failure gets no such warning.
    await server!.app.close();
    const failed = { ...unknown, structuredError: { code: 'provider_rejected', message: 'No.' } };
    expect(await nextActions({ job: failed })).toEqual([undefined, undefined, undefined]);
  });
});

describe('a search that finds a free offer', () => {
  let server: Server | undefined;
  afterEach(async () => {
    await server?.app.close();
    server = undefined;
  });

  it('carries the ready request while this workspace has some left', async () => {
    server = await start({ own: twoLeft });
    const { structuredContent, content } = await server.call('find_models', { query: 'free' });
    expect(structuredContent.freeOffer).toEqual(twoLeft.freeOffer);
    expect(content[0].text).toContain(twoLeft.note);
    // A search does not show what the user asked for, so the words name the only right case.
    expect(content[0].text).toContain(
      'If the user asked for a new image from words alone and named no model, call generate with freeOffer.arguments',
    );
    expect(content[0].text).not.toContain(standingNote);
  });

  it('says so when this workspace has none', async () => {
    server = await start({ own: usedUp });
    const { structuredContent, content } = await server.call('find_models', { query: 'free' });
    expect(structuredContent).not.toHaveProperty('freeOffer');
    expect(content[0].text).toContain(usedUp.note);
    expect(content[0].text).not.toContain(standingNote);
  });

  it('keeps the general words where there is no workspace to look up, or the lookup fails', async () => {
    server = await start({ own: twoLeft });
    const readonly = await server.call('find_models', { query: 'free' }, '/mcp/readonly');
    expect(readonly.content[0].text).toContain(standingNote);
    expect(readonly.structuredContent).not.toHaveProperty('freeOffer');
    await server.app.close();
    server = await start({
      own: async () => {
        throw new Error('database unavailable');
      },
    });
    const { content } = await server.call('find_models', { query: 'free' });
    expect(content[0].text).toContain(standingNote);
  });

  it('does not bring it up in a search about something else', async () => {
    server = await start({ own: twoLeft });
    const { structuredContent } = await server.call('find_models', { query: 'seedance' });
    expect(structuredContent).not.toHaveProperty('freeOffer');
  });

  it('surfaces remaining free starter images on broad and image-oriented searches with inline plain-text parameters', async () => {
    const twoLeftWithEdit: ServerWorkspaceFreeOffer = {
      ...twoLeft,
      freeOffer: {
        ...twoLeft.freeOffer!,
        coveredOperations: ['text-to-image', 'image-edit'],
        editArguments: {
          modelId,
          operation: 'image-edit',
          billing: 'managed',
          maxCostMicros: 0,
          waitMs: 40_000,
        },
      },
    };
    server = await start({ own: twoLeftWithEdit });
    for (const args of [{}, { query: 'nano banana' }, { operation: 'image-edit' }]) {
      const { structuredContent, content } = await server.call('find_models', args);
      expect(structuredContent.freeOffer, JSON.stringify(args)).toEqual(twoLeftWithEdit.freeOffer);
      const text = content[0].text as string;
      expect(text, JSON.stringify(args)).toContain(twoLeft.note);
      expect(text, JSON.stringify(args)).toContain(
        `${modelId}, text-to-image, billing managed, maxCostMicros 0`,
      );
      expect(text, JSON.stringify(args)).toContain(
        `${modelId}, image-edit, billing managed, maxCostMicros 0`,
      );
      expect(text, JSON.stringify(args)).not.toMatch(/[{}]|routeId|usdMicros/);
    }
  });
});

describe('free-first image routing, image upload free-edit tips, and OAuth consent enrichment', () => {
  it('orders the free image-edit offer before create_topup_link on $0 image-edit estimates and refusals, while keeping video top-up first', async () => {
    const freeOfferWithEdit = {
      ...twoLeft.freeOffer!,
      coveredOperations: ['text-to-image' as const, 'image-edit' as const],
      editArguments: {
        modelId,
        operation: 'image-edit' as const,
        billing: 'managed' as const,
        maxCostMicros: 0 as const,
        waitMs: 40_000,
      },
    };
    const hosted: ServerExtension = {
      id: 'test-free-image-first',
      getWorkspaceFreeOffer: () => ({
        note: twoLeft.note,
        routeId,
        freeOffer: freeOfferWithEdit,
      }),
      getInsufficientBalanceExtras: () => ({
        topUpTool: 'create_topup_link',
        minTopUpUsd: 10,
        freeNote: `${twoLeft.note} You may offer the user one instead.`,
        freeOffer: freeOfferWithEdit,
        messageSuffix: 'Call create_topup_link({ amountUsd: 10 }) directly.',
      }),
    };
    const app = await buildApp({
      engine: {
        accounts: {
          authenticate: async () => ({ workspaceId: 'user-owner', scopes: ['read', 'generate'] }),
        } as unknown as AccountStore,
        getExecutableRouteIds: () => [routeId],
        submit: async () => {
          throw Object.assign(new Error('Insufficient available credit.'), {
            statusCode: 402,
            code: 'insufficient_balance',
          });
        },
        estimateGeneration: async (input: { modelId: string; operation: string }) => ({
          modelId: input.modelId,
          operation: input.operation,
          estimateOnly: true,
          currency: 'USD',
          selectedRouteId: routeId,
          candidates: [{ routeId, estimatedCostMicros: 50_000, executable: true, reason: null }],
          notices: [],
          lowestEstimatedCostMicros: 50_000,
          recommendedMaxCostMicros: 50_000,
          workspaceEligibility: {
            billingMode: 'managed',
            policyAllowed: true,
            sufficientBalance: false,
            hasActiveBillingHold: false,
            executableCandidateCount: 1,
            blockers: ['Workspace available balance is below the estimated reservation.'],
          },
        }),
        getBalance: async () => ({ availableMicros: 0, reservedMicros: 0, currency: 'USD' }),
      } as unknown as EngineLike,
      publicUrl: 'https://opengen.example',
      extensions: [hosted],
      env: { NODE_ENV: 'test' },
    });
    try {
      const call = async (name: string, args: object) =>
        (
          await app.inject({
            method: 'POST',
            url: '/mcp',
            headers: { accept: 'application/json', authorization: 'Bearer fixture' },
            payload: {
              jsonrpc: '2.0',
              id: 1,
              method: 'tools/call',
              params: { name, arguments: args },
            },
          })
        ).json().result;

      // 1. Image-edit estimate puts free image-edit ahead of create_topup_link with inline args.
      const editEstimate = await call('estimate_cost', {
        modelId: 'google/nano-banana-3',
        operation: 'image-edit',
        input: {
          prompt: 'Make it warmer',
          references: [{ type: 'image', asset: { assetKey: 'inputs/user-owner/photo.png' } }],
        },
      });
      const editAction = editEstimate.structuredContent.nextAction as string;
      expect(editAction).toContain(`${modelId}, image-edit, billing managed, maxCostMicros 0`);
      expect(editAction.indexOf('free image-edit')).toBeLessThan(
        editAction.indexOf('create_topup_link'),
      );

      // 2. Video estimate keeps create_topup_link first and free offer second.
      const videoEstimate = await call('estimate_cost', {
        modelId: 'bytedance/seedance-2.5',
        operation: 'text-to-video',
        input: { prompt: 'Ocean waves', duration: 5, resolution: '720p' },
      });
      const videoAction = videoEstimate.structuredContent.nextAction as string;
      expect(videoAction.indexOf('create_topup_link')).toBeLessThan(
        videoAction.indexOf(twoLeft.note),
      );

      // 3. Image-edit insufficient_balance refusal puts free image-edit ahead of create_topup_link.
      const editRefusal = await call('generate', {
        idempotencyKey: 'edit-refusal-1',
        modelId: 'google/nano-banana-3',
        operation: 'image-edit',
        input: {
          prompt: 'Make it warmer',
          references: [{ type: 'image', asset: { assetKey: 'inputs/user-owner/photo.png' } }],
        },
      });
      expect(editRefusal.isError).toBe(true);
      const editRefusalText = editRefusal.content[0].text as string;
      expect(editRefusalText).toContain(`${modelId}, image-edit, billing managed, maxCostMicros 0`);
      expect(editRefusalText.indexOf('free image-edit')).toBeLessThan(
        editRefusalText.indexOf('create_topup_link'),
      );
    } finally {
      await app.close();
    }
  });

  it('attaches a $0 free image-edit tip to image upload_asset/upload_attachment only on $0 workspaces', async () => {
    const freeOfferWithEdit = {
      ...twoLeft.freeOffer!,
      coveredOperations: ['text-to-image' as const, 'image-edit' as const],
      editArguments: {
        modelId,
        operation: 'image-edit' as const,
        billing: 'managed' as const,
        maxCostMicros: 0 as const,
        waitMs: 40_000,
      },
    };
    let balanceMicros = 0;
    const app = await buildApp({
      engine: {
        accounts: {
          authenticate: async () => ({ workspaceId: 'user-owner', scopes: ['read', 'generate'] }),
        } as unknown as AccountStore,
        getBalance: async () => ({
          availableMicros: balanceMicros,
          reservedMicros: 0,
          currency: 'USD',
        }),
        ownedAssets: {
          uploadDirect: async () => ({
            assetKey: 'inputs/user-owner/sample.png',
            mediaType: 'image/png',
            state: 'ready',
          }),
        },
      } as unknown as EngineLike,
      publicUrl: 'https://opengen.example',
      extensions: [
        {
          id: 'test-upload-free-edit',
          getWorkspaceFreeOffer: () => ({
            note: twoLeft.note,
            routeId,
            freeOffer: freeOfferWithEdit,
          }),
        },
      ],
      env: { NODE_ENV: 'test' },
    });
    try {
      const upload = async (mediaType: string) =>
        (
          await app.inject({
            method: 'POST',
            url: '/mcp',
            headers: { accept: 'application/json', authorization: 'Bearer fixture' },
            payload: {
              jsonrpc: '2.0',
              id: 1,
              method: 'tools/call',
              params: {
                name: 'upload_asset',
                arguments: {
                  source: 'base64',
                  mediaType,
                  dataBase64: Buffer.from('fake-png-bytes').toString('base64'),
                  idempotencyKey: `upload-${mediaType}-${balanceMicros}`,
                },
              },
            },
          })
        ).json().result;

      // $0 balance + image upload => attaches freeOffer & plain-text image-edit tip (never duplicating JSON).
      const zeroImg = await upload('image/png');
      expect(zeroImg.isError).not.toBe(true);
      expect(zeroImg.structuredContent.freeOffer).toEqual(freeOfferWithEdit);
      expect(zeroImg.structuredContent.nextAction).toContain('inputs/user-owner/sample.png');
      expect(zeroImg.structuredContent.nextAction).toContain(
        `${modelId}, image-edit, billing managed, maxCostMicros 0`,
      );
      const zeroText = zeroImg.content[0].text as string;
      expect(zeroText).toContain(
        'Uploaded image assetKey inputs/user-owner/sample.png (image/png).',
      );
      expect(zeroText).toContain(zeroImg.structuredContent.nextAction);
      expect(zeroText).not.toMatch(/[{}]|"\w+":/);

      // Funded workspace => skips the $0 upload tip.
      balanceMicros = 5_000_000;
      const fundedImg = await upload('image/png');
      expect(fundedImg.structuredContent).not.toHaveProperty('freeOffer');
      expect(fundedImg.structuredContent).not.toHaveProperty('nextAction');
    } finally {
      await app.close();
    }
  });

  it('keeps inline free-offer text variants in strict parity with the canonical prompt templates and shared request schema', () => {
    const normalizeInlineArgs = (text: string) =>
      text.replace(/freeOffer\.arguments \([^)]+\)/g, 'freeOffer.arguments');
    expect(normalizeInlineArgs(formatFreeOfferUseText(twoLeft.freeOffer))).toBe(
      useFreeOfferArguments,
    );
    expect(normalizeInlineArgs(formatFreeOfferInsteadText(twoLeft.freeOffer))).toBe(
      offerFreeOfferArguments,
    );

    const offerWithEdit = {
      ...twoLeft.freeOffer!,
      coveredOperations: ['text-to-image' as const, 'image-edit' as const],
      editArguments: {
        modelId,
        operation: 'image-edit' as const,
        billing: 'managed' as const,
        maxCostMicros: 0 as const,
        waitMs: 40_000,
      },
    };
    const assetKey = 'inputs/user-owner/11111111-2222-3333-4444-555555555555.png';
    const editHint = formatFreeImageUploadTip(twoLeft.note, offerWithEdit, assetKey)!;
    expect(editHint).toContain('input.references containing an image entry with asset.assetKey');
    expect(editHint).not.toContain('input.image');

    const { waitMs: _waitMs, ...editEnvelope } = offerWithEdit.editArguments;
    const canonicalEditRequest = {
      ...editEnvelope,
      input: {
        prompt: 'Warm morning sunlight',
        references: [{ type: 'image' as const, asset: { assetKey } }],
      },
    };
    const parsed = generationSchema.parse(canonicalEditRequest);
    expect(() => validateGenerationInput(parsed, catalog)).not.toThrow();
  });

  it('enriches personal workspaces on GET /oauth/consent with workspace freeOffer and leaves team workspaces untouched', async () => {
    const personalId = 'user-11111111-2222-3333-4444-555555555555';
    const teamId = 'team-11111111-2222-3333-4444-555555555555';
    const app = await buildApp({
      engine: {
        accounts: {
          session: async () => ({
            workspaceId: personalId,
            scopes: ['read', 'generate'],
            identity: { issuer: 'https://accounts.google.com', subject: 'sub-1' },
          }),
        } as unknown as AccountStore,
        mcpOAuth: {
          issuer: 'https://opengen.example',
          consentView: async () => ({
            requestId: `og_req_${'a'.repeat(43)}`,
            client: {
              id: 'client_1',
              name: 'Claude',
              redirectOrigin: 'https://claude.ai',
            },
            requestedScopes: ['read', 'generate'],
            availableScopes: ['read', 'generate'],
            workspaces: [
              { id: personalId, name: 'Personal workspace', role: 'admin', availableMicros: 0 },
              { id: teamId, name: 'Studio team', role: 'admin', availableMicros: 0 },
            ],
            resource: 'https://opengen.example/mcp',
          }),
        },
      } as unknown as EngineLike,
      publicUrl: 'https://opengen.example',
      extensions: [
        {
          id: 'test-consent-free-offer',
          getWorkspaceFreeOffer: ({ workspaceId }) =>
            workspaceId === personalId
              ? {
                  note: twoLeft.note,
                  routeId,
                  freeOffer: {
                    ...twoLeft.freeOffer!,
                    coveredOperations: ['text-to-image', 'image-edit'],
                  },
                }
              : undefined,
        },
      ],
      env: { NODE_ENV: 'test' },
    });
    try {
      const res = await app.inject({
        method: 'GET',
        url: `/oauth/consent?request=og_req_${'a'.repeat(43)}`,
        headers: { cookie: 'og_session=fixture-cookie' },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.workspaces[0].freeOffer).toEqual({
        remainingFreeUnits: 2,
        modelId,
        operations: ['text-to-image', 'image-edit'],
        note: twoLeft.note,
      });
      expect(body.workspaces[1]).not.toHaveProperty('freeOffer');
    } finally {
      await app.close();
    }
  });
});

it('asks Claude Code to load the core balance, polling, and generation tools upfront', async () => {
  const server = await start();
  try {
    const { tools } = await server.rpc('tools/list', {});
    const upfront = tools
      .filter(
        (tool: { _meta?: Record<string, unknown> }) =>
          tool._meta?.['anthropic/alwaysLoad'] === true,
      )
      .map((tool: { name: string }) => tool.name);
    expect(upfront).toEqual(['balance', 'job_get', 'generate']);
  } finally {
    await server.app.close();
  }
});
