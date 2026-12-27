import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { copyFirstCommand, firstKeyRequest } from '../apps/web/app/dashboard/first-key';
import {
  findFirstRequest,
  firstRequestChoices,
  firstRequestCurl,
  freeImageFrom,
  loadFreeImage,
  makeFirstImage,
  pickFirstRequest,
  type FirstRequest,
} from '../apps/web/app/dashboard/first-request';
import { runCommand, sentByCommand, shells } from './helpers/shell-command';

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
    const only = 'openai/gpt-image-2.6-flare';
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
  const command = (options: Partial<Parameters<typeof firstRequestCurl>[0]> = {}) =>
    firstRequestCurl({ origin, token, keyId: 'key-1', request, ...options });

  it('sends one valid generation with the key, a spend cap and a fixed request key', () => {
    const { url, headers, body } = sentByCommand(command());
    expect(url).toBe(`${origin}/v1/generations`);
    expect(headers).toEqual({
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      'idempotency-key': 'first-image-key-1',
      prefer: 'wait=25',
    });
    expect(body).toEqual(request);
    expect(body).toHaveProperty('maxCostMicros', 0);
    expect(() => parseGenerationRequest(body)).not.toThrow();
  });

  it('holds the key once, in a line that keeps it set for the next command', () => {
    expect(command().split(token)).toHaveLength(2);
    expect(command().split('\n')[0]).toBe(`export OPENGEN_API_KEY='${token}'`);
    const { args } = sentByCommand(command());
    expect(args.filter((arg) => arg.includes(token))).toEqual([`Authorization: Bearer ${token}`]);
  });

  it('gives the same command each time, so a second run returns the same image', () => {
    expect(command()).toBe(command());
    expect(command({ keyId: 'key-2' })).toContain('first-image-key-2');
  });

  it('keeps quotes safe in the shell', () => {
    const quoted = { ...request, input: { prompt: `A cat's "boat" $(whoami)` } };
    const { url, body } = sentByCommand(command({ origin: "https://a'b.test", request: quoted }));
    expect(url).toBe("https://a'b.test/v1/generations");
    expect(body).toEqual(quoted);
  });

  it('has nothing an interactive shell would change', () => {
    // A comment is an error in an interactive zsh, and “!” recalls an old command in bash.
    expect(command()).not.toMatch(/[#!](?![*"])/);
    // Every terminal can show plain ASCII.
    expect(command()).toMatch(/^[\x20-\x7e\n]+$/);
  });

  describe.each(shells)('run in %s', (shell) => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const otherPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 4, 5, 6]);
    let folder: string;
    let stop: () => Promise<void>;
    let seen: { headers: IncomingHttpHeaders; body: string; key: unknown }[];
    let gateway: string;
    /** What the server answers, in order. The last answer repeats. */
    let replies: { status: number; body: unknown }[];
    /** Time does not pass in a test, so nothing waits for real. */
    const noSleep = 'sleep() { :; }';

    const firstJob = '75c4e8b1-5906-4660-bb9e-d344c1874755';
    /** Another job. Its ID starts the same way, as two random IDs can. */
    const otherJob = '75c4e8b1-ce98-4c17-bfe7-91bbe48c01ed';
    const job = (status: string, outputs: unknown[] = [], id = firstJob) => ({
      id,
      status,
      input: { ...request, input: { prompt: 'A sign that says "outputs":[{"url":"http://no"' } },
      outputs,
      error: null,
    });
    const image = (mediaType = 'image/png', path = '/media/v1.payload.signature.png') => ({
      sha256: 'a'.repeat(64),
      url: `${gateway}${path}`,
      mediaType,
    });

    beforeEach(async () => {
      folder = await mkdtemp(join(tmpdir(), 'first image '));
      seen = [];
      const server = createServer((incoming, outgoing) => {
        let body = '';
        incoming.on('data', (chunk) => (body += chunk));
        incoming.on('end', () => {
          if (incoming.url!.startsWith('/media/cut')) {
            outgoing.writeHead(200, { 'content-length': 1_000 });
            outgoing.write('part of an image', () => incoming.socket.destroy());
            return;
          }
          if (incoming.url!.startsWith('/media/')) {
            // The link is enough. The key must not go with it.
            const allowed = !incoming.headers.authorization && !incoming.url!.includes('gone');
            const other = incoming.url!.includes('other');
            outgoing
              .writeHead(allowed ? 200 : 410)
              .end(allowed ? (other ? otherPng : png) : 'gone');
            return;
          }
          seen.push({ headers: incoming.headers, body, key: incoming.headers['idempotency-key'] });
          const reply = replies.length > 1 ? replies.shift()! : replies[0]!;
          if (!reply.status) return void incoming.socket.destroy();
          outgoing.writeHead(reply.status, { 'content-type': 'application/json' });
          outgoing.end(JSON.stringify(reply.body));
        });
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      gateway = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      stop = () => new Promise((resolve) => server.close(() => resolve()));
    });
    afterEach(async () => {
      await stop();
      await rm(folder, { recursive: true, force: true });
    });
    const run = (before = noSleep, options: Parameters<typeof command>[0] = {}) =>
      runCommand(command({ origin: gateway, ...options }), { shell, cwd: folder, before });

    it('asks again until the image is ready, then saves it and says where', async () => {
      replies = [
        { status: 202, body: job('running') },
        { status: 202, body: job('running') },
        { status: 200, body: job('succeeded', [image()]) },
      ];
      const { code, printed } = await run();
      expect(printed).toMatch(new RegExp(`Saved .*first image .*/opengen-${firstJob}\\.png`));
      expect(code).toBe(0);
      expect(await readFile(join(folder, `opengen-${firstJob}.png`))).toEqual(png);
      expect(printed).not.toContain('og_sk_');

      // It is one submission however often it asks.
      expect(seen).toHaveLength(3);
      expect(new Set(seen.map(({ key }) => key))).toEqual(new Set(['first-image-key-1']));
      expect(new Set(seen.map(({ body }) => body)).size).toBe(1);
      expect(JSON.parse(seen[0]!.body)).toEqual(request);
    });

    it('names the file after the kind of image it got', async () => {
      replies = [{ status: 200, body: job('succeeded', [image('image/jpeg')]) }];
      expect((await run()).printed).toContain(`opengen-${firstJob}.jpeg`);
      expect(await readdir(folder)).toEqual([`opengen-${firstJob}.jpeg`]);
    });

    it('never puts another image in the place of the first one', async () => {
      const first = { status: 200, body: job('succeeded', [image()]) };
      const second = {
        status: 200,
        body: job('succeeded', [image('image/png', '/media/other.png')], otherJob),
      };
      for (const [reply, keyId] of [
        [first, 'key-1'],
        [second, 'key-2'],
        [first, 'key-1'],
      ] as const) {
        replies = [reply];
        expect((await run(noSleep, { keyId })).code).toBe(0);
      }
      const files = (await readdir(folder)).sort();
      expect(files).toEqual([`opengen-${firstJob}.png`, `opengen-${otherJob}.png`]);
      const saved = await Promise.all(files.map((file) => readFile(join(folder, file))));
      expect(saved).toEqual([png, otherPng]);
    });

    it('keeps the saved image when a later download breaks off', async () => {
      replies = [{ status: 200, body: job('succeeded', [image()]) }];
      await run();
      const files = await readdir(folder);
      expect(files).toHaveLength(1);
      replies = [{ status: 200, body: job('succeeded', [image('image/png', '/media/cut.png')]) }];
      const { code, printed } = await run();
      expect(code).toBe(1);
      expect(printed).toContain(`${gateway}/media/cut.png`);
      expect(printed).not.toContain('Saved');
      expect(await readdir(folder)).toEqual(files);
      expect(await readFile(join(folder, files[0]!))).toEqual(png);
    });

    it('stops at once with the server’s reply when credit or the key is missing', async () => {
      const refusal = { error: { code: 'insufficient_balance', message: 'Top up at 100% \\n' } };
      for (const reply of [
        { status: 402, body: refusal },
        { status: 401, body: { error: { code: 'unauthorized' } } },
      ]) {
        replies = [reply];
        seen = [];
        const { code, printed } = await run();
        expect(printed).toContain(JSON.stringify(reply.body));
        expect(printed).not.toMatch(/again/);
        expect(printed).not.toContain('og_sk_');
        expect(code).toBe(1);
        expect(seen).toHaveLength(1);
        expect(await readdir(folder)).toEqual([]);
      }
    });

    it.each(['failed', 'cancelled'])(
      'says first that a %s job used no free image, and gives one new try for it',
      async (status) => {
        const reply = { status: 200, body: { ...job(status), error: 'The supplier refused it.' } };
        const keys = () => seen.map(({ key }) => key);
        const line = `export OPENGEN_RETRY=first-image-key-1-${firstJob}`;
        // Running it again without the line starts nothing new.
        for (const attempt of [1, 2]) {
          replies = [reply];
          const { code, printed } = await run();
          expect(code).toBe(1);
          expect(printed.split('\n').slice(1, 3)).toEqual([
            'No image was made, and no free image was used. To try again, paste this line, then run the same command again:',
            line,
          ]);
          expect(printed).toContain(JSON.stringify(reply.body));
          expect(printed).not.toContain('og_sk_');
          expect(keys()).toEqual(Array(attempt).fill('first-image-key-1'));
        }

        // With the line, it is one new request, however often it runs.
        seen = [];
        replies = [{ status: 200, body: job('succeeded', [image()], otherJob) }];
        for (let times = 0; times < 2; times++)
          expect((await run(`${noSleep}\n${line}`)).code).toBe(0);
        expect(keys()).toEqual(Array(2).fill(`first-image-key-1-${firstJob}`));
        expect(new Set(seen.map(({ body }) => body)).size).toBe(1);

        // When that one fails too, it gives the next line, and not a longer one.
        replies = [{ status: 200, body: job(status, [], otherJob) }];
        expect((await run(`${noSleep}\n${line}`)).printed).toContain(
          `export OPENGEN_RETRY=first-image-key-1-${otherJob}\n`,
        );

        // The line belongs to this command. Another one does not change.
        seen = [];
        await run(`${noSleep}\n${line}`, { keyId: 'key-2' });
        expect(keys()).toEqual(['first-image-key-2']);
      },
    );

    it('never gives a new try for a request that can cost money', async () => {
      const paid = { ...request, maxCostMicros: 9_000 };
      const { maxCostMicros: _cap, ...own } = { ...request, billing: 'byok' as const };
      replies = [{ status: 200, body: job('failed') }];
      for (const costs of [paid, own]) {
        seen = [];
        const line = `export OPENGEN_RETRY=first-image-key-1-${firstJob}`;
        const { code, printed } = await run(`${noSleep}\n${line}`, { request: costs });
        expect(code).toBe(1);
        expect(seen.map(({ key }) => key)).toEqual(['first-image-key-1']);
        expect(printed.split('\n')[1]).toBe(
          `No image was made. Look in ${gateway}/app/activity for the reason and the cost. To try again, use ${gateway}/playground, which shows the price first.`,
        );
        expect(printed).toContain(JSON.stringify(job('failed')));
        expect(printed).not.toMatch(/free|OPENGEN_RETRY/);
      }
    });

    it('gives up after a few minutes and says how to get the image later', async () => {
      replies = [{ status: 202, body: job('running') }];
      await writeFile(join(folder, 'clock'), '0');
      // Each look at the clock is a minute after the last.
      const clock = 'date() { t=$(cat clock); echo $((t + 60)) >clock; echo "$t"; }';
      const { code, printed } = await run(`${noSleep}\n${clock}`);
      expect(code).toBe(1);
      expect(seen.length).toBeGreaterThan(2);
      expect(seen.length).toBeLessThan(6);
      expect(printed).toContain('Run the same command again');
      expect(printed).toContain(`${gateway}/app/activity`);
      expect(printed).not.toContain('og_sk_');
    });

    it('asks again after a dropped connection, but not for ever', async () => {
      replies = [
        { status: 0, body: null },
        { status: 503, body: { error: { code: 'unavailable' } } },
        { status: 200, body: job('succeeded', [image()]) },
      ];
      expect((await run()).code).toBe(0);
      expect(seen).toHaveLength(3);

      replies = [{ status: 0, body: null }];
      seen = [];
      const { code, printed } = await run();
      expect(code).toBe(1);
      expect(seen).toHaveLength(3);
      expect(printed).toContain('Run the same command again');
    });

    it('gives the link when it cannot save the file', async () => {
      replies = [
        { status: 200, body: job('succeeded', [{ ...image(), url: `${gateway}/media/gone` }]) },
      ];
      const { code, printed } = await run();
      expect(code).toBe(1);
      expect(printed).toContain(`${gateway}/media/gone`);
      expect(await readdir(folder)).toEqual([]);
    });
  });
});

