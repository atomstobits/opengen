import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountStore } from '@media-router/engine';
import { buildApp, type EngineLike } from '../apps/server/src/app';
import type { ServerExtension, ServerTelemetryEvent } from '../apps/server/src/extensions';

// The stream to a chat app closes 45 seconds after it opens. An answer that comes later is lost, and
// the assistant is left with a request that may have made a job it cannot name.
const STREAM_CLOSES_AT = 45_000;
const ANSWER_BY = 43_500;

const id = '7fa8f56b-48da-4315-88ce-fc076dddbae2';
const routeId = 'kling-ap-southeast-1/kling-kling-image-4.0';
const queued = {
  id,
  workspaceId: 'owner',
  status: 'queued',
  deliveryStatus: 'pending',
  routeId,
  deploymentId: 'kling-ap-southeast-1',
  input: {
    modelId: 'kling/kling-image-4.0',
    operation: 'text-to-image',
    billing: 'managed',
    input: { prompt: 'A quiet shore' },
  },
  outputs: [],
  error: null,
  createdAt: '2026-12-24T10:00:00.000Z',
  updatedAt: '2026-12-24T10:00:00.000Z',
  reservedMicros: 31_500,
  settledMicros: null,
  attemptCount: 0,
};
const caller = { workspaceId: 'owner', scopes: ['read', 'generate'] };
const finished = { ...queued, status: 'succeeded', deliveryStatus: 'available' };

const after = <T>(ms: number, value: T) =>
  new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));
const never = () => new Promise<never>(() => {});

/** A gateway whose engine takes this long to accept a job, and answers this when asked about it. */
async function start(engine: {
  submit: () => Promise<unknown>;
  getJob?: () => Promise<unknown>;
  authenticate?: () => Promise<unknown>;
  extensions?: ServerExtension[];
}) {
  const submit = vi.fn(engine.submit);
  const app = await buildApp({
    engine: {
      accounts: {
        authenticate: engine.authenticate ?? (async () => caller),
      } as unknown as AccountStore,
      getExecutableRouteIds: () => [routeId],
      submit,
      getJob: engine.getJob ?? (async () => queued),
      listJobs: async () => [],
      cancel: async () => queued,
      getBalance: async () => ({ availableMicros: 0, reservedMicros: 0, currency: 'USD' }),
      routeMetrics: async () => [],
    } as unknown as EngineLike,
    publicUrl: 'https://opengen.example',
    env: { NODE_ENV: 'test' },
    extensions: engine.extensions ?? [],
  });
  return { app, submit };
}

/** Lets this much time pass, and everything that was waiting for it happen. */
async function pass(ms: number) {
  for (let left = ms; left > 0; left -= 250) {
    vi.advanceTimersByTime(Math.min(250, left));
    for (let turn = 0; turn < 6; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  }
}

/** Sends a request and says when its answer came, in milliseconds. */
async function timed<T>(request: Promise<T>, limit = 70_000) {
  const startedAt = Date.now();
  let answer: { at: number; response: T } | undefined;
  void request.then((response) => {
    answer = { at: Date.now() - startedAt, response };
  });
  while (!answer && Date.now() - startedAt < limit) await pass(250);
  if (!answer) throw new Error(`No answer within ${limit} ms.`);
  return answer;
}

async function generate(
  app: Awaited<ReturnType<typeof start>>['app'],
  options: { waitMs?: number; stream?: boolean } = {},
) {
  const { at, response } = await timed(
    app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        authorization: 'Bearer fixture',
      },
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'generate',
          arguments: {
            modelId: 'kling/kling-image-4.0',
            operation: 'text-to-image',
            billing: 'managed',
            input: { prompt: 'A quiet shore' },
            idempotencyKey: 'first-image',
            ...(options.waitMs === undefined ? {} : { waitMs: options.waitMs }),
          },
          ...(options.stream ? { _meta: { progressToken: 'picture' } } : {}),
        },
      },
    }),
  );
  const streamed = String(response.headers['content-type']).startsWith('text/event-stream');
  const messages = streamed
    ? response.body
        .split('\n')
        .filter((line) => line.startsWith('data: {'))
        .map((line) => JSON.parse(line.slice('data: '.length)))
    : [response.json()];
  return { at, streamed, result: messages.find((message) => message.id === 1)?.result };
}

