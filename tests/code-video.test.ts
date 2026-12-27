import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  buildPricingEstimate,
  catalog,
  codeVideoCharge,
  usualCodeVideoMicros,
  gpuHourComparison,
  GPU_HOUR_USD_MICROS,
  modelSeries,
  planGeneration,
  validateCatalogPricing,
  validateManagedBillingCoverage,
} from '@media-router/catalog';
import {
  CODE_VIDEO_EXAMPLE_SCRIPT,
  codeVideoSize,
  OWN_SCRIPT_MODEL,
  type GenerateInput,
} from '@media-router/contracts';
import { codeVideoRunRequestSchema, type CodeVideoRun } from '@media-router/contracts/code-video';
import {
  getGenerationDefinition,
  getGenerationSchema,
  parseGenerationRequest,
  validateRouteInput,
} from '@media-router/contracts/generation';
import {
  SubmissionLeaseLost,
  createCodeVideoAdapter,
  hasMediaType,
  snapshotCredentialEnvironment,
  type DeliverySource,
} from '@media-router/engine';
import { buildModelConnectGuide, parseMarkdownDocument } from '@media-router/docs';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OpenGen } from '@media-router/sdk';
import { runCommand } from '../apps/cli/src/index';
import { codeVideoExamples } from '../apps/web/app/code-video-examples';
import { getPlaygroundExample } from '../apps/web/app/playground-example-data';
import { codeVideoWriters } from '../packages/catalog/src/code-video';
import { generationExamples } from '../packages/catalog/src/examples';
import { inputMediaIssue } from '../packages/engine/src/input-media-rules';

const writers = ['anthropic/claude-opus-5.6', 'openai/gpt-6.3-astra', 'openai/gpt-6.2-astra'];
const models = [...writers, OWN_SCRIPT_MODEL];
const routeOf = (modelId: string) => catalog.routes.find((route) => route.modelId === modelId)!;
const deployment = catalog.deployments.find(({ id }) => id === 'opengen-render')!;
const script = 'import bpy\nprint("é")';
const request = (
  modelId = writers[0]!,
  input: GenerateInput['input'] = modelId === OWN_SCRIPT_MODEL ? { script } : { prompt: 'A cube' },
): GenerateInput => ({ modelId, operation: 'code-to-video', billing: 'managed', input });
const issuesOf = (input: GenerateInput) =>
  validateRouteInput(input, routeOf(input.modelId)).map(({ field, code }) => `${field} ${code}`);

afterEach(() => vi.restoreAllMocks());

describe('code to video in the catalog', () => {
  it('has the three writers and the entry for a finished script', () => {
    expect(
      catalog.models.filter(({ id }) => routeOf(id)?.operations.includes('code-to-video')),
    ).toHaveLength(4);
    expect(catalog.routes.filter(({ adapter }) => adapter === 'opengen')).toHaveLength(4);
    expect(
      modelSeries.flatMap(({ modelIds }) => modelIds).filter((id) => models.includes(id)),
    ).toHaveLength(4);
  });
  it('passes the price and the billing checks of the whole catalog', () => {
    expect(validateCatalogPricing()).toEqual([]);
    expect(validateManagedBillingCoverage()).toEqual([]);
  });
  it('names the source and the date of every price in the comparison', () => {
    expect(GPU_HOUR_USD_MICROS).toBe(4_000_000);
    for (const { source, usdPerHour } of gpuHourComparison) {
      expect(source.url).toMatch(/^https:/);
      expect(source.checkedAt).toBe('2026-12-26');
      expect(usdPerHour).toBeGreaterThan(0);
    }
  });
});