describe('the quickstart', () => {
  it('has one way to a first image, and nothing that could make another by accident', async () => {
    const page = await readFile(
      join(import.meta.dirname, '../packages/docs/content/docs/quickstart.md'),
      'utf8',
    );
    const sections = page.split(/^## /m).slice(1);
    const [first, second] = sections;
    expect(first).toMatch(/^Make your first image\n/);
    expect(first).toContain('[`/app/keys`](/app/keys)');
    expect(first).toContain('Create key and copy the command');
    expect(second).toMatch(/^Set your key once\n/);
    expect(second).toContain('export OPENGEN_API_KEY=');
    // A sample that needs credit is never the first thing a person can run.
    expect(`${first}${second}`).not.toContain('gpt-image-2');
    // Only the section that says its sample costs money has code that starts a generation.
    for (const section of sections) {
      const code = [...section.matchAll(/```\w+[^\n]*\n([\s\S]+?)\n```/g)].map(([, text]) => text);
      if (/^3\. Submit once/.test(section)) {
        expect(section).toContain('This sample costs money.');
        expect(code.join('\n')).toContain('/v1/generations');
      } else expect(code.join('\n')).not.toMatch(/\/v1\/generations['"`\s]|"tool": "generate"/);
    }
  });

  it('says what budget_exceeded means and where the command with a price is', async () => {
    const page = await readFile(
      join(import.meta.dirname, '../packages/docs/content/docs/quickstart.md'),
      'utf8',
    );
    const first = page.split(/^## /m)[1]!;
    const answer = first.split('\n').find((line) => line.includes('budget_exceeded'));
    expect(answer).toContain('no free image left');
    expect(answer).toContain('[`/app/keys`](/app/keys)');
    expect(answer).toContain('price');
  });
});

describe('the first key', () => {
  const key = { id: 'key-1', token };
  const freeFirst: FirstRequest = {
    kind: 'free',
    remaining: 2,
    request: { ...firstImage, routeId: klingRoute },
  };
  const paidFirst: FirstRequest = {
    kind: 'paid',
    modelName: 'FLUX 3 Klein',
    costMicros: 9_000,
    needsCredit: false,
    request: { ...firstImage, modelId: 'bfl/flux-3-klein', maxCostMicros: 9_000 },
  };
  const origin = 'https://opengen.dev';
  const { signal } = new AbortController();
  afterEach(() => vi.unstubAllGlobals());

  /** A browser that copies only inside the press, as Safari does, or only plain text later. */
  function clipboard({ inPress = true, later = true } = {}) {
    const copied: string[] = [];
    let pressed = true;
    vi.stubGlobal(
      'ClipboardItem',
      class {
        constructor(readonly parts: Record<string, Promise<Blob>>) {}
      },
    );
    vi.stubGlobal('navigator', {
      clipboard: {
        write: async ([item]: { parts: Record<string, Promise<Blob>> }[]) => {
          if (!inPress || !pressed) throw new DOMException('Not allowed', 'NotAllowedError');
          copied.push(await (await item!.parts['text/plain']!).text());
        },
        writeText: async (text: string) => {
          if (!later) throw new DOMException('Not allowed', 'NotAllowedError');
          copied.push(text);
        },
      },
    });
    return { copied, release: () => (pressed = false) };
  }

  it('can read and generate, and ends in 30 days', () => {
    expect(firstKeyRequest(Date.parse('2026-12-24T10:00:00.000Z'))).toEqual({
      name: 'My first key',
      scopes: ['read', 'generate'],
      expiresAt: '2027-01-23T10:00:00.000Z',
    });
  });

  it('asks for the copy inside the press, before the key and the price are known', async () => {
    const { copied, release } = clipboard({ later: false });
    let created!: (value: typeof key) => void;
    const result = copyFirstCommand({
      key: new Promise((resolve) => (created = resolve)),
      answer: Promise.resolve(freeFirst),
      shown: null,
      origin,
      signal,
    });
    release();
    created(key);
    expect(await result).toBe(true);
    expect(copied).toEqual([
      firstRequestCurl({ origin, token, keyId: 'key-1', request: freeFirst.request }),
    ]);
  });

  it('tries once more in a browser that has no copy inside the press', async () => {
    const { copied } = clipboard({ inPress: false });
    const asked = { key: Promise.resolve(key), answer: Promise.resolve(freeFirst), origin, signal };
    expect(await copyFirstCommand({ ...asked, shown: freeFirst })).toBe(true);
    vi.stubGlobal('ClipboardItem', undefined);
    expect(await copyFirstCommand({ ...asked, shown: freeFirst })).toBe(true);
    expect(copied).toHaveLength(2);

    clipboard({ inPress: false, later: false });
    expect(await copyFirstCommand({ ...asked, shown: freeFirst })).toBe(false);
  });

  it.each([
    ['inside the press', { later: false }],
    ['after it', { inPress: false }],
  ])('copies nothing any more once the person copied something (%s)', async (_, browser) => {
    const { copied } = clipboard(browser);
    const person = new AbortController();
    let price!: (value: FirstRequest) => void;
    const result = copyFirstCommand({
      key: Promise.resolve(key),
      answer: new Promise((resolve) => (price = resolve)),
      shown: null,
      origin,
      signal: person.signal,
    });
    person.abort();
    price(freeFirst);
    expect(await result).toBe(false);
    expect(copied).toEqual([]);
  });

  it('copies a command that costs money only when its price was on the page', async () => {
    const { copied } = clipboard();
    const asked = { key: Promise.resolve(key), answer: Promise.resolve(paidFirst), origin, signal };
    expect(await copyFirstCommand({ ...asked, shown: null })).toBe(false);
    expect(copied).toEqual([]);
    expect(await copyFirstCommand({ ...asked, shown: paidFirst })).toBe(true);
    expect(copied).toHaveLength(1);
  });

  it('says it copied nothing when the key or the price did not come', async () => {
    const { copied } = clipboard();
    const failed = Promise.reject(new Error('refused'));
    expect(
      await copyFirstCommand({
        key: failed,
        answer: Promise.resolve(freeFirst),
        shown: freeFirst,
        origin,
        signal,
      }),
    ).toBe(false);
    expect(
      await copyFirstCommand({
        key: Promise.resolve(key),
        answer: Promise.resolve(null),
        shown: null,
        origin,
        signal,
      }),
    ).toBe(false);
    expect(copied).toEqual([]);

    // A page without https has no clipboard at all.
    vi.stubGlobal('navigator', {});
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const refused = new Promise<never>((_, reject) => setTimeout(reject, 5, new Error('refused')));
    refused.catch(() => {});
    expect(
      await copyFirstCommand({
        key: refused,
        answer: Promise.resolve(freeFirst),
        shown: freeFirst,
        origin,
        signal,
      }),
    ).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });
});

describe('making the image on the page', () => {
  const authority = { workspaceId: 'studio', recoveryScope: 'scope' };
  const request = { ...firstImage, routeId: klingRoute };
  const image = { url: 'https://opengen.dev/media/v1.a.b.png', mediaType: 'image/png' };
  const job = (value: object) => ({ id: 'job-1', status: 'running', outputs: [], ...value });
  afterEach(() => vi.unstubAllGlobals());

  function server(...replies: (Response | Error)[]) {
    const fetchMock = vi.fn(async (_path: string, _init: RequestInit) => {
      const reply = replies.shift();
      if (!reply || reply instanceof Error) throw reply ?? new Error('No reply left.');
      return reply;
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }
  const make = (overrides: Partial<Parameters<typeof makeFirstImage>[0]> = {}) =>
    makeFirstImage({
      request,
      keyId: 'key-1',
      authority,
      signal: AbortSignal.timeout(5_000),
      everyMs: 1,
      ...overrides,
    });

  it('sends the command’s own request with the session, then asks only how it is going', async () => {
    const fetchMock = server(
      Response.json(job({ status: 'queued' }), { status: 202 }),
      new Error('offline'),
      Response.json(job({ status: 'succeeded', deliveryStatus: 'pending' })),
      Response.json(job({ status: 'succeeded', deliveryStatus: 'available', outputs: [image] })),
    );
    expect(await make()).toEqual(image);
    expect(fetchMock.mock.calls.map(([path, init]) => [init.method ?? 'GET', path])).toEqual([
      ['POST', '/api/generations'],
      ['GET', '/api/generations/job-1'],
      ['GET', '/api/generations/job-1'],
      ['GET', '/api/generations/job-1'],
    ]);
    const [, sent] = fetchMock.mock.calls[0]!;
    const command = sentByCommand(
      firstRequestCurl({ origin: 'https://opengen.dev', token, keyId: 'key-1', request }),
    );
    expect(JSON.parse(String(sent.body))).toEqual(command.body);
    const headers = new Headers(sent.headers);
    expect(headers.get('idempotency-key')).toBe(command.headers['idempotency-key']);
    expect(headers.get('x-opengen-workspace')).toBe('studio');
    expect(headers.has('authorization')).toBe(false);
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain('og_sk_');
  });

  it('never sends a request that could cost something', async () => {
    const fetchMock = server();
    await expect(make({ request: { ...request, maxCostMicros: 9_000 } })).rejects.toThrow();
    const { maxCostMicros: _cap, ...uncapped } = request;
    await expect(make({ request: uncapped as GenerateInput })).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('gives the server’s reason when it refuses, or when the image fails', async () => {
    const refusal = { error: { code: 'insufficient_balance', message: 'No free image is left.' } };
    server(Response.json(refusal, { status: 402 }));
    await expect(make()).rejects.toMatchObject({ message: 'No free image is left.' });

    server(
      Response.json(
        job({ status: 'failed', structuredError: { message: 'The provider failed.' } }),
      ),
    );
    await expect(make()).rejects.toMatchObject({ message: 'The provider failed.', ended: true });

    server(new Error('offline'));
    await expect(make()).rejects.toThrow('Check your connection');
  });

  it('stops asking when the dialog closes', async () => {
    const closed = new AbortController();
    const fetchMock = server(Response.json(job({})), Response.json(job({})));
    const result = make({ signal: closed.signal, onAccepted: () => closed.abort() });
    await expect(result).rejects.toThrow(/abort/i);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  describe('when an answer does not come', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      // The test clock does not move this one by itself.
      vi.spyOn(AbortSignal, 'timeout').mockImplementation((milliseconds) => {
        const limit = new AbortController();
        const over = () => limit.abort(new DOMException('Time is over.', 'TimeoutError'));
        setTimeout(over, milliseconds);
        return limit.signal;
      });
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    type Answer = (signal: AbortSignal) => Promise<Response>;
    const running = async () => Response.json(job({}), { status: 202 });
    // As in a browser, only the request’s own signal ends either wait.
    const noReply: Answer = (signal) =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    const halfReply: Answer = async (signal) =>
      new Response(
        new ReadableStream({
          start(body) {
            body.enqueue(new TextEncoder().encode('{"id":"job-1",'));
            signal.addEventListener('abort', () => body.error(signal.reason));
          },
        }),
      );

    /** Presses the button. The last answer repeats. */
    function press(...answers: Answer[]) {
      const sent: RequestInit[] = [];
      vi.stubGlobal('fetch', async (_path: string, init: RequestInit) => {
        sent.push(init);
        return (answers.length > 1 ? answers.shift()! : answers[0]!)(init.signal!);
      });
      const dialog = new AbortController();
      const shown: { end?: unknown } = {};
      make({ signal: dialog.signal, everyMs: 1_000 }).then(
        (made) => (shown.end = made),
        (cause) => (shown.end = cause),
      );
      return { dialog, sent, shown };
    }

    const stalls: [string, Answer[]][] = [
      ['the first request gets no reply', [noReply]],
      ['the first reply stops half way', [halfReply]],
      ['a later question gets no reply', [running, running, noReply]],
      ['a later reply stops half way', [running, running, halfReply]],
      [
        'the first reply takes most of the time',
        [() => new Promise((resolve) => setTimeout(() => resolve(running()), 200_000)), running],
      ],
    ];

    it.each(stalls)('ends the wait after four minutes when %s', async (_, answers) => {
      const { shown } = press(...answers);
      await vi.advanceTimersByTimeAsync(239_000);
      expect(shown.end).toBeUndefined();
      await vi.advanceTimersByTimeAsync(2_000);
      // The image may exist. This says where it will be, and leaves “Try again” on the page.
      expect(shown.end).toMatchObject({
        name: 'FirstImageError',
        message: 'This is taking longer than usual. Look in Activity in a while.',
        ended: false,
      });
    });

    it('asks for the same image when the person tries again', async () => {
      const first = press(noReply);
      await vi.advanceTimersByTimeAsync(241_000);
      expect(first.shown.end).toBeInstanceOf(Error);
      const again = press(async () =>
        Response.json(job({ status: 'succeeded', outputs: [image] })),
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(again.shown.end).toEqual(image);
      const [before, after] = [first.sent[0]!, again.sent[0]!];
      expect(after.body).toBe(before.body);
      expect(after.headers).toEqual(before.headers);
      expect(new Headers(after.headers).get('idempotency-key')).toBe('first-image-key-1');
    });

    it.each(stalls.slice(0, 4))(
      'stops at once when the dialog closes and %s',
      async (_, answers) => {
        const { dialog, shown } = press(...answers);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(shown.end).toBeUndefined();
        dialog.abort();
        await vi.advanceTimersByTimeAsync(0);
        expect(shown.end).toBe(dialog.signal.reason);
      },
    );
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
