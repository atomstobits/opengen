import { createHash, randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import * as oidc from 'openid-client';
import {
  createEngine,
  McpOAuthStore,
  type AccountStore,
  type Principal,
} from '@media-router/engine';
import { parseVerifiedOAuthCallbackError, registerAccounts } from '../apps/server/src/accounts';
import { registerMcpAuthorization } from '../apps/server/src/mcp-authorization';
import { buildApp } from '../apps/server/src/app';

// Exercise our callback/session boundaries without contacting a real identity provider.
// ID-token and state/nonce verification itself remains the openid-client library's contract.
vi.mock('openid-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('openid-client')>();
  return {
    ...actual,
    discovery: vi.fn(async () => ({})),
    buildAuthorizationUrl: vi.fn(() => new URL('https://identity.example/authorize')),
    authorizationCodeGrant: vi.fn(async () => ({
      claims: () => ({ iss: 'https://identity.example', sub: 'verified-human' }),
    })),
  };
});

const issuer = 'https://opengen.example';
const verifier = 's'.repeat(43);
const challenge = createHash('sha256').update(verifier).digest('base64url');
const cookies = (headers: Record<string, unknown>) => {
  const value = headers['set-cookie'];
  return (Array.isArray(value) ? value : value ? [value] : []).map(
    (item) => String(item).split(';')[0]!,
  );
};

async function continueBrowserLogin(app: FastifyInstance, consentRequest?: string) {
  const pendingCookie = consentRequest ? [`og_mcp_consent=${consentRequest}`] : [];
  const result = await app.inject({
    url: '/auth/login',
    headers: { cookie: pendingCookie.join('; ') },
  });
  expect(result.statusCode).toBe(302);
  expect(result.headers.location).toMatch(/^https:\/\/identity\.example\/authorize/);
  return result;
}