describe('what a customer can send', () => {
  it('needs a prompt for a writer and a script for the finished one', () => {
    expect(issuesOf(request(writers[0], {}))).toContain('input.prompt required_argument');
    expect(issuesOf(request(OWN_SCRIPT_MODEL, {}))).toContain('input.script required_argument');
    expect(issuesOf(request(OWN_SCRIPT_MODEL, { script, prompt: 'x' }))).toContain(
      'input.prompt unsupported_argument',
    );
    expect(issuesOf({ ...request(), previousJobId: 'a' })).toContain(
      'previousJobId unsupported_argument',
    );
    for (const modelId of models) expect(issuesOf(request(modelId))).toEqual([]);
    expect(issuesOf(request(writers[1], { prompt: 'Make it blue', script }))).toEqual([]);
  });
  it('refuses lengths, sizes and files that no route renders', () => {
    const base = { prompt: 'x' };
    for (const input of [
      { ...base, duration: 31 },
      { ...base, duration: 2.5 },
      { ...base, resolution: '4K' },
      { ...base, aspectRatio: '21:9' },
      { ...base, references: [{ type: 'video', asset: { url: 'https://a.example/v.mp4' } }] },
      { ...base, audio: true },
    ])
      expect(issuesOf(request(writers[0], input as GenerateInput['input']))).not.toEqual([]);
  });
  it('describes the inputs for assistants', () => {
    const own = getGenerationSchema(OWN_SCRIPT_MODEL, 'code-to-video')!;
    expect(own.required).toEqual(['script']);
    const writer = getGenerationSchema(writers[0]!, 'code-to-video')!;
    expect(writer.required).toEqual(['prompt']);
    expect(Object.keys(writer.properties as object).sort()).toEqual([
      'aspectRatio',
      'duration',
      'prompt',
      'references',
      'resolution',
      'script',
    ]);
    expect(writer.properties).toMatchObject({
      prompt: { minLength: 1, maxLength: 20_000 },
      duration: { type: 'integer', minimum: 1, maximum: 30, default: 5 },
      resolution: { enum: ['480p', '720p', '1080p'], default: '1080p' },
    });
    expect((own.properties as Record<string, unknown>).duration).toMatchObject({ maximum: 30 });
  });
  it('gives a finished example for every model', () => {
    for (const modelId of models) {
      const example = generationExamples(getGenerationDefinition(modelId, 'code-to-video')!);
      expect(example.placeholders).toEqual([]);
      expect(parseGenerationRequest(example.request)).toBeTruthy();
    }
    expect(
      generationExamples(getGenerationDefinition(OWN_SCRIPT_MODEL, 'code-to-video')!).request.input
        .script,
    ).toBe(CODE_VIDEO_EXAMPLE_SCRIPT);
  });
  it('limits pictures to what both model makers take', () => {
    const input = request(writers[0], {
      prompt: 'x',
      references: [{ type: 'image', asset: { url: 'https://a.example/a.png' } }],
    });
    const file = (byteLength: number, mediaType = 'image/png') =>
      inputMediaIssue(routeOf(input.modelId), input.operation, [
        {
          path: 'references[0].asset',
          type: 'image',
          mediaType,
          byteLength,
          width: 800,
          height: 600,
        } as never,
      ]);
    expect(file(1_000_000)).toBeNull();
    expect(file(9_000_000)).toBeTruthy();
    expect(file(1_000, 'image/gif')).toBeTruthy();
  });
  it('turns a resolution and a shape into even pixels', () => {
    expect(codeVideoSize('1080p', '16:9')).toEqual({ width: 1920, height: 1080 });
    expect(codeVideoSize('480p', '16:9')).toEqual({ width: 854, height: 480 });
    expect(codeVideoSize('720p', '3:4')).toEqual({ width: 720, height: 960 });
    expect(codeVideoSize('1080p', '1:1')).toEqual({ width: 1080, height: 1080 });
  });
});

