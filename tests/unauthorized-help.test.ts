import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../apps/server/src/app';
import { openApiDocument } from '../apps/server/src/openapi';

const origin = 'https://gateway.example.test';
const signIn = {
  OIDC_ISSUER: 'https://identity.example',
  OIDC_CLIENT_ID: 'client',
  OIDC_CLIENT_SECRET: 'client-secret',
  MR_SESSION_SECRET: 'session-secret-of-at-least-32-characters',
};
const oauth = {
  OIDC_ISSUER: 'https://identity.example',
  OIDC_API_AUDIENCE: `${origin}/mcp`,
  OIDC_JWKS_URI: 'https://identity.example/keys',
};
const listTools = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
const privateCall = {
  jsonrpc: '2.0',
  id: 1,
  method: 'tools/call',
  params: { name: 'balance', arguments: {} },
};

const apps: Array<{ close(): Promise<unknown> }> = [];
/** A gateway with an operator token, so a request can be refused rather than unconfigured. */
async function gateway(env: Record<string, string> = {}) {
  const app = await buildApp({
    publicUrl: origin,
    apiToken: 'operator-token-for-this-test',
    env: { NODE_ENV: 'test', ...env },
  });
  apps.push(app);
  return app;
}
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe('a refused API call', () => {
  it('says where to sign up, make a key and read how, at this gateway', async () => {
    const app = await gateway(signIn);
    for (const [method, url] of [
      ['GET', '/v1/balance'],
      ['GET', '/v1/doctor'],
      ['POST', '/v1/generations'],
    ] as const) {
      const response = await app.inject({
        method,
        url,
        ...(method === 'POST' ? { payload: {}, headers: { 'idempotency-key': 'k' } } : {}),
      });
      expect(response.statusCode, url).toBe(401);
      expect(response.json().error, url).toMatchObject({
        code: 'unauthorized',
        signUpUrl: `${origin}/auth/login?returnTo=%2Fapp%2Fkeys`,
        apiKeysUrl: `${origin}/app/keys`,
        docsUrl: `${origin}/docs/authentication`,
      });
    }
  });

  it('leaves out sign-up and key pages on a gateway without sign-in', async () => {
    const { error } = (await (await gateway()).inject('/v1/balance')).json();
    expect(error).toEqual({
      code: 'unauthorized',
      message: expect.any(String),
      docsUrl: `${origin}/docs/authentication`,
    });
  });

  it('tells a missing key from a rejected one, and gives every rejected key the same reply', async () => {
    const app = await gateway(signIn);
    const send = (authorization?: string) =>
      app.inject({ url: '/v1/balance', headers: authorization ? { authorization } : {} });

    const missing = await send();
    expect(missing.json().error.message).toMatch(/^No API key or sign-in was sent/);
    expect(missing.headers['www-authenticate']).toBe('Bearer');

    const rejected = await Promise.all([
      send(`Bearer og_sk_${'a'.repeat(64)}`),
      send('Bearer something-else'),
      send('Basic dXNlcjpwYXNz'),
    ]);
    for (const response of rejected) {
      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual(rejected[0]!.json());
      expect(response.json().error.message).toMatch(/was not accepted/);
      expect(response.headers['www-authenticate']).toBe('Bearer error="invalid_token"');
    }
    expect(rejected[0]!.body).not.toContain('og_sk_a');
  });

  it('describes the links in the OpenAPI error schema', () => {
    const document = openApiDocument({ publicOnly: true, publicUrl: origin }) as unknown as {
      components: {
        schemas: {
          Error: { properties: { error: { properties: Record<string, unknown>; required: [] } } };
        };
      };
    };
    const { properties, required } = document.components.schemas.Error.properties.error;
    for (const field of ['signUpUrl', 'apiKeysUrl', 'docsUrl']) {
      expect(properties).toHaveProperty(field);
      expect(required).not.toContain(field);
    }
  });
});

describe('a refused MCP call', () => {
  const post = (app: Awaited<ReturnType<typeof gateway>>, url: string, payload: object, h = {}) =>
    app.inject({ method: 'POST', url, payload, headers: { accept: 'application/json', ...h } });

  it('adds the links and a reason, and keeps the header clients use to start sign-in', async () => {
    const app = await gateway({ ...signIn, ...oauth });
    const missing = await post(app, '/mcp', listTools);
    expect(missing.statusCode).toBe(401);
    expect(missing.headers['www-authenticate']).toBe(
      `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="read generate"`,
    );
    expect(missing.json()).toEqual({
      error: 'unauthorized',
      message: expect.stringMatching(/^No API key or sign-in was sent/),
      signUpUrl: `${origin}/auth/login?returnTo=%2Fapp%2Fkeys`,
      apiKeysUrl: `${origin}/app/keys`,
      docsUrl: `${origin}/docs/mcp`,
    });

    const rejected = await post(app, '/mcp', listTools, { authorization: 'Bearer wrong' });
    expect(rejected.statusCode).toBe(401);
    expect(rejected.headers['www-authenticate']).toBe(missing.headers['www-authenticate']);
    expect(rejected.json()).toMatchObject({
      error: 'unauthorized',
      message: expect.stringMatching(/was not accepted/),
    });
  });

  it('does the same for a private tool on /mcp/readonly, without sign-up links when there is no sign-in', async () => {
    const response = await post(await gateway(), '/mcp/readonly', privateCall);
    expect(response.statusCode).toBe(401);
    expect(response.headers['www-authenticate']).toContain(
      '/oauth-protected-resource/mcp/readonly',
    );
    expect(response.json()).toEqual({
      error: 'unauthorized',
      message: expect.stringMatching(/^No API key or sign-in was sent/),
      docsUrl: `${origin}/docs/mcp`,
    });
  });
});