describe('native authorization configuration', () => {
  it('lands browser sign-in on Start while preserving valid MCP consent precedence', async () => {
    const app = Fastify();
    const principal: Principal = {
      workspaceId: 'signed-in-fixture',
      scopes: ['read', 'generate'],
      keyId: 'browser-key-fixture',
      keyKind: 'browser',
      identity: { issuer: 'https://identity.example', subject: 'verified-human' },
    };
    const identity = vi.fn(async () => principal);
    const createSession = vi.fn(async () => 'b'.repeat(64));
    const pendingRequestId = `og_req_${'n'.repeat(43)}`;
    const pendingAuthorization = vi.fn(async (request: string) => request === pendingRequestId);
    await registerAccounts(app, {
      engine: {
        accounts: { identity, createSession } as unknown as AccountStore,
        mcpOAuth: { pendingAuthorization } as unknown as McpOAuthStore,
      },
      publicUrl: issuer,
      env: {
        NODE_ENV: 'test',
        OIDC_ISSUER: 'https://identity.example',
        OIDC_CLIENT_ID: 'client-fixture',
        OIDC_CLIENT_SECRET: 'server-only-fixture',
        MR_SESSION_SECRET: 'a'.repeat(32),
      },
    });
    try {
      for (const [consentRequest, expectedLocation] of [
        [undefined, `${issuer}/app#start`],
        [pendingRequestId, `${issuer}/oauth/consent?request=${pendingRequestId}`],
      ]) {
        const begin = await continueBrowserLogin(app, consentRequest);
        const transactionCookie = cookies(begin.headers).find((value) =>
          value.startsWith('og_oidc='),
        )!;
        const callback = await app.inject({
          url: '/auth/callback?code=fixture&returnTo=https://attacker.example',
          headers: {
            cookie: [
              transactionCookie,
              ...(consentRequest ? [`og_mcp_consent=${consentRequest}`] : []),
            ].join('; '),
          },
        });
        expect(callback.statusCode).toBe(302);
        expect(callback.headers.location).toBe(expectedLocation);
        expect(cookies(callback.headers)).toContain('og_oidc=');
        expect(cookies(callback.headers)).toContain('og_mcp_consent=');
        expect(cookies(callback.headers)).toContain(`og_session=${'b'.repeat(64)}`);
      }
      expect(
        (
          await app.inject({
            url: '/auth/login',
            headers: { cookie: 'og_mcp_consent=https%3A%2F%2Fattacker.example' },
          })
        ).statusCode,
      ).toBe(401);
      expect(identity).toHaveBeenCalledWith('https://identity.example', 'verified-human');
      expect(createSession).toHaveBeenCalledWith(principal);
      expect(pendingAuthorization).toHaveBeenCalledWith(pendingRequestId);
    } finally {
      await app.close();
    }
  });

  it('redirects cleanly on verified OAuth access_denied cancel and classifies client callback errors as 401 instead of 503', async () => {
    const app = Fastify();
    const principal: Principal = {
      workspaceId: 'signed-in-fixture',
      scopes: ['read', 'generate'],
      keyId: 'browser-key-fixture',
      keyKind: 'browser',
      identity: { issuer: 'https://identity.example', subject: 'verified-human' },
    };
    const identity = vi.fn(async () => principal);
    const createSession = vi.fn(async () => 'b'.repeat(64));
    const pendingRequestId = `og_req_${'m'.repeat(43)}`;
    const pendingAuthorization = vi.fn(async (request: string) => request === pendingRequestId);
    await registerAccounts(app, {
      engine: {
        accounts: { identity, createSession } as unknown as AccountStore,
        mcpOAuth: { pendingAuthorization } as unknown as McpOAuthStore,
      },
      publicUrl: issuer,
      env: {
        NODE_ENV: 'test',
        OIDC_ISSUER: 'https://identity.example',
        OIDC_CLIENT_ID: 'client-fixture',
        OIDC_CLIENT_SECRET: 'server-only-fixture',
        MR_SESSION_SECRET: 'a'.repeat(32),
      },
    });
    try {
      const startWithReturn = async (query = '', consentRequest?: string) => {
        const pendingCookie = consentRequest ? [`og_mcp_consent=${consentRequest}`] : [];
        const begin = await app.inject({
          url: `/auth/login${query}`,
          headers: { cookie: pendingCookie.join('; ') },
        });
        expect(begin.statusCode).toBe(302);
        const call = vi.mocked(oidc.buildAuthorizationUrl).mock.lastCall;
        const state = (call?.[1] as Record<string, string> | undefined)?.state;
        expect(state).toBeTruthy();
        const oidcCookie = cookies(begin.headers).find((value) => value.startsWith('og_oidc='))!;
        return {
          state: state!,
          cookie: [oidcCookie, ...pendingCookie].join('; '),
        };
      };

      // 1. User cancels sign-in (access_denied with matching state) -> 303 to returnTo (never 503).
      const plainTx = await startWithReturn('?returnTo=%2Fplayground');
      vi.mocked(oidc.authorizationCodeGrant).mockClear();
      const canceledPlain = await app.inject({
        url: `/auth/callback?error=access_denied&state=${encodeURIComponent(plainTx.state)}`,
        headers: { cookie: plainTx.cookie },
      });
      expect(canceledPlain.statusCode).toBe(303);
      expect(canceledPlain.headers.location).toBe(`${issuer}/playground`);
      expect(cookies(canceledPlain.headers)).toContain('og_oidc=');
      expect(oidc.authorizationCodeGrant).not.toHaveBeenCalled();
      expect(identity).not.toHaveBeenCalled();
      expect(createSession).not.toHaveBeenCalled();

      // 2. User cancels during pending MCP OAuth -> 303 to / while preserving og_mcp_consent.
      const mcpTx = await startWithReturn('', pendingRequestId);
      const canceledMcp = await app.inject({
        url: `/auth/callback?error=access_denied&state=${encodeURIComponent(mcpTx.state)}`,
        headers: { cookie: mcpTx.cookie },
      });
      expect(canceledMcp.statusCode).toBe(303);
      expect(canceledMcp.headers.location).toBe(`${issuer}/`);
      expect(cookies(canceledMcp.headers)).toContain('og_oidc=');
      expect(cookies(canceledMcp.headers).some((c) => c.startsWith('og_mcp_consent='))).toBe(false);

      // 3. Forged / malformed error callbacks fail closed with 401 (never redirect).
      for (const badTemplate of [
        'error=access_denied&state=wrong-state',
        'error=access_denied',
        'error=access_denied&code=fixture&state=__STATE__',
        'error=access_denied&error=other&state=__STATE__',
        'error=access_denied&iss=https%3A%2F%2Fattacker.example&state=__STATE__',
      ]) {
        const tx = await startWithReturn();
        const forged = await app.inject({
          url: `/auth/callback?${badTemplate.replace('__STATE__', encodeURIComponent(tx.state))}`,
          headers: { cookie: tx.cookie },
        });
        expect(forged.statusCode, badTemplate).toBe(401);
        expect(forged.headers.location).toBeUndefined();
      }

      // 4. Provider server_error / temporarily_unavailable with valid state stays 503 in Core-only mode.
      const providerOutageTx = await startWithReturn();
      const providerOutage = await app.inject({
        url: `/auth/callback?error=temporarily_unavailable&state=${encodeURIComponent(providerOutageTx.state)}`,
        headers: { cookie: providerOutageTx.cookie },
      });
      expect(providerOutage.statusCode).toBe(503);
      expect(providerOutage.json()).toMatchObject({ error: { code: 'sign_in_unavailable' } });

      // 5. openid-client callback validation (ClientError OAUTH_INVALID_RESPONSE) & 400 invalid_grant
      //    classify as 401 login_intent_invalid instead of 503.
      const invalidStateTx = await startWithReturn();
      vi.mocked(oidc.authorizationCodeGrant).mockRejectedValueOnce(
        new oidc.ClientError('invalid response encountered', { code: 'OAUTH_INVALID_RESPONSE' }),
      );
      const invalidState = await app.inject({
        url: '/auth/callback?code=fixture&state=wrong-state',
        headers: { cookie: invalidStateTx.cookie },
      });
      expect(invalidState.statusCode).toBe(401);
      expect(invalidState.json()).toMatchObject({ error: { code: 'login_intent_invalid' } });

      const replayedCodeTx = await startWithReturn();
      vi.mocked(oidc.authorizationCodeGrant).mockRejectedValueOnce(
        new oidc.ResponseBodyError('server responded with an error in the response body', {
          cause: { error: 'invalid_grant' },
          response: new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }),
        }),
      );
      const replayedCode = await app.inject({
        url: `/auth/callback?code=replayed&state=${encodeURIComponent(replayedCodeTx.state)}`,
        headers: { cookie: replayedCodeTx.cookie },
      });
      expect(replayedCode.statusCode).toBe(401);
      expect(replayedCode.json()).toMatchObject({ error: { code: 'login_intent_invalid' } });

      // 6. Genuine upstream network failure still returns 503.
      const upstreamTx = await startWithReturn();
      vi.mocked(oidc.authorizationCodeGrant).mockRejectedValueOnce(new TypeError('fetch failed'));
      const upstreamFail = await app.inject({
        url: `/auth/callback?code=fixture&state=${encodeURIComponent(upstreamTx.state)}`,
        headers: { cookie: upstreamTx.cookie },
      });
      expect(upstreamFail.statusCode).toBe(503);
      expect(upstreamFail.json()).toMatchObject({ error: { code: 'sign_in_unavailable' } });

      // 7. Helper validates RFC 9207 iss match when present and classifies access_denied vs provider error.
      expect(
        parseVerifiedOAuthCallbackError(
          new URL(
            `${issuer}/auth/callback?error=access_denied&state=good-state&iss=https%3A%2F%2Fidentity.example`,
          ),
          'good-state',
          'https://identity.example',
        ),
      ).toEqual({ kind: 'cancelled', error: 'access_denied' });
      expect(
        parseVerifiedOAuthCallbackError(
          new URL(`${issuer}/auth/callback?error=temporarily_unavailable&state=good-state`),
          'good-state',
          'https://identity.example',
        ),
      ).toEqual({ kind: 'provider_error', error: 'temporarily_unavailable' });
    } finally {
      await app.close();
    }
  });

  it('opens sign-in links that a chat app or ad network added tags to, and stays strict on its own keys', async () => {
    const app = Fastify();
    const requestId = `og_req_${'n'.repeat(43)}`;
    const store = {
      pendingAuthorization: async (id: string) => (id === requestId ? { requestId } : null),
    } as unknown as McpOAuthStore;
    const accounts = await registerAccounts(app, {
      engine: { accounts: {} as AccountStore, mcpOAuth: store },
      publicUrl: issuer,
      env: {
        NODE_ENV: 'test',
        OIDC_ISSUER: 'https://identity.example',
        OIDC_CLIENT_ID: 'client-fixture',
        OIDC_CLIENT_SECRET: 'server-only-fixture',
        MR_SESSION_SECRET: 'a'.repeat(32),
      },
    });
    await registerMcpAuthorization(app, {
      ...accounts,
      store,
      publicUrl: issuer,
      signInEnabled: true,
    });
    try {
      const open = async (url: string) => {
        const { statusCode, headers } = await app.inject({ url });
        return [statusCode, headers.location];
      };
      for (const url of [
        '/auth/login?utm_source=chatgpt.com&gclid=x',
        '/auth/login?returnTo=%2Fmodels&ref=docs',
      ])
        expect(await open(url), url).toEqual([302, 'https://identity.example/authorize']);
      for (const url of [
        '/auth/login?returnTo=%2Fmodels&returnTo=%2Fbilling',
        '/auth/login?returnTo=https%3A%2F%2Fattacker.example&utm_source=chatgpt.com',
      ])
        expect((await open(url))[0], url).toBe(401);

      const approval = `/oauth/login?request=${requestId}`;
      expect(await open(`${approval}&utm_source=chatgpt.com`)).toEqual([
        302,
        `${issuer}/auth/login`,
      ]);
      // No assistant is waiting for an approval, so this is an ordinary sign-in.
      for (const url of ['/oauth/login', '/oauth/login?utm_source=chatgpt.com'])
        expect(await open(url), url).toEqual([302, `${issuer}/auth/login`]);
      for (const url of [
        `${approval}&request=${requestId}`,
        '/oauth/login?request=unknown&utm_source=chatgpt.com',
      ])
        expect((await open(url))[0], url).toBe(400);
    } finally {
      await app.close();
    }
  });

  it('sends unauthenticated /oauth/authorize straight to /oauth/login and skips redundant login when already signed in', async () => {
    const app = Fastify();
    const requestId = `og_req_${'r'.repeat(43)}`;
    const signedInPrincipal: Principal = {
      workspaceId: 'user-signed-in',
      scopes: ['read', 'generate'],
      keyKind: 'browser',
    };
    const store = {
      beginAuthorization: async () => ({
        requestId,
        consentUrl: `${issuer}/oauth/consent?request=${requestId}`,
        assistant: 'claude',
      }),
      pendingAuthorization: async (id: string) => (id === requestId ? { requestId } : null),
    } as unknown as McpOAuthStore;
    const accounts = await registerAccounts(app, {
      engine: {
        accounts: {
          session: async (token: string) => (token === 'valid-session' ? signedInPrincipal : null),
        } as unknown as AccountStore,
        mcpOAuth: store,
      },
      publicUrl: issuer,
      env: {
        NODE_ENV: 'test',
        OIDC_ISSUER: 'https://identity.example',
        OIDC_CLIENT_ID: 'client-fixture',
        OIDC_CLIENT_SECRET: 'server-only-fixture',
        MR_SESSION_SECRET: 'a'.repeat(32),
      },
    });
    await registerMcpAuthorization(app, {
      ...accounts,
      store,
      publicUrl: issuer,
      signInEnabled: true,
    });
    try {
      const challenge = 'a'.repeat(43);
      const authQuery = `/oauth/authorize?client_id=https%3A%2F%2Fclaude.ai%2Foauth%2Fmcp-oauth-client-metadata&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback&response_type=code&code_challenge=${challenge}&code_challenge_method=S256`;

      // Unauthenticated browser skips the 401 /oauth/consent interstitial and goes straight to /oauth/login.
      const unauthAuthorize = await app.inject({ url: authQuery });
      expect(unauthAuthorize.statusCode).toBe(302);
      expect(unauthAuthorize.headers.location).toBe(`${issuer}/oauth/login?request=${requestId}`);

      // Already-signed-in browser goes directly to /oauth/consent without re-entering /oauth/login.
      const authAuthorize = await app.inject({
        url: authQuery,
        headers: { cookie: 'og_session=valid-session' },
      });
      expect(authAuthorize.statusCode).toBe(302);
      expect(authAuthorize.headers.location).toBe(`${issuer}/oauth/consent?request=${requestId}`);

      // Re-hitting /oauth/login?request=... while already signed in redirects straight to consent instead of forcing a 2nd sign-in.
      const signedInLogin = await app.inject({
        url: `/oauth/login?request=${requestId}`,
        headers: { cookie: 'og_session=valid-session' },
      });
      expect(signedInLogin.statusCode).toBe(302);
      expect(signedInLogin.headers.location).toBe(`${issuer}/oauth/consent?request=${requestId}`);
    } finally {
      await app.close();
    }
  });

  it('rejects malformed explicit credentials instead of silently using a cookie payer', async () => {
    const app = Fastify();
    const payer: Principal = {
      workspaceId: 'cookie-payer',
      scopes: ['read', 'generate'],
      keyKind: 'api',
    };
    const accounts = {
      session: async () => payer,
      authenticate: async (token: string) =>
        token === 'valid-fixture-bearer' ? { ...payer, workspaceId: 'bearer-payer' } : null,
    } as unknown as AccountStore;
    const hooks = await registerAccounts(app, {
      engine: { accounts },
      publicUrl: issuer,
      env: { NODE_ENV: 'test' },
    });
    app.get('/test/private', async (request) => hooks.authenticate(request, 'generate'));
    app.get('/test/browser', async (request) => hooks.authenticateBrowser(request));
    try {
      for (const authorization of [
        '',
        'Basic wrong-credential',
        'Bearer',
        'Bearer ',
        'Bearer token extra',
      ]) {
        expect(
          (
            await app.inject({
              url: '/test/private',
              headers: { cookie: 'og_session=fixture', authorization },
            })
          ).statusCode,
        ).toBe(401);
      }
      const cookieOnly = await app.inject({
        url: '/test/private',
        headers: { cookie: 'og_session=fixture' },
      });
      expect(cookieOnly.json().workspaceId).toBe('cookie-payer');
      const bearer = await app.inject({
        url: '/test/private',
        headers: { cookie: 'og_session=fixture', authorization: 'bearer valid-fixture-bearer' },
      });
      expect(bearer.json().workspaceId).toBe('bearer-payer');
      const browser = await app.inject({
        url: '/test/browser',
        headers: {
          cookie: 'og_session=fixture',
          authorization: 'Basic ignored-by-explicit-cookie-only-flow',
        },
      });
      expect(browser.json().workspaceId).toBe('cookie-payer');
    } finally {
      await app.close();
    }
  });

  it('rejects a different engine issuer at startup and advertises a matching explicit public origin', async () => {
    const engine = createEngine({
      databaseUrl: 'postgresql://unused.invalid/not-queried',
      publicUrl: issuer,
    });
    try {
      await expect(
        buildApp({ engine, publicUrl: 'https://different.example', env: { NODE_ENV: 'test' } }),
      ).rejects.toThrow('engine OAuth issuer must match');
      const app = await buildApp({ engine, publicUrl: issuer, env: { NODE_ENV: 'test' } });
      try {
        expect(
          (await app.inject({ url: '/.well-known/oauth-authorization-server' })).json().issuer,
        ).toBe(issuer);
        expect(
          (await app.inject({ url: '/.well-known/oauth-protected-resource/mcp' })).json().resource,
        ).toBe(`${issuer}/mcp`);
      } finally {
        await app.close();
      }
    } finally {
      await engine.close();
    }
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)('native MCP authorization integration', () => {
  async function fixture(signIn = false) {
    const engine = createEngine({ databaseUrl: process.env.TEST_DATABASE_URL! });
    await engine.initialize();
    const store = new McpOAuthStore(engine.pool, engine.accounts, { issuer });
    const browser = await engine.accounts.identity('https://identity.example', randomUUID());
    const client = await store.registerClient(
      {
        clientName: 'Native hosted connector',
        redirectUris: ['https://client.example/callback'],
      },
      randomUUID(),
    );
    const app = Fastify();
    const hooks = await registerAccounts(app, {
      engine: { accounts: engine.accounts, mcpOAuth: store },
      apiToken: 'installation-operator-fixture',
      publicUrl: issuer,
      env: signIn
        ? {
            NODE_ENV: 'test',
            OIDC_ISSUER: 'https://identity.example',
            OIDC_CLIENT_ID: 'client-fixture',
            OIDC_CLIENT_SECRET: 'server-only-fixture',
            MR_SESSION_SECRET: 'a'.repeat(32),
          }
        : { NODE_ENV: 'test' },
    });
    await registerMcpAuthorization(app, {
      store,
      publicUrl: issuer,
      signInEnabled: hooks.oidcEnabled,
      authenticate: hooks.authenticate,
      authenticateBrowser: hooks.authenticateBrowser,
    });
    app.get('/test/private', async (request) => hooks.authenticate(request));
    const authorization = () =>
      store.beginAuthorization(
        {
          clientId: client.client_id,
          redirectUri: client.redirect_uris[0]!,
          responseType: 'code',
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
          scope: 'read generate',
          state: 'client-state',
          resource: `${issuer}/mcp`,
        },
        randomUUID(),
      );
    return { engine, store, browser, client, app, authorization };
  }

  it('uses cookie identity for consent and accepts public-client token/revoke exchanges across origins', async () => {
    const f = await fixture();
    try {
      const key = await f.engine.accounts.createKey(f.browser.workspaceId, {
        name: 'Agent key',
        scopes: ['read', 'generate'],
      });
      const auth = await f.authorization();
      const onlyBearer = await f.app.inject({
        url: `/oauth/consent?request=${auth.requestId}`,
        headers: { authorization: `Bearer ${key.token}` },
      });
      expect(onlyBearer.statusCode).toBe(401);
      expect(onlyBearer.json().loginUrl).toBeNull();
      const cookie = `og_session=${await f.engine.accounts.createSession(f.browser)}`;
      const view = await f.app.inject({
        url: `/oauth/consent?request=${auth.requestId}`,
        headers: { cookie, authorization: 'Bearer ignored-for-browser-consent' },
      });
      expect(view.statusCode).toBe(200);
      expect(view.json().workspaces).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: f.browser.workspaceId })]),
      );
      const payload = {
        requestId: auth.requestId,
        workspaceId: f.browser.workspaceId,
        scopes: ['read'],
        approve: true,
      };
      expect(
        (
          await f.app.inject({
            method: 'POST',
            url: '/oauth/consent',
            headers: { cookie, origin: 'https://client.example' },
            payload,
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await f.app.inject({
            method: 'POST',
            url: '/oauth/consent',
            headers: { cookie },
            payload,
          })
        ).statusCode,
      ).toBe(403);
      const approved = await f.app.inject({
        method: 'POST',
        url: '/oauth/consent',
        headers: { cookie, origin: issuer },
        payload,
      });
      expect(approved.statusCode).toBe(200);
      const code = new URL(approved.json().redirectTo).searchParams.get('code')!;
      const exchanged = await f.app.inject({
        method: 'POST',
        url: '/oauth/token',
        headers: {
          origin: 'https://client.example',
          'content-type': 'application/x-www-form-urlencoded',
        },
        payload: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: f.client.client_id,
          code,
          redirect_uri: f.client.redirect_uris[0]!,
          code_verifier: verifier,
          resource: `${issuer}/mcp`,
        }).toString(),
      });
      expect(exchanged.statusCode).toBe(200);
      expect(exchanged.headers['access-control-allow-origin']).toBe('*');
      const token = exchanged.json();
      expect(
        (
          await f.app.inject({
            url: '/test/private',
            headers: { authorization: `Bearer ${token.access_token}` },
          })
        ).json(),
      ).toMatchObject({
        workspaceId: f.browser.workspaceId,
        scopes: ['read'],
        keyKind: 'oauth',
      });
      expect(
        (
          await f.app.inject({
            method: 'POST',
            url: '/v1/session',
            payload: { token: token.access_token },
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await f.app.inject({
            method: 'POST',
            url: '/oauth/register',
            headers: { origin: 'https://client.example' },
            payload: {
              client_name: 'Another public client',
              redirect_uris: ['https://another-client.example/callback'],
            },
          })
        ).statusCode,
      ).toBe(201);
      expect(
        (
          await f.app.inject({
            method: 'POST',
            url: '/v1/keys',
            headers: {
              origin: 'https://client.example',
              authorization: `Bearer ${key.token}`,
            },
            payload: { name: 'Forbidden cross-origin mutation', scopes: ['read'] },
          })
        ).statusCode,
      ).toBe(403);
      const revoked = await f.app.inject({
        method: 'POST',
        url: '/oauth/revoke',
        headers: {
          origin: 'https://client.example',
          'content-type': 'application/x-www-form-urlencoded',
        },
        payload: new URLSearchParams({
          client_id: f.client.client_id,
          token: token.refresh_token,
        }).toString(),
      });
      expect(revoked.statusCode).toBe(200);
      expect(
        (
          await f.app.inject({
            url: '/test/private',
            headers: { authorization: `Bearer ${token.access_token}` },
          })
        ).statusCode,
      ).toBe(401);
    } finally {
      await f.app.close();
      await f.engine.close();
    }
  });

  it('resumes only a valid fixed consent path after verified browser sign-in and clears the nonce cookie', async () => {
    const f = await fixture(true);
    try {
      const auth = await f.authorization();
      const login = await f.app.inject({ url: `/oauth/login?request=${auth.requestId}` });
      expect(login.headers.location).toBe(`${issuer}/auth/login`);
      const nonceCookie = cookies(login.headers)[0]!;
      expect(nonceCookie).toContain(auth.requestId);
      expect(String(login.headers['set-cookie'])).toContain('HttpOnly');
      const begin = await continueBrowserLogin(f.app, auth.requestId);
      const oidcCookie = cookies(begin.headers).find((value) => value.startsWith('og_oidc='))!;
      const callback = await f.app.inject({
        url: '/auth/callback?code=fixture&returnTo=https://attacker.example',
        headers: { cookie: `${oidcCookie}; ${nonceCookie}` },
      });
      expect(callback.statusCode).toBe(302);
      expect(callback.headers.location).toBe(`${issuer}/oauth/consent?request=${auth.requestId}`);
      expect(cookies(callback.headers)).toContain('og_mcp_consent=');
      const again = await continueBrowserLogin(f.app);
      const againCookie = cookies(again.headers).find((value) => value.startsWith('og_oidc='))!;
      const invalid = await f.app.inject({
        url: '/auth/callback?code=fixture',
        headers: { cookie: `${againCookie}; og_mcp_consent=https%3A%2F%2Fattacker.example` },
      });
      expect(invalid.statusCode).toBe(401);
      expect(invalid.headers.location).toBeUndefined();
      const unsigned = await f.app.inject({
        url: '/auth/callback?code=fixture',
        headers: { cookie: `og_mcp_consent=${auth.requestId}` },
      });
      expect(unsigned.statusCode).toBe(401);
      expect(cookies(unsigned.headers)).toContain('og_mcp_consent=');
    } finally {
      await f.app.close();
      await f.engine.close();
    }
  });
});