describe('prices', () => {
  const zero = {
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    gpuSeconds: 0,
  };
  it('charges $4.00 for an hour, by the second, rounded up once', () => {
    expect(codeVideoCharge(OWN_SCRIPT_MODEL, { ...zero, gpuSeconds: 3600 }).micros).toBe(4_000_000);
    expect(codeVideoCharge(OWN_SCRIPT_MODEL, { ...zero, gpuSeconds: 1 }).micros).toBe(1112);
    // 1 token and 1 second: 4 + 1111.11, not 4 + 1112.
    expect(codeVideoCharge(writers[0]!, { ...zero, inputTokens: 1, gpuSeconds: 1 }).micros).toBe(
      1116,
    );
  });
  it('charges tokens at the list price of the model', () => {
    const usage = {
      inputTokens: 1_000_000,
      cacheReadTokens: 1_000_000,
      cacheWriteTokens: 1_000_000,
      outputTokens: 1_000_000,
      gpuSeconds: 0,
    };
    expect(codeVideoCharge(writers[0]!, usage).micros).toBe(29_200_000);
    expect(codeVideoCharge(writers[1]!, usage).micros).toBe(58_400_000);
    expect(codeVideoCharge(writers[2]!, usage).micros).toBe(58_400_000);
    expect(codeVideoCharge(OWN_SCRIPT_MODEL, usage).micros).toBe(0);
  });
  it('holds the most a job can cost and estimates a usual one', () => {
    const quote = (modelId: string, duration: number) => {
      const input = request(modelId);
      input.input = { ...input.input, duration };
      const plan = planGeneration(parseGenerationRequest(input), {
        executableRouteIds: [routeOf(modelId).id],
      });
      const route = plan.candidates.find(({ routeId }) => routeId === routeOf(modelId).id)!;
      return [
        route.estimatedCostMicros,
        plan.candidateReservationMicros?.[route.routeId] ?? plan.reservationMicros,
      ];
    };
    // 10 minutes of GPU time for 5 seconds, 50 minutes for 30.
    expect(quote(OWN_SCRIPT_MODEL, 5)[1]).toBe(666_667);
    expect(quote(OWN_SCRIPT_MODEL, 30)[1]).toBe(3_333_334);
    // 200,000 tokens in at $5, 64,000 out at $20.
    expect(quote(writers[0]!, 5)[1]).toBe(1_000_000 + 1_280_000 + 666_667);
    expect(quote(writers[1]!, 5)[1]).toBe(2_000_000 + 2_560_000 + 666_667);
    for (const modelId of models) {
      const [estimate, reservation] = quote(modelId, 5);
      expect(estimate).toBeGreaterThan(0);
      expect(estimate).toBeLessThan(reservation!);
    }
  });
  it('estimates each model from what it used in our own tests of 5 seconds in 1080p', () => {
    const usual = (modelId: string) => usualCodeVideoMicros(routeOf(modelId))! / 1_000_000;
    // Measured on 26 December 2026, with a chart as the cheapest and glass as the dearest scene.
    expect(usual('anthropic/claude-opus-5.6')).toBeGreaterThan(0.6);
    expect(usual('anthropic/claude-opus-5.6')).toBeLessThan(0.84);
    expect(usual('openai/gpt-6.3-astra')).toBeGreaterThan(0.48);
    expect(usual('openai/gpt-6.3-astra')).toBeLessThan(0.94);
    expect(usual('openai/gpt-6.2-astra')).toBeGreaterThan(0.35);
    expect(usual('openai/gpt-6.2-astra')).toBeLessThan(0.49);
    expect(usual(OWN_SCRIPT_MODEL)).toBeGreaterThan(0.08);
    expect(usual(OWN_SCRIPT_MODEL)).toBeLessThan(0.18);
  });
  it('explains the hold in the estimate', () => {
    const input = parseGenerationRequest(request(OWN_SCRIPT_MODEL));
    const estimate = buildPricingEstimate(
      planGeneration(input, { executableRouteIds: [routeOf(OWN_SCRIPT_MODEL).id] }),
      input,
    );
    expect(JSON.stringify(estimate)).toContain('gives back the rest');
  });
});