describe('how long generate holds a request open', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
      now: new Date('2026-12-24T10:00:00.000Z'),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('brings back a picture that takes 36 seconds in the same answer', async () => {
    const startedAt = Date.now();
    const { app } = await start({
      submit: async () => queued,
      getJob: async () => (Date.now() - startedAt >= 36_000 ? finished : queued),
    });
    try {
      const { at, result } = await generate(app, { waitMs: 40_000 });
      expect(result.structuredContent).toMatchObject({ id, status: 'succeeded' });
      expect(at).toBeGreaterThanOrEqual(36_000);
      expect(at).toBeLessThan(37_500);
    } finally {
      await app.close();
    }
  });

  it('waits no longer than it was asked to', async () => {
    const { app } = await start({ submit: async () => queued });
    try {
      const { at, result } = await generate(app, { waitMs: 10_000 });
      expect(result.structuredContent).toMatchObject({ id, status: 'queued' });
      expect(at).toBeLessThan(11_500);
    } finally {
      await app.close();
    }
  });

  it('counts the time that submitting took', async () => {
    const { app } = await start({ submit: () => after(20_000, queued) });
    try {
      const { at, result } = await generate(app, { waitMs: 40_000 });
      expect(result.structuredContent).toMatchObject({ id, status: 'queued' });
      expect(String(result.structuredContent.pollGuidance)).toContain('job_get');
      expect(at).toBeGreaterThan(40_000);
      expect(at).toBeLessThanOrEqual(ANSWER_BY);
    } finally {
      await app.close();
    }
  });

  it.each([
    ['with a wait', { waitMs: 40_000 }],
    ['without a wait', {}],
    ['over a stream', { waitMs: 40_000, stream: true }],
  ])('answers in time when submitting never ends, %s', async (_name, options) => {
    const { app, submit } = await start({ submit: never });
    try {
      const { at, streamed, result } = await generate(app, options);
      expect(streamed).toBe('stream' in options);
      expect(at).toBeLessThanOrEqual(ANSWER_BY);
      expect(at).toBeLessThan(STREAM_CLOSES_AT);
      // Nobody knows yet whether there is a job, so the answer must not lead to a second one.
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({
        submissionPending: true,
        idempotencyKey: 'first-image',
      });
      const { nextAction } = result.structuredContent;
      expect(nextAction).toMatch(/call job_get with this idempotencyKey/i);
      // The request can also have been refused. tests/private-replay.test.ts shows why the same
      // key is safe.
      expect(nextAction).toMatch(/if (?:it|job_get) finds none, .*same idempotencyKey/i);
      expect(nextAction).toMatch(/never .*new (?:key|idempotencyKey)/i);
      expect(submit).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });

  it('names the job when only the last look at it hangs', async () => {
    const { app } = await start({ submit: async () => queued, getJob: never });
    try {
      const { at, result } = await generate(app, { waitMs: 40_000 });
      expect(result.structuredContent).toMatchObject({ id });
      expect(String(result.structuredContent.pollGuidance)).toContain('job_get');
      expect(at).toBeLessThanOrEqual(ANSWER_BY);
    } finally {
      await app.close();
    }
  });

  it('does not wait for the lookup that only counts the call', async () => {
    const events: ServerTelemetryEvent[] = [];
    let counting: ((value: unknown) => void) | undefined;
    let submitted = false;
    const { app } = await start({
      submit: () => {
        submitted = true;
        return never();
      },
      // Once the request is sent, only the count still asks who called.
      authenticate: () =>
        submitted ? new Promise((resolve) => (counting = resolve)) : Promise.resolve(caller),
      extensions: [{ id: 'counts', onTelemetryEvent: (event) => void events.push(event) }],
    });
    try {
      const { at, result } = await generate(app, { waitMs: 40_000 });
      expect(result.structuredContent).toMatchObject({ submissionPending: true });
      expect(at).toBeLessThanOrEqual(ANSWER_BY);
      const counted = () => events.filter(({ name }) => name === 'mcp_tool_called');
      expect(counted()).toEqual([]);
      // The call is still counted when the lookup ends.
      counting!(caller);
      await pass(250);
      expect(counted()).toMatchObject([{ distinctId: 'owner', properties: { is_error: false } }]);
    } finally {
      await app.close();
    }
  });

  it('says how long it can wait, and takes no more', async () => {
    const { app } = await start({ submit: async () => queued });
    try {
      const { response } = await timed(
        app.inject({
          method: 'POST',
          url: '/mcp',
          headers: { accept: 'application/json', authorization: 'Bearer fixture' },
          payload: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
        }),
      );
      const tool = response
        .json()
        .result.tools.find((entry: { name: string }) => entry.name === 'generate');
      expect(tool.inputSchema.properties.waitMs.maximum).toBe(40_000);
      expect(tool.inputSchema.properties.waitMs.description).toContain('40000');
      const { result } = await generate(app, { waitMs: 40_001 });
      expect(result.isError).toBe(true);
    } finally {
      await app.close();
    }
  });

  it('leaves the REST wait at 25 seconds', async () => {
    const { app } = await start({ submit: async () => queued });
    try {
      const { at, response } = await timed(
        app.inject({
          method: 'POST',
          url: '/v1/generations',
          headers: {
            authorization: 'Bearer fixture',
            'idempotency-key': 'rest-wait',
            prefer: 'wait=40',
          },
          payload: {
            modelId: 'kling/kling-image-4.0',
            operation: 'text-to-image',
            input: { prompt: 'A quiet shore' },
          },
        }),
      );
      expect(response.statusCode).toBe(202);
      expect(at).toBeGreaterThanOrEqual(25_000);
      expect(at).toBeLessThan(26_500);
    } finally {
      await app.close();
    }
  });
});
