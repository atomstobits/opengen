import { randomUUID, createHash } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { createEngine, type Principal } from '@media-router/engine';
import {
  McpOAuthStore,
  validateOAuthRedirect,
  matchesRegisteredRedirect,
  intersectOAuthPolicy,
  oauthScopes,
} from '../packages/engine/src/mcp-oauth';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import { registerMcpAuthorization } from '../apps/server/src/mcp-authorization';

const issuer = 'https://opengen.example';
const verifier = 'a'.repeat(43),
  challenge = createHash('sha256').update(verifier).digest('base64url');
describe('MCP OAuth protocol boundaries', () => {
  it('accepts exact public HTTPS, literal loopback and explicit-port localhost callbacks', () => {
    expect(validateOAuthRedirect('https://client.example/callback?application=desktop')).toBe(
      'https://client.example/callback?application=desktop',
    );
    for (const value of [
      'http://127.0.0.1:65432/callback',
      'http://[::1]:65432/callback',
      'http://localhost:8787/callback',
      'http://localhost:65432/oauth/callback?application=desktop',
      'http://localhost:80/callback',
    ])
      expect(validateOAuthRedirect(value)).toBe(value);
    for (const value of [
      'http://client.example/callback',
      'https://user:password@client.example/callback',
      'https://client.example/callback#secret',
      'http://localhost/callback',
      'http://localhost:0/callback',
      'http://localhost:65536/callback',
      'http://localhost.:8787/callback',
      'http://%6cocalhost:8787/callback',
      'http://app.localhost:8787/callback',
      'http://localhost.evil.example:8787/callback',
      'http://192.168.1.1:8787/callback',
      'http://0.0.0.0:8787/callback',
      'http://user:secret@localhost:8787/callback',
      'http://localhost:8787/callback#fragment',
      'http://localhost:8787/callback?code=existing',
      'http://localhost:8787/callback?state=existing',
      'http://localhost:8787/callback?error=existing',
      'file:///tmp/callback',
      'https://127.0.0.1/callback',
      'https://client.example/callback?code=existing',
      'https://client.example/call\nback',
    ])
      expect(() => validateOAuthRedirect(value)).toThrow();
    expect(() => oauthScopes('read keys:write')).toThrow();
  });
  it('allows RFC 8252 §7.3 ephemeral ports only for literal HTTP loopback callbacks with identical host, path and query', () => {
    const registered = [
      'http://127.0.0.1:55413/oauth/callback/token123',
      'http://127.0.0.1:55413?app=desktop',
      'http://127.0.0.1/callback',
      'http://[::1]:55413/callback?app=desktop',
      'http://[::1]:55413?app=desktop',
      'http://localhost:8787/callback',
      'https://client.example:8443/callback',
    ];
    for (const allowed of [
      'http://127.0.0.1:55413/oauth/callback/token123',
      'http://127.0.0.1:59652/oauth/callback/token123',
      'http://127.0.0.1:59652?app=desktop',
      'http://127.0.0.1:59652/?app=desktop',
      'http://127.0.0.1:80/oauth/callback/token123',
      'http://127.0.0.1:65535/callback',
      'http://127.0.0.1/callback',
      'http://[::1]:61000/callback?app=desktop',
      'http://[::1]:61000?app=desktop',
      'http://localhost:8787/callback',
      'https://client.example:8443/callback',
    ]) {
      expect(matchesRegisteredRedirect(registered, allowed), allowed).toBe(true);
    }
    for (const rejected of [
      'http://127.0.0.1:59652/oauth/callback/other',
      'http://127.0.0.1:59652/oauth/callback/token123?extra=1',
      'http://127.0.0.1:59652/oauth/callback/token123?code=injected',
      'http://127.0.0.1:59652/oauth/callback/token123#frag',
      'http://127.0.0.1:59652?app=other',
      'http://127.0.0.1:59652',
      'http://127.0.0.1:59652?',
      'http://127.0.0.1?app=desktop',
      'http://127.0.0.1/oauth/callback/token123',
      'http://127.0.0.1:0/oauth/callback/token123',
      'http://127.0.0.1:05965/oauth/callback/token123',
      'http://127.0.0.1:65536/oauth/callback/token123',
      'http://127.0.0.1:59652/oauth/../oauth/callback/token123',
      'http://[::1]:59652/oauth/callback/token123',
      'http://localhost:59652/oauth/callback/token123',
      'http://[::1]:61000/callback',
      'http://localhost:8788/callback',
      'https://client.example:9443/callback',
      'https://127.0.0.1:59652/oauth/callback/token123',
    ]) {
      expect(matchesRegisteredRedirect(registered, rejected), rejected).toBe(false);
    }
  });
  it('intersects current and original restrictions rather than widening delegated authority', () => {
    expect(
      intersectOAuthPolicy(
        { endpointRegions: ['eu-central-1'], fidelity: 'native', fallback: false },
        { endpointRegions: ['us-east-1'], fidelity: 'any', fallback: true },
      ),
    ).toMatchObject({ endpointRegions: [], fidelity: 'native', fallback: false });
  });
  it('does not offer account sign-in before the identity provider is configured', async () => {
    const app = Fastify();
    const unauthenticated = async (): Promise<Principal> => {
      throw new Error('No session');
    };
    await registerMcpAuthorization(app, {
      publicUrl: issuer,
      signInEnabled: false,
      authenticateBrowser: unauthenticated,
      authenticate: unauthenticated,
    });
    try {
      const response = await app.inject({ url: '/oauth/consent?request=not-authenticated' });
      expect(response.statusCode).toBe(401);
      expect(response.json()).toMatchObject({ error: 'login_required', loginUrl: null });
      expect((await app.inject({ url: '/oauth/login?request=not-authenticated' })).statusCode).toBe(
        503,
      );
      const malformed = await app.inject({
        method: 'POST',
        url: '/oauth/token',
        headers: { 'content-type': 'application/json' },
        payload: '{private-token-do-not-echo',
      });
      expect(malformed.statusCode).toBe(400);
      expect(malformed.json().error).toBe('invalid_request');
      expect(malformed.body).not.toContain('private-token-do-not-echo');
      expect(malformed.headers['cache-control']).toBe('no-store');
      expect(malformed.headers['access-control-allow-origin']).toBe('*');
      for (const discoveryPath of [
        '/.well-known/oauth-authorization-server',
        '/.well-known/oauth-protected-resource',
        '/.well-known/oauth-protected-resource/mcp',
        '/.well-known/oauth-protected-resource/mcp/readonly',
      ]) {
        const getDiscovery = await app.inject({ method: 'GET', url: discoveryPath });
        expect(getDiscovery.statusCode).toBe(200);
        expect(getDiscovery.headers['access-control-allow-origin']).toBe('*');
        const headDiscovery = await app.inject({ method: 'HEAD', url: discoveryPath });
        expect(headDiscovery.statusCode).toBe(200);
        expect(headDiscovery.headers['access-control-allow-origin']).toBe('*');
        const optionsDiscovery = await app.inject({ method: 'OPTIONS', url: discoveryPath });
        expect(optionsDiscovery.statusCode).toBe(204);
        expect(optionsDiscovery.headers['access-control-allow-origin']).toBe('*');
        expect(optionsDiscovery.headers['access-control-allow-methods']).toContain('GET');
      }
      const consentPrompt = await app.inject({
        method: 'GET',
        url: `/oauth/authorize?client_id=c1&redirect_uri=${encodeURIComponent('https://client.example/callback')}&response_type=code&code_challenge=${challenge}&code_challenge_method=S256&prompt=consent&ui_locales=en-US`,
      });
      // Passes authorizationSchema validation (ignoring ui_locales per RFC 6749 §4.1.1) and reaches the unconfigured store boundary (503).
      expect(consentPrompt.statusCode).toBe(503);
      for (const disallowed of [
        'prompt=none',
        'response_mode=fragment',
        'client_secret=forbidden',
        'code_verifier=forbidden',
        'request=jwt',
        'request_uri=https%3A%2F%2Fclient.example%2Freq',
      ]) {
        const rejected = await app.inject({
          method: 'GET',
          url: `/oauth/authorize?client_id=c1&redirect_uri=${encodeURIComponent('https://client.example/callback')}&response_type=code&code_challenge=${challenge}&code_challenge_method=S256&${disallowed}`,
        });
        expect(rejected.statusCode, disallowed).toBe(400);
        expect(rejected.json().error, disallowed).toBe('invalid_request');
      }
    } finally {
      await app.close();
    }
  });
  it('ignores unrecognized RFC 6749 params on token and revoke while rejecting public-client secrets', async () => {
    const app = Fastify();
    const unauthenticated = async (): Promise<Principal> => {
      throw new Error('No session');
    };
    const stubStore = {
      rateLimit: async () => {},
      exchangeCode: async () => ({
        access_token: 'og_mcp_a_stub',
        token_type: 'Bearer',
        expires_in: 3600,
        refresh_token: 'og_mcp_r_stub',
        scope: 'read generate',
        workspace_id: 'ws-stub',
      }),
      revoke: async () => {},
    } as unknown as McpOAuthStore;
    await registerMcpAuthorization(app, {
      store: stubStore,
      publicUrl: issuer,
      signInEnabled: false,
      authenticateBrowser: unauthenticated,
      authenticate: unauthenticated,
    });
    try {
      const tokenExtraParam = await app.inject({
        method: 'POST',
        url: '/oauth/token',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: 'c1',
          code: 'og_code_fixture',
          redirect_uri: 'https://client.example/callback',
          code_verifier: verifier,
          scope: 'read generate',
          client_secret: '',
        }).toString(),
      });
      expect(tokenExtraParam.statusCode).toBe(200);
      const tokenWithSecret = await app.inject({
        method: 'POST',
        url: '/oauth/token',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: 'c1',
          code: 'og_code_fixture',
          redirect_uri: 'https://client.example/callback',
          code_verifier: verifier,
          client_secret: 'not-supported-for-public-clients',
        }).toString(),
      });
      expect(tokenWithSecret.statusCode).toBe(400);
      expect(tokenWithSecret.json().error).toBe('invalid_request');
      const revokeExtraParam = await app.inject({
        method: 'POST',
        url: '/oauth/revoke',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({
          client_id: 'c1',
          token: 'og_mcp_r_stub',
          client_secret: '',
          extra_hint: 'ignored',
        }).toString(),
      });
      expect(revokeExtraParam.statusCode).toBe(200);
      const revokeWithSecret = await app.inject({
        method: 'POST',
        url: '/oauth/revoke',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({
          client_id: 'c1',
          token: 'og_mcp_r_stub',
          client_secret: 'not-supported',
        }).toString(),
      });
      expect(revokeWithSecret.statusCode).toBe(400);
      expect(revokeWithSecret.json().error).toBe('invalid_request');
    } finally {
      await app.close();
    }
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)('durable MCP OAuth authorization', () => {
  async function fixture() {
    const engine = createEngine({ databaseUrl: process.env.TEST_DATABASE_URL! });
    await engine.initialize();
    const store = new McpOAuthStore(engine.pool, engine.accounts, { issuer });
    const subject = randomUUID();
    const browser = await engine.accounts.identity('https://identity.example', subject);
    const other = await engine.accounts.identity('https://identity.example', `other-${subject}`);
    const client = await store.registerClient(
      { clientName: 'Synthetic hosted client', redirectUris: ['https://client.example/callback'] },
      subject,
    );
    return { engine, store, browser, other, client, subject };
  }
  async function consent(
    f: Awaited<ReturnType<typeof fixture>>,
    actor = f.browser,
    workspace = f.browser.workspaceId,
  ) {
    const request = await f.store.beginAuthorization(
      {
        clientId: f.client.client_id,
        redirectUri: f.client.redirect_uris[0]!,
        responseType: 'code',
        codeChallenge: challenge,
        codeChallengeMethod: 'S256',
        resource: f.store.resource,
        state: 'caller-state',
      },
      f.subject,
    );
    const approved = await f.store.approve(request.requestId, actor, workspace, [
      'read',
      'generate',
    ]);
    const url = new URL(approved.redirectTo);
    expect(url.searchParams.get('state')).toBe('caller-state');
    return { request, code: url.searchParams.get('code')! };
  }
  async function exchange(f: Awaited<ReturnType<typeof fixture>>, code: string) {
    return f.store.exchangeCode({
      clientId: f.client.client_id,
      code,
      redirectUri: f.client.redirect_uris[0]!,
      verifier,
      resource: f.store.resource,
    });
  }

  it('binds consent to the paying workspace and enforces redirect, PKCE and resource before issuing tokens', async () => {
    const f = await fixture();
    try {
      const { request, code } = await consent(f);
      expect(await f.store.pendingAuthorization(request.requestId)).toBe(false);
      await expect(
        f.store.exchangeCode({
          clientId: f.client.client_id,
          code,
          redirectUri: 'https://other.example/callback',
          verifier,
        }),
      ).rejects.toMatchObject({ code: 'invalid_grant' });
      await expect(
        f.store.exchangeCode({
          clientId: f.client.client_id,
          code,
          redirectUri: f.client.redirect_uris[0]!,
          verifier: 'b'.repeat(43),
        }),
      ).rejects.toMatchObject({ code: 'invalid_grant' });
      await expect(
        f.store.exchangeCode({
          clientId: f.client.client_id,
          code,
          redirectUri: f.client.redirect_uris[0]!,
          verifier,
          resource: 'https://other.example/mcp',
        }),
      ).rejects.toMatchObject({ code: 'invalid_target' });
      const tokens = await exchange(f, code);
      expect(await f.store.authenticate(tokens.access_token)).toMatchObject({
        workspaceId: f.browser.workspaceId,
        scopes: ['read', 'generate'],
        keyKind: 'oauth',
      });
      expect(
        await new McpOAuthStore(f.engine.pool, f.engine.accounts, {
          issuer: 'https://other-opengen.example',
        }).authenticate(tokens.access_token),
      ).toBeNull();
      const stored = JSON.stringify(
        (
          await f.engine.pool.query(
            'SELECT * FROM mr_mcp_oauth_access WHERE grant_id IN (SELECT id FROM mr_mcp_oauth_grants WHERE workspace_id=$1)',
            [f.browser.workspaceId],
          )
        ).rows,
      );
      expect(stored).not.toContain(tokens.access_token);
      await expect(exchange(f, code)).rejects.toMatchObject({ code: 'invalid_grant' });
      expect(await f.store.authenticate(tokens.access_token)).toBeNull();
    } finally {
      await f.engine.close();
    }
  });
  it('keeps localhost callbacks exact across registration, authorization and token exchange', async () => {
    const f = await fixture();
    try {
      const redirectUri = 'http://localhost:8787/callback';
      const client = await f.store.registerClient(
        {
          clientName: 'Synthetic native client',
          redirectUris: [redirectUri, 'https://www.cursor.com/agents/mcp/oauth/callback'],
        },
        f.subject,
      );
      const local = { ...f, client };
      for (const alternative of [
        'http://localhost:8788/callback',
        'http://localhost:8787/other-path',
        'http://localhost:8787/callback?application=desktop',
        'http://127.0.0.1:8787/callback',
      ]) {
        await expect(
          f.store.beginAuthorization(
            {
              clientId: client.client_id,
              redirectUri: alternative,
              responseType: 'code',
              codeChallenge: challenge,
              codeChallengeMethod: 'S256',
              resource: f.store.resource,
            },
            f.subject,
          ),
        ).rejects.toMatchObject({ code: 'invalid_request' });
      }
      const { code } = await consent(local);
      await expect(
        f.store.exchangeCode({
          clientId: client.client_id,
          code,
          redirectUri: 'http://localhost:8788/callback',
          verifier,
          resource: f.store.resource,
        }),
      ).rejects.toMatchObject({ code: 'invalid_grant' });
      await expect(
        f.store.exchangeCode({
          clientId: client.client_id,
          code,
          redirectUri,
          verifier: 'b'.repeat(43),
          resource: f.store.resource,
        }),
      ).rejects.toMatchObject({ code: 'invalid_grant' });
      await expect(
        f.store.exchangeCode({
          clientId: client.client_id,
          code,
          redirectUri,
          verifier,
          resource: 'https://other.example/mcp',
        }),
      ).rejects.toMatchObject({ code: 'invalid_target' });
      const tokens = await exchange(local, code);
      expect(await f.store.authenticate(tokens.access_token)).toMatchObject({
        workspaceId: f.browser.workspaceId,
        keyKind: 'oauth',
      });
    } finally {
      await f.engine.close();
    }
  });
  it('permits ephemeral loopback IP ports at authorize while keeping token exchange bound to the exact requested port', async () => {
    const f = await fixture();
    try {
      const registeredUri = 'http://127.0.0.1:55413/oauth/callback/muse-token';
      const ephemeralUri = 'http://127.0.0.1:59652/oauth/callback/muse-token';
      const client = await f.store.registerClient(
        {
          clientName: 'Synthetic loopback native client',
          redirectUris: [registeredUri],
        },
        f.subject,
      );
      for (const bad of [
        'http://127.0.0.1:59652/oauth/callback/other',
        'http://[::1]:59652/oauth/callback/muse-token',
        'http://localhost:59652/oauth/callback/muse-token',
      ]) {
        await expect(
          f.store.beginAuthorization(
            {
              clientId: client.client_id,
              redirectUri: bad,
              responseType: 'code',
              codeChallenge: challenge,
              codeChallengeMethod: 'S256',
              resource: f.store.resource,
            },
            f.subject,
          ),
        ).rejects.toMatchObject({ code: 'invalid_request' });
      }
      const request = await f.store.beginAuthorization(
        {
          clientId: client.client_id,
          redirectUri: ephemeralUri,
          responseType: 'code',
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
          resource: f.store.resource,
          state: 'ephemeral-state',
        },
        f.subject,
      );
      const approved = await f.store.approve(request.requestId, f.browser, f.browser.workspaceId, [
        'read',
        'generate',
      ]);
      const redirected = new URL(approved.redirectTo);
      expect(redirected.origin).toBe('http://127.0.0.1:59652');
      expect(redirected.pathname).toBe('/oauth/callback/muse-token');
      const code = redirected.searchParams.get('code')!;
      // Token exchange must still bind to the exact requested port (59652), not the registered port (55413).
      await expect(
        f.store.exchangeCode({
          clientId: client.client_id,
          code,
          redirectUri: registeredUri,
          verifier,
          resource: f.store.resource,
        }),
      ).rejects.toMatchObject({ code: 'invalid_grant' });
      const tokens = await f.store.exchangeCode({
        clientId: client.client_id,
        code,
        redirectUri: ephemeralUri,
        verifier,
        resource: f.store.resource,
      });
      expect(await f.store.authenticate(tokens.access_token)).toMatchObject({
        workspaceId: f.browser.workspaceId,
        keyKind: 'oauth',
      });
    } finally {
      await f.engine.close();
    }
  });
  it('rotates refresh tokens, narrows scopes and revokes the family on replay', async () => {
    const f = await fixture();
    try {
      const first = await exchange(f, (await consent(f)).code);
      const second = await f.store.refresh({
        clientId: f.client.client_id,
        refreshToken: first.refresh_token,
        scope: 'read',
      });
      expect(second.refresh_token).not.toBe(first.refresh_token);
      expect((await f.store.authenticate(second.access_token))?.scopes).toEqual(['read']);
      await expect(
        f.store.refresh({
          clientId: f.client.client_id,
          refreshToken: second.refresh_token,
          scope: 'read generate',
        }),
      ).rejects.toMatchObject({ code: 'invalid_scope' });
      await expect(
        f.store.refresh({ clientId: f.client.client_id, refreshToken: first.refresh_token }),
      ).rejects.toMatchObject({ code: 'invalid_grant' });
      expect(await f.store.authenticate(second.access_token)).toBeNull();
    } finally {
      await f.engine.close();
    }
  });
  it('keeps fixed-key sessions in one workspace and retains both original and current policy limits', async () => {
    const f = await fixture();
    try {
      const policy = await f.engine.accounts.savePolicy(f.browser.workspaceId, {
        name: 'EU',
        policy: { endpointRegions: ['eu-central-1'] },
        maxCostMicros: 500,
      });
      const key = await f.engine.accounts.createKey(f.browser.workspaceId, {
        name: 'CLI',
        scopes: ['read', 'generate'],
        policyId: policy.id,
      });
      const actor = (await f.engine.accounts.authenticate(key.token))!;
      await expect(consent(f, actor, f.other.workspaceId)).rejects.toMatchObject({
        code: 'access_denied',
      });
      const tokens = await exchange(f, (await consent(f, actor, actor.workspaceId)).code);
      await f.engine.pool.query(
        'UPDATE mr_policies SET policy=$2,max_cost_micros=1000 WHERE id=$1',
        [policy.id, JSON.stringify({ endpointRegions: ['eu-central-1', 'us-east-1'] })],
      );
      expect(await f.store.authenticate(tokens.access_token)).toMatchObject({
        workspaceId: actor.workspaceId,
        policy: { endpointRegions: ['eu-central-1'] },
        maxCostMicros: 500,
      });
      await f.engine.accounts.revokeKey(actor.workspaceId, key.id);
      expect(await f.store.authenticate(tokens.access_token)).toBeNull();
    } finally {
      await f.engine.close();
    }
  });
  it('keeps browser grants independent of ephemeral browser-key expiry and refuses bootstrap delegation', async () => {
    const f = await fixture();
    try {
      await expect(
        f.store.consentView(
          (
            await f.store.beginAuthorization(
              {
                clientId: f.client.client_id,
                redirectUri: f.client.redirect_uris[0]!,
                responseType: 'code',
                codeChallenge: challenge,
                codeChallengeMethod: 'S256',
              },
              f.subject,
            )
          ).requestId,
          { workspaceId: f.browser.workspaceId, scopes: ['read', 'generate'], bootstrap: true },
        ),
      ).rejects.toMatchObject({ code: 'access_denied' });
      const tokens = await exchange(f, (await consent(f)).code);
      await f.engine.pool.query(
        "UPDATE mr_api_keys SET expires_at=now()-interval '1 minute' WHERE id=$1",
        [f.browser.keyId],
      );
      expect(await f.store.authenticate(tokens.access_token)).toMatchObject({
        workspaceId: f.browser.workspaceId,
      });
      await f.store.revoke(f.client.client_id, tokens.refresh_token);
      expect(await f.store.authenticate(tokens.access_token)).toBeNull();
    } finally {
      await f.engine.close();
    }
  });
  it('uses standard protocol forms and explicit browser consent rather than bearer-only authorization', async () => {
    const f = await fixture();
    const app = Fastify();
    await app.register(cookie);
    await registerMcpAuthorization(app, {
      store: f.store,
      publicUrl: issuer,
      authenticateBrowser: async () => f.browser,
      authenticate: async () => f.browser,
    });
    try {
      expect(
        (await app.inject({ url: '/.well-known/oauth-authorization-server' })).json(),
      ).toMatchObject({
        issuer,
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
      });
      const auth = await f.store.beginAuthorization(
        {
          clientId: f.client.client_id,
          redirectUri: f.client.redirect_uris[0]!,
          responseType: 'code',
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
        },
        f.subject,
      );
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/oauth/consent',
            headers: { origin: 'https://attacker.example' },
            payload: {
              requestId: auth.requestId,
              workspaceId: f.browser.workspaceId,
              scopes: ['read'],
              approve: true,
            },
          })
        ).statusCode,
      ).toBe(403);
      const approval = await app.inject({
        method: 'POST',
        url: '/oauth/consent',
        headers: { origin: issuer },
        payload: {
          requestId: auth.requestId,
          workspaceId: f.browser.workspaceId,
          scopes: ['read'],
          approve: true,
        },
      });
      const code = new URL(approval.json().redirectTo).searchParams.get('code')!;
      const response = await app.inject({
        method: 'POST',
        url: '/oauth/token',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: f.client.client_id,
          code,
          redirect_uri: f.client.redirect_uris[0]!,
          code_verifier: verifier,
        }).toString(),
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().scope).toBe('read');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['access-control-allow-origin']).toBe('*');
    } finally {
      await app.close();
      await f.engine.close();
    }
  });
});