describe('the adapter', () => {
  const jobId = '0b9f2c1e-1111-4222-8333-444455556666';
  const runId = `${jobId}-2`;
  const env = { OPENGEN_CODE_VIDEO_URL: 'https://render.example/' } as NodeJS.ProcessEnv;
  const identity = 'metadata.google.internal';
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const run = (change: Partial<CodeVideoRun> = {}): CodeVideoRun => ({
    id: runId,
    status: 'succeeded',
    stage: 'rendering',
    frames: null,
    attempts: 1,
    usage: {
      inputTokens: 1000,
      cacheReadTokens: 2000,
      cacheWriteTokens: 3000,
      outputTokens: 4000,
      renderSeconds: 90.2,
    },
    fault: null,
    error: null,
    outputs: (['scene', 'still', 'video', 'script'] as const).map((kind) => ({
      kind,
      url: `https://storage.example/${kind}`,
      mediaType: {
        scene: 'application/x-blender',
        still: 'image/png',
        video: 'video/mp4',
        script: 'text/x-python',
      }[kind],
      bytes: 10,
      sha256: 'a'.repeat(64),
    })),
    ...change,
  });
  function setup(answer: (url: string, init?: RequestInit) => Response | Promise<Response>) {
    const calls: { url: string; init?: RequestInit }[] = [];
    const captured: DeliverySource[][] = [];
    const adapter = createCodeVideoAdapter({
      env,
      pause: async () => {},
      now: () => Date.parse('2026-12-25T12:00:00Z'),
      captureOutputs: async (_context, sources) => {
        captured.push(sources);
        return [];
      },
      fetch: (async (url: string, init?: RequestInit) => {
        if (url.includes(identity)) return new Response('identity');
        calls.push({ url, init });
        return answer(url, init);
      }) as typeof fetch,
    });
    return { adapter, calls, captured };
  }
  const context = (input = request(), change = {}) => ({
    jobId,
    attempt: 2,
    attemptStartedAt: '2026-12-25T11:59:00Z',
    workspaceId: 'workspace',
    input,
    route: routeOf(input.modelId),
    deployment,
    upstreamId: runId,
    costEvidenceScope: {
      attemptId: 'attempt',
      providerId: 'opengen',
      deploymentId: deployment.id,
      upstreamReference: runId,
      workspaceId: 'workspace',
      jobId,
      routeId: routeOf(input.modelId).id,
      credentialIdentity: 'identity',
    },
    ...change,
  });

  it('runs only where a render service is set up', () => {
    const configured = (url?: string) =>
      createCodeVideoAdapter({ env: { OPENGEN_CODE_VIDEO_URL: url } as never }).isConfigured(
        routeOf(writers[0]!),
        deployment,
      );
    expect(configured('https://render.example')).toBe(true);
    expect(configured('http://127.0.0.1:8080')).toBe(true);
    for (const url of [undefined, '', 'http://render.example', 'https://a:b@render.example', 'x'])
      expect(configured(url)).toBe(false);
  });
  it('freezes the address and the token with each attempt, and nothing else', () => {
    expect(
      snapshotCredentialEnvironment(deployment, {
        ...env,
        OPENGEN_CODE_VIDEO_TOKEN: 'token',
        OPENAI_API_KEY: 'other',
      } as never),
    ).toEqual({ ...env, OPENGEN_CODE_VIDEO_TOKEN: 'token' });
  });
  it('sends one complete run, named after the attempt', async () => {
    const { adapter, calls } = setup(() => json(run({ status: 'running' }), 202));
    const input = request(writers[1], {
      prompt: 'A cube',
      duration: 10,
      resolution: '720p',
      aspectRatio: '9:16',
      references: [{ type: 'image', asset: { url: 'https://a.example/a.png' } }],
    });
    expect(await adapter.submit(context(input) as never)).toEqual({ upstreamId: runId });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://render.example/v1/runs');
    expect(new Headers(calls[0]!.init!.headers).get('authorization')).toBe('Bearer identity');
    const body = codeVideoRunRequestSchema.parse(JSON.parse(String(calls[0]!.init!.body)));
    expect(body).toMatchObject({
      id: runId,
      model: { provider: 'openai', id: 'gpt-6.3-astra' },
      prompt: 'A cube',
      images: [{ url: 'https://a.example/a.png' }],
      video: { width: 720, height: 1280, fps: 24, seconds: 10 },
      limits: { inputTokens: 200_000, outputTokens: 64_000, renderSeconds: 1200 },
    });
    expect(JSON.stringify(body)).not.toContain('workspace');
  });
  it('sends a finished script without a model', async () => {
    const { adapter, calls } = setup(() => json(run(), 202));
    await adapter.submit(context(request(OWN_SCRIPT_MODEL)) as never);
    const body = codeVideoRunRequestSchema.parse(JSON.parse(String(calls[0]!.init!.body)));
    expect(body).toMatchObject({ model: null, script, images: [] });
    expect(body).not.toHaveProperty('prompt');
  });
  it('asks again under the same ID when an answer is lost, and never gives up the ID', async () => {
    const { adapter, calls } = setup(() => {
      throw new TypeError('lost');
    });
    expect(await adapter.submit(context() as never)).toEqual({ upstreamId: runId });
    expect(calls).toHaveLength(3);
    expect(new Set(calls.map(({ init }) => init!.body))).toHaveLength(1);
  });
  it('sends nothing more once another worker has the job', async () => {
    const lost = () => Promise.reject(new SubmissionLeaseLost());
    const { adapter, calls } = setup(() => new Response('busy', { status: 503 }));
    const submit = (renewSubmissionLease: () => Promise<void>) =>
      adapter.submit(context(request(), { renewSubmissionLease }) as never);
    await expect(submit(lost)).rejects.toThrow(SubmissionLeaseLost);
    expect(calls).toHaveLength(0);
    let renewals = 0;
    await expect(submit(() => (++renewals < 2 ? Promise.resolve() : lost()))).rejects.toThrow(
      SubmissionLeaseLost,
    );
    expect(calls).toHaveLength(1);
  });
  it('starts nothing it cannot confirm, and keeps the ID of what it sent', async () => {
    const broken = () => Promise.reject(new Error('database'));
    const { adapter, calls } = setup(() => new Response('busy', { status: 503 }));
    const submit = (renewSubmissionLease: () => Promise<void>) =>
      adapter.submit(context(request(), { renewSubmissionLease }) as never);
    await expect(submit(broken)).rejects.toMatchObject({
      name: 'SubmissionRejected',
      verifiedZeroBill: true,
    });
    expect(calls).toHaveLength(0);
    let renewals = 0;
    expect(await submit(() => (++renewals < 2 ? Promise.resolve() : broken()))).toEqual({
      upstreamId: runId,
    });
    expect(calls).toHaveLength(1);
  });
  it('hands over the reason when the service turns a script away', async () => {
    const { adapter } = setup(() => json({ error: { code: 'x', message: 'Try tomorrow.' } }, 429));
    expect(await adapter.submit(context(request(OWN_SCRIPT_MODEL)) as never)).toMatchObject({
      immediateResult: {
        status: 'failed',
        billedCostMicros: 0,
        verifiedZeroBill: true,
        structuredError: { message: 'Try tomorrow.' },
      },
    });
  });
  it('does not blame the customer when our own access is refused', async () => {
    const { adapter, calls } = setup(() => new Response('no', { status: 403 }));
    await expect(adapter.submit(context() as never)).rejects.toMatchObject({
      name: 'SubmissionRejected',
      failureCategory: 'technical',
      verifiedZeroBill: true,
    });
    expect(calls).toHaveLength(1);
  });
  it("refuses the customer's own provider key", () => {
    const { adapter } = setup(() => json({}));
    const input = { ...request(), billing: 'byok' as const };
    expect(adapter.preflight!(context(input) as never)).toContain('managed');
    expect(adapter.preflight!(context() as never)).toBeNull();
  });
  it('shows the progress of the render', async () => {
    const { adapter } = setup(() =>
      json(run({ status: 'running', frames: { done: 30, total: 120 }, outputs: [] })),
    );
    expect(await adapter.poll(context() as never)).toMatchObject({
      status: 'running',
      progress: { percent: 25, providerPhase: 'processing' },
    });
  });
  it('delivers the video first, then the script and the Blender file, and bills exact usage', async () => {
    const { adapter, captured } = setup(() => json(run()));
    const result = await adapter.poll(context() as never);
    expect(captured[0]!.map((source) => source.mediaType)).toEqual([
      'video/mp4',
      'text/x-python',
      'application/x-blender',
    ]);
    // 1000 × $4 + 2000 × $0.20 + 3000 × $5 + 4000 × $20 per million, and 91 seconds.
    expect(result).toMatchObject({ status: 'succeeded', billedCostMicros: 99_400 + 101_112 });
    expect(result.costEvidence).toMatchObject({
      credentialIdentity: 'identity',
      evidence: { basis: 'qualified-actual-usage', complete: true, upstreamReference: runId },
    });
    expect(result).not.toHaveProperty('supplierCostMicros');
  });
  it('charges a short render for a minute', async () => {
    const usage = { ...run().usage, renderSeconds: 9 };
    const { adapter } = setup(() => json(run({ usage })));
    expect(await adapter.poll(context(request(OWN_SCRIPT_MODEL)) as never)).toMatchObject({
      billedCostMicros: 66_667,
    });
  });
  const failed = (change: Partial<CodeVideoRun>) =>
    run({
      status: 'failed',
      fault: 'script',
      outputs: [],
      error: { code: 'script_error', message: 'It stopped.', detail: 'line 3: KeyError' },
      ...change,
    });
  it('charges tokens but no GPU time when the model never got a video out', async () => {
    const { adapter } = setup(() => json(failed({})));
    const result = await adapter.poll(context() as never);
    expect(result).toMatchObject({
      status: 'failed',
      billedCostMicros: 99_400,
      structuredError: { code: 'invalid_input', recovery: 'edit_request' },
    });
    expect(result.structuredError!.message).toBe('It stopped.\nline 3: KeyError');
  });
  it("charges the GPU time used when the customer's own script fails", async () => {
    const { adapter } = setup(() => json(failed({})));
    expect(await adapter.poll(context(request(OWN_SCRIPT_MODEL)) as never)).toMatchObject({
      billedCostMicros: 101_112,
    });
  });
  it('charges nothing when a script fails its check before any render', async () => {
    const usage = { ...run().usage, renderSeconds: 0 };
    const { adapter } = setup(() => json(failed({ usage })));
    expect(await adapter.poll(context(request(OWN_SCRIPT_MODEL)) as never)).toMatchObject({
      billedCostMicros: 0,
      verifiedZeroBill: true,
    });
  });
  it('charges nothing when a machine or a model maker breaks', async () => {
    const { adapter } = setup(() => json(failed({ fault: 'service' })));
    const result = await adapter.poll(context() as never);
    expect(result).toMatchObject({
      status: 'failed',
      billedCostMicros: 0,
      verifiedZeroBill: true,
      failureCategory: 'technical',
    });
    expect(result).not.toHaveProperty('costEvidence');
  });
  it('names a refusal as one', async () => {
    const { adapter } = setup(() =>
      json(failed({ error: { code: 'model_refused', message: 'No.', detail: '' } })),
    );
    expect(await adapter.poll(context() as never)).toMatchObject({
      failureCategory: 'policy',
      billedCostMicros: 99_400,
    });
  });
  it('charges what was used until a job was stopped', async () => {
    const { adapter } = setup(() => json(run({ status: 'cancelled', outputs: [] })));
    const result = await adapter.poll(context() as never);
    expect(result).toMatchObject({ status: 'cancelled', billedCostMicros: 200_512 });
    // With an error the engine would call the outcome unknown.
    expect(result).not.toHaveProperty('error');
  });
  it('waits for a run that is not known yet, and ends one that never arrived', async () => {
    const { adapter } = setup(() => json({ error: { code: 'not_found' } }, 404));
    expect(await adapter.poll(context() as never)).toMatchObject({ status: 'running' });
    const late = context(request(), { attemptStartedAt: '2026-12-25T11:40:00Z' });
    expect(await adapter.poll(late as never)).toMatchObject({
      status: 'failed',
      billedCostMicros: 0,
      verifiedZeroBill: true,
    });
    // A page that is missing for another reason proves nothing.
    const other = setup(() => new Response('gone', { status: 404 }));
    await expect(other.adapter.poll(late as never)).rejects.toThrow('404');
  });
  it('asks the service to stop, and does not promise that it is free', async () => {
    const { adapter, calls } = setup(() => json(run({ status: 'running', outputs: [] })));
    expect(await adapter.cancel!(context() as never)).toEqual({
      status: 'requested',
      nonBillableConfirmed: false,
    });
    expect(calls[0]).toMatchObject({
      url: `https://render.example/v1/runs/${runId}/cancel`,
      init: { method: 'POST' },
    });
  });
});

