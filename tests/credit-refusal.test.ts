import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../apps/server/src/app.js';
import type { ServerCreditRefusalContext, ServerExtension } from '../apps/server/src/extensions.js';

const publicUrl = 'https://opengen.example';
const authorization = 'Bearer oss-test-bootstrap-token';
const message = 'Insufficient available credit: need $0.0527, have $0.01.';
const billingUrl = `${publicUrl}/billing?amount=10`;
const generation = {
  modelId: 'openai/gpt-image-2',
  operation: 'text-to-image',
  input: { prompt: 'Ceramic mug', resolution: '1K' },
};
const comparison = {
  prompt: 'Ceramic mug',
  routeIds: ['openai-undisclosed/openai-gpt-image-2', 'kling-ap-southeast-1/kling-kling-image-4.0'],
};

/** A gateway whose engine refuses every request for missing credit, as the real one does. */
async function start(
  getInsufficientBalanceExtras?: ServerExtension['getInsufficientBalanceExtras'],
) {
  const refuse = async () => {
    throw Object.assign(new Error(message), {
      statusCode: 402,
      code: 'insufficient_balance',
      requiredMicros: 52_700,
      availableMicros: 10_000,
    });
  };
  const app = await buildApp({
    engine: {
      submit: refuse,
      submitComparison: refuse,
      lookupComparison: refuse,
      getComparison: refuse,
      listComparisons: refuse,
    } as unknown as Parameters<typeof buildApp>[0]['engine'],
    publicUrl,
    apiToken: 'oss-test-bootstrap-token',
    workspaceId: 'ws-refused',
    extensions: getInsufficientBalanceExtras
      ? [{ id: 'test-billing', getInsufficientBalanceExtras }]
      : [],
    env: { NODE_ENV: 'test' },
  });
  return {
    close: () => app.close(),
    openApi: async () => (await app.inject('/openapi.json')).json(),
    post: (url: string, payload: object) =>
      app.inject({
        method: 'POST',
        url,
        headers: { authorization, 'idempotency-key': 'refused-1' },
        payload,
      }),
    overMcp: async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          authorization,
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'generate', arguments: { idempotencyKey: 'refused-mcp', ...generation } },
        },
      });
      return response.json().result.structuredContent.error;
    },
  };
}

describe('the REST reply when credit is missing', () => {
  it('carries the amounts and where to go as fields, after the fields it always had', async () => {
    const asked: ServerCreditRefusalContext[] = [];
    const app = await start((context) => {
      asked.push(context);
      return { billingUrl };
    });
    try {
      for (const [url, payload] of [
        ['/v1/generations', generation],
        ['/v1/comparisons', comparison],
      ] as const) {
        const response = await app.post(url, payload);
        expect(response.statusCode).toBe(402);
        expect(response.body, url).toBe(
          `{"error":{"code":"insufficient_balance","message":"${message}",` +
            '"requiredMicros":52700,"availableMicros":10000,' +
            `"billingUrl":"${billingUrl}","providersUrl":"${publicUrl}/app/providers"}}`,
        );
      }
      expect(asked).toHaveLength(2);
      for (const context of asked)
        expect(context).toMatchObject({
          surface: 'rest',
          requiredMicros: 52_700,
          availableMicros: 10_000,
        });
      const { error } = (await app.post('/v1/generations', generation)).json();
      const documented = (await app.openApi()).components.schemas.Error.properties.error;
      const names = ['requiredMicros', 'availableMicros', 'billingUrl', 'providersUrl'];
      for (const name of names)
        expect(documented.properties[name]?.description, name).toMatch(/402/);
      const accepts = new Ajv2020({ strict: false }).compile(documented);
      expect(accepts(error)).toBe(true);
      expect(accepts({ ...error, requiredMicros: '52700' })).toBe(false);
    } finally {
      await app.close();
    }
  });

  it('names no billing page on a gateway without billing', async () => {
    const app = await start();
    try {
      const { error } = (await app.post('/v1/generations', generation)).json();
      expect(error).toEqual({
        code: 'insufficient_balance',
        message,
        requiredMicros: 52_700,
        availableMicros: 10_000,
        providersUrl: `${publicUrl}/app/providers`,
      });
    } finally {
      await app.close();
    }
  });

  it('leaves the MCP reply as it was', async () => {
    const app = await start();
    try {
      const error = await app.overMcp();
      expect(error).toMatchObject({ code: 'insufficient_balance' });
      for (const name of ['requiredMicros', 'availableMicros', 'providersUrl'])
        expect(error).not.toHaveProperty(name);
    } finally {
      await app.close();
    }
  });
});