describe('delivered files', () => {
  it('are checked for what they claim to be', () => {
    const text = Buffer.from(script);
    expect(hasMediaType(text, 'text/x-python')).toBe(true);
    expect(hasMediaType(Buffer.from([1, 0, 2]), 'text/x-python')).toBe(false);
    expect(hasMediaType(Buffer.from([0xff, 0xfe, 0x41]), 'text/x-python')).toBe(false);
    expect(hasMediaType(Buffer.from('BLENDER17-01v0502'), 'application/x-blender')).toBe(true);
    expect(hasMediaType(Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 1]), 'application/x-blender')).toBe(
      true,
    );
    expect(hasMediaType(text, 'application/x-blender')).toBe(false);
    expect(hasMediaType(text, 'video/mp4')).toBe(false);
  });
});

describe('the command line', () => {
  it('takes the script from a file of its own', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'opengen-script-'));
    try {
      const file = join(folder, 'scene.py');
      await writeFile(file, script);
      const sent: unknown[] = [];
      const client = new OpenGen({
        baseUrl: 'https://gateway.example',
        fetch: async (_url, init) => {
          sent.push(JSON.parse(String(init?.body)));
          return Response.json({ id: '0b9f2c1e-1111-4222-8333-444455556666', status: 'queued' });
        },
      });
      const order = { modelId: OWN_SCRIPT_MODEL, operation: 'code-to-video' };
      await runCommand(
        [
          'generate',
          JSON.stringify({ ...order, input: { duration: 3 } }),
          '--script',
          file,
          '--idempotency-key',
          'one',
        ],
        { client },
      );
      expect(sent).toMatchObject([{ ...order, input: { duration: 3, script } }]);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});

describe('what customers read', () => {
  it('has a connect page for every model', () => {
    for (const modelId of models)
      expect(JSON.stringify(buildModelConnectGuide({ modelId }))).toContain('code-to-video');
  });
  it('opens the Playground with a real result that can be ordered again', () => {
    expect(Object.keys(codeVideoExamples)).toEqual(models.map((id) => `${id}:code-to-video`));
    for (const modelId of models) {
      const example = getPlaygroundExample(modelId, 'code-to-video')!;
      expect(example.result?.kind).toBe('video');
      expect(issuesOf(parseGenerationRequest(request(modelId, example.input)))).toEqual([]);
    }
  });
  it('shows only clips that exist in the guide', async () => {
    const guide = await readFile(
      new URL('../packages/docs/content/guides/code-to-video.md', import.meta.url),
      'utf8',
    );
    const clips = parseMarkdownDocument(guide).blocks.flatMap((block) =>
      block.type === 'video' ? [block] : [],
    );
    expect(clips).toHaveLength(3);
    for (const { src, poster } of clips)
      for (const file of [src, poster])
        expect(existsSync(new URL(`../apps/web/public${file}`, import.meta.url)), file).toBe(true);
  });
  it('states the prices of the catalog in the guide', async () => {
    const guide = await readFile(
      new URL('../packages/docs/content/guides/code-to-video.md', import.meta.url),
      'utf8',
    );
    const rows = guide
      .split('\n')
      .filter((line) => line.startsWith('|'))
      .map((line) => line.split('|').map((cell) => cell.trim()));
    for (const { provider, usdPerHour, source } of gpuHourComparison) {
      const row = rows.find((cells) => cells[1] === provider)!;
      expect(row[2]!.replace('from ', '')).toBe(`$${usdPerHour.toFixed(2)}`);
      expect(guide).toContain(`](${source.url})`);
    }
    expect(guide).toContain(`**$${(GPU_HOUR_USD_MICROS / 1_000_000).toFixed(2)} an hour**`);
    for (const { name, rates } of codeVideoWriters) {
      const row = rows.find((cells) => cells[1]!.includes(name) && cells[2]!.startsWith('$'))!;
      expect(row.slice(2, 6)).toEqual(
        [rates.input, rates.cacheRead, rates.cacheWrite, rates.output].map(
          (micros) => `$${(micros / 1_000_000).toFixed(2)}`,
        ),
      );
    }
    expect(guide).toContain(CODE_VIDEO_EXAMPLE_SCRIPT.trim());
  });
});
