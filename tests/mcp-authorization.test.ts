import { randomUUID, createHash } from 'node:crypto';
import { Writable } from 'node:stream';
import { describe, it, expect } from 'vitest';
import { createEngine, McpOAuthError, type Principal } from '@media-router/engine';
import {
  McpOAuthStore,
  mcpEndedRequestRetentionDays,
  validateOAuthRedirect,
  matchesRegisteredRedirect,
  intersectOAuthPolicy,
  oauthScopes,
} from '../packages/engine/src/mcp-oauth';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import { registerMcpAuthorization } from '../apps/server/src/mcp-authorization';
import { CLIENT_IP_PROOF_HEADER, createClientIpProof } from '../apps/server/src/client-ip';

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
  it('accepts the sign-in callback every assistant on the connect page documents', () => {
    const callbacks = {
      Claude: 'https://claude.ai/api/mcp/auth_callback',
      'Cursor on the web': 'https://www.cursor.com/agents/mcp/oauth/callback',
      'Cursor desktop': 'http://localhost:8787/callback',
      'VS Code': 'https://vscode.dev/redirect',
      'VS Code Insiders': 'https://insiders.vscode.dev/redirect',
      'VS Code local': 'http://127.0.0.1:33418/',
      'Google Antigravity': 'https://antigravity.google/oauth-callback',
      'Codex, Goose, Zed and LM Studio': 'http://127.0.0.1:59158/callback',
      'Claude Code': 'http://localhost:59158/callback',
      'Gemini CLI': 'http://localhost:59158/oauth/callback',
      OpenClaw: 'http://127.0.0.1:18789/oauth/mcp/callback',
    };
    for (const [assistant, uri] of Object.entries(callbacks))
      expect(matchesRegisteredRedirect([validateOAuthRedirect(uri)], uri), assistant).toBe(true);
  });
  it('registers an assistant that also asks for sign-in methods we do not offer', async () => {
    const app = Fastify();
    const refuse = async (): Promise<Principal> => {
      throw new Error('No session');
    };
    await registerMcpAuthorization(app, {
      store: {
        registerClient: async (input: { clientName?: string; redirectUris: string[] }) => ({
          client_id: 'cid-1',
          client_name: input.clientName,
          redirect_uris: input.redirectUris,
          token_endpoint_auth_method: 'none',
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
        }),
      } as unknown as McpOAuthStore,
      publicUrl: issuer,
      signInEnabled: false,
      authenticateBrowser: refuse,
      authenticate: refuse,
    });
    const register = (metadata: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: '/oauth/register',
        payload: { redirect_uris: ['http://127.0.0.1:59158/callback'], ...metadata },
      });
    try {
      // RFC 7591 section 2 lets a server replace what a client asks for, and the reply says what it
      // got. Refusing the whole request only stops the assistant from connecting.
      const extra = await register({
        grant_types: [
          'authorization_code',
          'refresh_token',
          'urn:ietf:params:oauth:grant-type:device_code',
          'client_credentials',
        ],
        response_types: ['code', 'none'],
      });
      expect(extra.statusCode).toBe(201);
      expect(extra.json()).toMatchObject({
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      });
      for (const accepted of [{}, { grant_types: [] }, { grant_types: ['refresh_token'] }])
        expect((await register(accepted)).statusCode, JSON.stringify(accepted)).toBe(201);
      for (const [metadata, field] of [
        [{ grant_types: ['client_credentials'] }, 'grant_types'],
        [{ response_types: ['token'] }, 'response_types'],
        [{ token_endpoint_auth_method: 'client_secret_basic' }, 'token_endpoint_auth_method'],
      ] as const) {
        const refused = await register(metadata);
        expect(refused.statusCode, JSON.stringify(metadata)).toBe(400);
        expect(refused.json().error).toBe('invalid_client_metadata');
        expect(refused.json().error_description).toContain(field);
      }
    } finally {
      await app.close();
    }
  });
  it('logs structured non-PII oauth_register_rejected diagnostics across schema, redirect URI, and malformed-body failures', async () => {
    const rawLines: string[] = [];
    const stream = new Writable({
      write(chunk, _encoding, callback) {
        rawLines.push(chunk.toString());
        callback();
      },
    });
    const app = Fastify({ logger: { stream } });
    const refuse = async (): Promise<Principal> => {
      throw new Error('No session');
    };
    await registerMcpAuthorization(app, {
      store: {
        registerClient: async (input: { redirectUris: string[] }) => {
          for (const uri of input.redirectUris) validateOAuthRedirect(uri);
          throw new McpOAuthError('invalid_redirect_uri', 'Unexpected valid redirect', 400);
        },
      } as unknown as McpOAuthStore,
      publicUrl: issuer,
      signInEnabled: false,
      authenticateBrowser: refuse,
      authenticate: refuse,
    });
    try {
      // 1. Unsupported token_endpoint_auth_method
      const badAuth = await app.inject({
        method: 'POST',
        url: '/oauth/register',
        payload: {
          client_name: 'SecretUserAgent-123',
          redirect_uris: ['https://secret-tenant.example/cb?tok=alpha'],
          token_endpoint_auth_method: 'client_secret_basic',
        },
      });
      expect(badAuth.statusCode).toBe(400);

      // 2. Unsupported grant_types
      const badGrant = await app.inject({
        method: 'POST',
        url: '/oauth/register',
        payload: {
          redirect_uris: ['http://127.0.0.1:59158/callback'],
          grant_types: ['client_credentials'],
        },
      });
      expect(badGrant.statusCode).toBe(400);

      // 3. Unsupported response_types
      const badResponse = await app.inject({
        method: 'POST',
        url: '/oauth/register',
        payload: {
          redirect_uris: ['http://127.0.0.1:59158/callback'],
          response_types: ['token'],
        },
      });
      expect(badResponse.statusCode).toBe(400);

      // 4. Custom non-HTTPS/loopback redirect scheme rejected by store().registerClient()
      const badRedirect = await app.inject({
        method: 'POST',
        url: '/oauth/register',
        payload: {
          client_name: 'SecretDesktopApp',
          redirect_uris: ['cursor://secret-host.internal/callback?tok=omega'],
        },
      });
      expect(badRedirect.statusCode).toBe(400);
      expect(badRedirect.json().error).toBe('invalid_redirect_uri');

      // 5. Malformed JSON body handled by protocolBody.errorHandler
      const badBody = await app.inject({
        method: 'POST',
        url: '/oauth/register',
        headers: { 'content-type': 'application/json' },
        payload: '{"client_name":"SecretMalformed"',
      });
      expect(badBody.statusCode).toBe(400);
      expect(badBody.json().error).toBe('invalid_request');

      // 6. Repeated form-urlencoded parameter rejected by parser with McpOAuthError
      const repeatedForm = await app.inject({
        method: 'POST',
        url: '/oauth/register',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload:
          'redirect_uris=https://secret-a.example/cb&redirect_uris=https://secret-b.example/cb',
      });
      expect(repeatedForm.statusCode).toBe(400);
      expect(repeatedForm.json()).toEqual({
        error: 'invalid_request',
        error_description: 'Repeated OAuth parameters are not supported.',
      });

      // 7. Secret-shaped arbitrary strings in auth method, grant_types, response_types, and custom URI scheme normalize to allowlist buckets
      const secretAuth = await app.inject({
        method: 'POST',
        url: '/oauth/register',
        payload: {
          redirect_uris: ['secret-scheme://private.internal/cb'],
          token_endpoint_auth_method: 'sk_live_secret123',
        },
      });
      expect(secretAuth.statusCode).toBe(400);

      const secretGrant = await app.inject({
        method: 'POST',
        url: '/oauth/register',
        payload: {
          redirect_uris: ['http://127.0.0.1:59158/callback'],
          grant_types: ['https://private-tenant.example/grant'],
        },
      });
      expect(secretGrant.statusCode).toBe(400);

      const secretResponse = await app.inject({
        method: 'POST',
        url: '/oauth/register',
        payload: {
          redirect_uris: ['http://127.0.0.1:59158/callback'],
          response_types: ['sk_live_resp_secret'],
        },
      });
      expect(secretResponse.statusCode).toBe(400);

      const joined = rawLines.join('');
      const records = joined
        .split('\n')
        .filter((line) => line.trim().length > 0)
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .filter((entry) => entry.event === 'oauth_register_rejected');

      expect(records).toHaveLength(9);
      expect(records).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            event: 'oauth_register_rejected',
            route: '/oauth/register',
            statusCode: 400,
            errorCode: 'invalid_client_metadata',
            rejectedField: 'token_endpoint_auth_method',
            offeredAuthMethod: 'client_secret_basic',
            redirectUriCount: 1,
            redirectSchemes: ['https'],
          }),
          expect.objectContaining({
            event: 'oauth_register_rejected',
            route: '/oauth/register',
            statusCode: 400,
            errorCode: 'invalid_client_metadata',
            rejectedField: 'grant_types',
            offeredGrantTypes: ['client_credentials'],
            redirectUriCount: 1,
            redirectSchemes: ['http'],
          }),
          expect.objectContaining({
            event: 'oauth_register_rejected',
            route: '/oauth/register',
            statusCode: 400,
            errorCode: 'invalid_client_metadata',
            rejectedField: 'response_types',
            offeredResponseTypes: ['token'],
            redirectUriCount: 1,
            redirectSchemes: ['http'],
          }),
          expect.objectContaining({
            event: 'oauth_register_rejected',
            route: '/oauth/register',
            statusCode: 400,
            errorCode: 'invalid_redirect_uri',
            rejectedField: 'redirect_uris',
            redirectUriCount: 1,
            redirectSchemes: ['cursor'],
          }),
          expect.objectContaining({
            event: 'oauth_register_rejected',
            route: '/oauth/register',
            statusCode: 400,
            errorCode: 'invalid_request',
            rejectedField: 'body',
          }),
          expect.objectContaining({
            event: 'oauth_register_rejected',
            route: '/oauth/register',
            statusCode: 400,
            errorCode: 'invalid_client_metadata',
            rejectedField: 'token_endpoint_auth_method',
            offeredAuthMethod: 'other',
            redirectUriCount: 1,
            redirectSchemes: ['custom'],
          }),
          expect.objectContaining({
            event: 'oauth_register_rejected',
            route: '/oauth/register',
            statusCode: 400,
            errorCode: 'invalid_client_metadata',
            rejectedField: 'grant_types',
            offeredGrantTypes: ['other'],
            redirectUriCount: 1,
            redirectSchemes: ['http'],
          }),
          expect.objectContaining({
            event: 'oauth_register_rejected',
            route: '/oauth/register',
            statusCode: 400,
            errorCode: 'invalid_client_metadata',
            rejectedField: 'response_types',
            offeredResponseTypes: ['other'],
            redirectUriCount: 1,
            redirectSchemes: ['http'],
          }),
        ]),
      );

      // Both malformed JSON and repeated form-urlencoded parser errors log invalid_request/body
      expect(
        records.filter(
          (entry) => entry.errorCode === 'invalid_request' && entry.rejectedField === 'body',
        ),
      ).toHaveLength(2);

      // Zero PII, client names, redirect hosts, custom schemes, secret-shaped strings, or query tokens ever logged
      expect(joined).not.toContain('SecretUserAgent-123');
      expect(joined).not.toContain('SecretDesktopApp');
      expect(joined).not.toContain('SecretMalformed');
      expect(joined).not.toContain('secret-tenant.example');
      expect(joined).not.toContain('secret-host.internal');
      expect(joined).not.toContain('secret-a.example');
      expect(joined).not.toContain('secret-b.example');
      expect(joined).not.toContain('secret-scheme');
      expect(joined).not.toContain('sk_live_secret123');
      expect(joined).not.toContain('private-tenant.example');
      expect(joined).not.toContain('sk_live_resp_secret');
      expect(joined).not.toContain('tok=alpha');
      expect(joined).not.toContain('tok=omega');
    } finally {
      await app.close();
    }
  });
  it('limits OAuth callers by the address the website signed, and never by one a caller claims', async () => {
    const secret = 'p'.repeat(40);
    const proxyAddress = '10.0.0.8';
    const seen: string[] = [];
    const app = Fastify();
    const refuse = async (): Promise<Principal> => {
      throw new Error('No session');
    };
    await registerMcpAuthorization(app, {
      store: {
        registerClient: async (_input: unknown, requester: string) => {
          seen.push(requester);
          return { client_id: 'cid-1' };
        },
        beginAuthorization: async (_input: unknown, requester: string) => {
          seen.push(requester);
          return { requestId: 'og_req_x', consentUrl: `${issuer}/oauth/consent` };
        },
        rateLimit: async (action: string, requester: string) => {
          if (requester !== 'installation') seen.push(requester);
        },
        exchangeCode: async () => ({}),
        revoke: async () => undefined,
      } as unknown as McpOAuthStore,
      publicUrl: issuer,
      signInEnabled: false,
      env: { OPENGEN_PROXY_CLIENT_SECRET: secret },
      authenticateBrowser: refuse,
      authenticate: refuse,
    });
    const requests = [
      {
        method: 'POST',
        path: '/oauth/register',
        payload: { redirect_uris: ['https://client.example/callback'] },
      },
      {
        method: 'GET',
        path: '/oauth/authorize',
        query: {
          client_id: 'cid-1',
          redirect_uri: 'https://client.example/callback',
          response_type: 'code',
          code_challenge: challenge,
          code_challenge_method: 'S256',
        },
      },
      {
        method: 'POST',
        path: '/oauth/token',
        payload: {
          grant_type: 'authorization_code',
          client_id: 'cid-1',
          code: 'code',
          redirect_uri: 'https://client.example/callback',
          code_verifier: verifier,
        },
      },
      { method: 'POST', path: '/oauth/revoke', payload: { client_id: 'cid-1', token: 'token' } },
    ] as const;
    const sign = (
      method: string,
      pathname: string,
      change: Partial<Parameters<typeof createClientIpProof>[0]> = {},
    ) => createClientIpProof({ secret, ip: '198.51.100.77', method, pathname, ...change })!;
    try {
      for (const request of requests) {
        const limitedBy = async (headers: Record<string, string>) => {
          seen.length = 0;
          const response = await app.inject({
            method: request.method,
            url: request.path,
            remoteAddress: proxyAddress,
            headers,
            ...('payload' in request ? { payload: request.payload } : {}),
            ...('query' in request ? { query: request.query } : {}),
          });
          expect(response.statusCode, request.path).toBeLessThan(400);
          expect(seen, request.path).toHaveLength(1);
          return seen[0];
        };
        const { method, path } = request;
        expect(await limitedBy({ [CLIENT_IP_PROOF_HEADER]: sign(method, path) }), path).toBe(
          '198.51.100.77',
        );
        for (const [claim, headers] of Object.entries({
          'no proof': {},
          'unsigned address headers': {
            'x-forwarded-for': '203.0.113.99',
            'x-real-ip': '203.0.113.99',
            'x-vercel-forwarded-for': '203.0.113.99',
          },
          'a proof signed with another secret': {
            [CLIENT_IP_PROOF_HEADER]: sign(method, path, { secret: 'x'.repeat(40) }),
          },
          'a proof for another path': { [CLIENT_IP_PROOF_HEADER]: sign(method, '/auth/login') },
          'an old proof': {
            [CLIENT_IP_PROOF_HEADER]: sign(method, path, { nowMs: Date.now() - 120_000 }),
          },
          'a proof whose address was swapped': {
            [CLIENT_IP_PROOF_HEADER]: sign(method, path).replace(
              Buffer.from('198.51.100.77').toString('base64url'),
              Buffer.from('203.0.113.99').toString('base64url'),
            ),
          },
        }))
          expect(await limitedBy(headers), `${path} with ${claim}`).toBe(proxyAddress);
      }
    } finally {
      await app.close();
    }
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
  async function fixture(timezone = 'UTC') {
    const url = new URL(process.env.TEST_DATABASE_URL!);
    const options = url.searchParams.get('options') ?? '';
    url.searchParams.set('options', `${options} -c TimeZone=${timezone}`.trim());
    const engine = createEngine({ databaseUrl: url.href });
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

  it('says which assistant a request belongs to, also after it was approved or refused', async () => {
    const f = await fixture();
    try {
      const start = async (clientName: string) => {
        const redirectUri = 'http://127.0.0.1:59158/callback';
        const { client_id: clientId } = await f.store.registerClient(
          { clientName, redirectUris: [redirectUri] },
          f.subject,
        );
        return f.store.beginAuthorization(
          {
            clientId,
            redirectUri,
            responseType: 'code',
            codeChallenge: challenge,
            codeChallengeMethod: 'S256',
          },
          f.subject,
        );
      };
      const approved = await start('Claude Code (opengen)');
      const refused = await start('Alice Smith’s helper');
      expect([approved.assistant, refused.assistant]).toEqual(['claude_code', 'other']);
      for (const [request, approve] of [
        [approved, true],
        [refused, false],
      ] as const)
        await f.store.approve(
          request.requestId,
          f.browser,
          f.browser.workspaceId,
          ['read'],
          approve,
        );
      expect(await f.store.authorizationAssistant(approved.requestId)).toBe('claude_code');
      expect(await f.store.authorizationAssistant(refused.requestId)).toBe('other');
      for (const unknown of [`og_req_${'z'.repeat(43)}`, 'og_req_short', "' OR 1=1", ''])
        expect(await f.store.authorizationAssistant(unknown), unknown).toBeNull();
    } finally {
      await f.engine.close();
    }
  });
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
      // Once the short rotation grace window expires, replaying the rotated token revokes the family.
      await f.engine.pool.query(
        "UPDATE mr_mcp_oauth_refresh SET grace_until=now()-interval '1 second' WHERE grace_until IS NOT NULL",
      );
      await expect(
        f.store.refresh({ clientId: f.client.client_id, refreshToken: first.refresh_token }),
      ).rejects.toMatchObject({ code: 'invalid_grant' });
      expect(await f.store.authenticate(second.access_token)).toBeNull();
    } finally {
      await f.engine.close();
    }
  });
  it('replays the replacement tokens for concurrent or retried refresh within the rotation grace window and revokes after grace or successor use', async () => {
    const f = await fixture();
    try {
      const first = await exchange(f, (await consent(f)).code);

      // Concurrent refreshes presenting the exact same token succeed with the identical replacement pair.
      const [a, b, c] = await Promise.all([
        f.store.refresh({ clientId: f.client.client_id, refreshToken: first.refresh_token }),
        f.store.refresh({ clientId: f.client.client_id, refreshToken: first.refresh_token }),
        f.store.refresh({ clientId: f.client.client_id, refreshToken: first.refresh_token }),
      ]);
      expect(b.access_token).toBe(a.access_token);
      expect(b.refresh_token).toBe(a.refresh_token);
      expect(c.access_token).toBe(a.access_token);
      expect(c.refresh_token).toBe(a.refresh_token);
      expect(a.refresh_token).not.toBe(first.refresh_token);
      expect(await f.store.authenticate(a.access_token)).not.toBeNull();

      // Database never stores plaintext replacement tokens in grace_ciphertext.
      const refreshRows = (
        await f.engine.pool.query<{ grace_ciphertext: string | null }>(
          'SELECT grace_ciphertext FROM mr_mcp_oauth_refresh WHERE grace_ciphertext IS NOT NULL',
        )
      ).rows;
      expect(refreshRows).toHaveLength(1);
      expect(refreshRows[0]!.grace_ciphertext).not.toContain(a.access_token);
      expect(refreshRows[0]!.grace_ciphertext).not.toContain(a.refresh_token);

      // Requesting a mismatched resource or narrower scope during grace rejects without revoking the grant.
      await expect(
        f.store.refresh({
          clientId: f.client.client_id,
          refreshToken: first.refresh_token,
          resource: f.store.readonlyResource,
        }),
      ).rejects.toMatchObject({ code: 'invalid_target' });
      await expect(
        f.store.refresh({
          clientId: f.client.client_id,
          refreshToken: first.refresh_token,
          scope: 'read',
        }),
      ).rejects.toMatchObject({ code: 'invalid_scope' });
      expect(await f.store.authenticate(a.access_token)).not.toBeNull();

      // Sequential retry inside grace still returns the same pair and triggers onGraceReplay.
      let replayed = false;
      const retry = await f.store.refresh({
        clientId: f.client.client_id,
        refreshToken: first.refresh_token,
        onGraceReplay: () => {
          replayed = true;
        },
      });
      expect(replayed).toBe(true);
      expect(retry.access_token).toBe(a.access_token);
      expect(retry.refresh_token).toBe(a.refresh_token);

      // As soon as the successor rotates (a -> next), the prior token's grace window ends immediately
      // and replaying first.refresh_token revokes the entire grant family.
      const next = await f.store.refresh({
        clientId: f.client.client_id,
        refreshToken: a.refresh_token,
      });
      expect(await f.store.authenticate(next.access_token)).not.toBeNull();
      await expect(
        f.store.refresh({ clientId: f.client.client_id, refreshToken: first.refresh_token }),
      ).rejects.toMatchObject({ code: 'invalid_grant' });
      expect(await f.store.authenticate(next.access_token)).toBeNull();
      await expect(
        f.store.refresh({ clientId: f.client.client_id, refreshToken: next.refresh_token }),
      ).rejects.toMatchObject({ code: 'invalid_grant' });
      // Grace ciphertexts are wiped once the grant is revoked.
      const remainingGrace = (
        await f.engine.pool.query(
          'SELECT count(*) AS count FROM mr_mcp_oauth_refresh WHERE grace_ciphertext IS NOT NULL',
        )
      ).rows[0]!.count;
      expect(Number(remainingGrace)).toBe(0);
    } finally {
      await f.engine.close();
    }
  });
  it('stops serving the grace replay immediately when a grant is revoked', async () => {
    const f = await fixture();
    try {
      const first = await exchange(f, (await consent(f)).code);
      const second = await f.store.refresh({
        clientId: f.client.client_id,
        refreshToken: first.refresh_token,
      });
      await f.store.revoke(f.client.client_id, second.refresh_token);
      await expect(
        f.store.refresh({ clientId: f.client.client_id, refreshToken: first.refresh_token }),
      ).rejects.toMatchObject({ code: 'invalid_grant' });
      const remainingGrace = (
        await f.engine.pool.query(
          'SELECT count(*) AS count FROM mr_mcp_oauth_refresh WHERE grace_ciphertext IS NOT NULL',
        )
      ).rows[0]!.count;
      expect(Number(remainingGrace)).toBe(0);
    } finally {
      await f.engine.close();
    }
  });
  it('logs structured non-PII oauth_token_rejected and oauth_refresh_grace_replayed diagnostics on POST /oauth/token', async () => {
    const f = await fixture();
    const rawLines: string[] = [];
    const stream = new Writable({
      write(chunk, _encoding, callback) {
        rawLines.push(chunk.toString());
        callback();
      },
    });
    const app = Fastify({ logger: { stream } });
    const refuse = async (): Promise<Principal> => {
      throw new Error('No session');
    };
    await registerMcpAuthorization(app, {
      store: f.store,
      publicUrl: issuer,
      signInEnabled: false,
      authenticateBrowser: refuse,
      authenticate: refuse,
    });
    try {
      const first = await exchange(f, (await consent(f)).code);
      const rotated = await app.inject({
        method: 'POST',
        url: '/oauth/token',
        payload: {
          grant_type: 'refresh_token',
          client_id: f.client.client_id,
          refresh_token: first.refresh_token,
        },
      });
      expect(rotated.statusCode).toBe(200);
      const replayed = await app.inject({
        method: 'POST',
        url: '/oauth/token',
        payload: {
          grant_type: 'refresh_token',
          client_id: f.client.client_id,
          refresh_token: first.refresh_token,
        },
      });
      expect(replayed.statusCode).toBe(200);
      expect(replayed.json()).toMatchObject({
        access_token: rotated.json().access_token,
        refresh_token: rotated.json().refresh_token,
      });

      const badFormat = await app.inject({
        method: 'POST',
        url: '/oauth/token',
        payload: {
          grant_type: 'refresh_token',
          client_id: f.client.client_id,
          refresh_token: 'og_mcp_r_secret_bad_token_value',
        },
      });
      expect(badFormat.statusCode).toBe(400);

      const badSchema = await app.inject({
        method: 'POST',
        url: '/oauth/token',
        payload: {
          grant_type: 'client_credentials',
          client_id: f.client.client_id,
        },
      });
      expect(badSchema.statusCode).toBe(400);

      const allLogs = rawLines.join('\n');
      expect(allLogs).not.toContain(first.access_token);
      expect(allLogs).not.toContain(rotated.json().access_token);
      expect(allLogs).not.toContain(first.refresh_token);
      expect(allLogs).not.toContain(rotated.json().refresh_token);
      expect(allLogs).not.toContain('og_mcp_r_secret_bad_token_value');
      expect(allLogs).not.toContain(f.client.client_id);

      const entries = rawLines
        .map((line) => {
          try {
            return JSON.parse(line) as Record<string, unknown>;
          } catch {
            return null;
          }
        })
        .filter((entry): entry is Record<string, unknown> => entry !== null);
      expect(entries.some((e) => e.event === 'oauth_refresh_grace_replayed')).toBe(true);
      const rejected = entries.filter((e) => e.event === 'oauth_token_rejected');
      expect(rejected).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            event: 'oauth_token_rejected',
            route: '/oauth/token',
            statusCode: 400,
            errorCode: 'invalid_grant',
            grantType: 'refresh_token',
            reason: 'invalid_refresh_token_format',
          }),
          expect.objectContaining({
            event: 'oauth_token_rejected',
            route: '/oauth/token',
            statusCode: 400,
            errorCode: 'invalid_request',
            grantType: 'client_credentials',
          }),
        ]),
      );
    } finally {
      await app.close();
      await f.engine.close();
    }
  });
  const day = 86_400_000;
  /** Moves a connection's approval and expiry, and its live tokens, relative to now. */
  async function age(
    f: Awaited<ReturnType<typeof fixture>>,
    approvedDaysAgo: number,
    expiresInDays: number,
  ) {
    await f.engine.pool.query(
      `UPDATE mr_mcp_oauth_grants SET created_at=now()-$2*interval '24 hours',expires_at=now()+$3*interval '24 hours' WHERE workspace_id=$1`,
      [f.browser.workspaceId, approvedDaysAgo, expiresInDays],
    );
    await f.engine.pool.query(
      `UPDATE mr_mcp_oauth_refresh r SET expires_at=g.expires_at FROM mr_mcp_oauth_grants g WHERE g.id=r.grant_id AND g.workspace_id=$1`,
      [f.browser.workspaceId],
    );
  }
  async function connection(f: Awaited<ReturnType<typeof fixture>>) {
    const row = (
      await f.engine.pool.query(
        `SELECT g.created_at,g.expires_at,g.revoked_at,
           (SELECT expires_at FROM mr_mcp_oauth_refresh WHERE grant_id=g.id AND consumed_at IS NULL) AS refresh_expires_at
         FROM mr_mcp_oauth_grants g WHERE g.workspace_id=$1`,
        [f.browser.workspaceId],
      )
    ).rows[0];
    return {
      createdAt: row.created_at.getTime() as number,
      expiresAt: row.expires_at.getTime() as number,
      revoked: row.revoked_at !== null,
      refreshExpiresAt: row.refresh_expires_at?.getTime() as number | undefined,
    };
  }
  const refresh = (f: Awaited<ReturnType<typeof fixture>>, refreshToken: string) =>
    f.store.refresh({ clientId: f.client.client_id, refreshToken });

  it('renews a connection for 30 days whenever its client refreshes, past the original 30', async () => {
    const f = await fixture();
    try {
      let tokens = await exchange(f, (await consent(f)).code);
      for (const [approvedDaysAgo, expiresInDays] of [
        [25, 5],
        [50, 1],
        [120, 0.01],
      ] as const) {
        await age(f, approvedDaysAgo, expiresInDays);
        const before = Date.now();
        tokens = await refresh(f, tokens.refresh_token);
        const renewed = await connection(f);
        expect(Math.abs(renewed.expiresAt - (before + 30 * day))).toBeLessThan(60_000);
        expect(renewed.refreshExpiresAt).toBe(renewed.expiresAt);
        expect(tokens.expires_in).toBe(3600);
        expect(await f.store.authenticate(tokens.access_token)).not.toBeNull();
      }
    } finally {
      await f.engine.close();
    }
  });
  it('renews read-only connections the same way', async () => {
    const f = await fixture();
    try {
      const tokens = await exchange(f, (await consent(f)).code);
      await f.engine.pool.query(
        'UPDATE mr_mcp_oauth_grants SET resource=$2 WHERE workspace_id=$1',
        [f.browser.workspaceId, f.store.readonlyResource],
      );
      await age(f, 25, 5);
      const before = Date.now();
      expect((await refresh(f, tokens.refresh_token)).scope).toBe('read');
      expect((await connection(f)).expiresAt).toBeGreaterThan(before + 29 * day);
    } finally {
      await f.engine.close();
    }
  });
  it('stops renewing 180 days after approval and never lets a token outlive the connection', async () => {
    // A calendar day is not always 24 hours here, so the limit must not be counted in them.
    const f = await fixture('America/Los_Angeles');
    try {
      let tokens = await exchange(f, (await consent(f)).code);
      await age(f, 170, 5);
      tokens = await refresh(f, tokens.refresh_token);
      let renewed = await connection(f);
      expect(renewed.expiresAt).toBe(renewed.createdAt + 180 * day);

      await age(f, 180 - 1 / 48, 0.01);
      tokens = await refresh(f, tokens.refresh_token);
      renewed = await connection(f);
      expect(renewed.expiresAt).toBe(renewed.createdAt + 180 * day);
      const access = await f.store.authenticate(tokens.access_token);
      expect(Date.parse(access!.authorityExpiresAt!)).toBe(renewed.expiresAt);
      expect(tokens.expires_in).toBeLessThanOrEqual(1800);

      await age(f, 180.01, -0.01);
      await expect(refresh(f, tokens.refresh_token)).rejects.toMatchObject({
        code: 'invalid_grant',
      });
      expect((await connection(f)).expiresAt).toBeLessThan(Date.now());
    } finally {
      await f.engine.close();
    }
  });
  it('never brings an expiry forward', async () => {
    const f = await fixture();
    try {
      let tokens = await exchange(f, (await consent(f)).code);
      for (const [approvedDaysAgo, expiresInDays] of [
        [1, 60],
        [200, 3],
      ] as const) {
        await age(f, approvedDaysAgo, expiresInDays);
        const { expiresAt } = await connection(f);
        tokens = await refresh(f, tokens.refresh_token);
        expect((await connection(f)).expiresAt).toBe(expiresAt);
      }
    } finally {
      await f.engine.close();
    }
  });
  it('does not renew a connection when the refresh is refused', async () => {
    const f = await fixture();
    try {
      const first = await exchange(f, (await consent(f)).code);
      const { refresh_token: refreshToken } = await refresh(f, first.refresh_token);
      await age(f, 25, 5);
      const { expiresAt } = await connection(f);
      const clientId = f.client.client_id;
      for (const [input, code] of [
        [{ clientId: 'another-client', refreshToken }, 'invalid_grant'],
        [{ clientId, refreshToken, resource: f.store.readonlyResource }, 'invalid_target'],
        [{ clientId, refreshToken: `og_mcp_r_${'x'.repeat(43)}` }, 'invalid_grant'],
      ] as const) {
        await expect(f.store.refresh(input)).rejects.toMatchObject({ code });
        expect((await connection(f)).expiresAt).toBe(expiresAt);
      }
      await f.engine.pool.query(
        `UPDATE mr_mcp_oauth_grants SET scopes='["read"]' WHERE workspace_id=$1`,
        [f.browser.workspaceId],
      );
      await expect(
        f.store.refresh({ clientId, refreshToken, scope: 'read generate' }),
      ).rejects.toMatchObject({ code: 'invalid_scope' });
      expect((await connection(f)).expiresAt).toBe(expiresAt);

      // A removed member keeps nothing, even with an unused refresh token.
      await f.engine.pool.query(
        'UPDATE mr_memberships SET removed_at=now() WHERE workspace_id=$1',
        [f.browser.workspaceId],
      );
      await expect(refresh(f, refreshToken)).rejects.toMatchObject({ code: 'invalid_grant' });
      expect(await connection(f)).toMatchObject({ expiresAt, revoked: false });
      await f.engine.pool.query('UPDATE mr_memberships SET removed_at=NULL WHERE workspace_id=$1', [
        f.browser.workspaceId,
      ]);

      // Replaying a used refresh token after the grace window ends the whole connection.
      await f.engine.pool.query(
        "UPDATE mr_mcp_oauth_refresh SET grace_until=now()-interval '1 second' WHERE grace_until IS NOT NULL",
      );
      await expect(refresh(f, first.refresh_token)).rejects.toMatchObject({
        code: 'invalid_grant',
      });
      expect(await connection(f)).toMatchObject({ expiresAt, revoked: true });
      await expect(refresh(f, refreshToken)).rejects.toMatchObject({ code: 'invalid_grant' });
      expect((await connection(f)).expiresAt).toBe(expiresAt);
    } finally {
      await f.engine.close();
    }
  });
  it('stays revoked when a revocation and a renewal arrive together', async () => {
    const f = await fixture();
    try {
      let { code } = await consent(f);
      for (let round = 0; round < 5; round++) {
        const tokens = await exchange(f, code);
        const grant = (await f.store.grants(f.browser)).find((row) => !row.revoked_at)!;
        const [renewed] = await Promise.allSettled([
          refresh(f, tokens.refresh_token),
          f.store.revokeGrant(f.browser, grant.id),
        ]);
        const latest = renewed.status === 'fulfilled' ? renewed.value : tokens;
        expect(await f.store.authenticate(latest.access_token)).toBeNull();
        await expect(refresh(f, latest.refresh_token)).rejects.toMatchObject({
          code: 'invalid_grant',
        });
        ({ code } = await consent(f));
      }
    } finally {
      await f.engine.close();
    }
  });
  it('does not renew a connection whose source key has expired', async () => {
    const f = await fixture();
    try {
      const key = await f.engine.accounts.createKey(f.browser.workspaceId, {
        name: 'CLI',
        scopes: ['read', 'generate'],
      });
      const actor = (await f.engine.accounts.authenticate(key.token))!;
      const first = await exchange(f, (await consent(f, actor, actor.workspaceId)).code);
      await age(f, 25, 5);
      const second = await refresh(f, first.refresh_token);
      const { expiresAt } = await connection(f);
      expect(expiresAt).toBeGreaterThan(Date.now() + 29 * day);
      await f.engine.pool.query(
        "UPDATE mr_api_keys SET expires_at=now()-interval '1 minute' WHERE id=$1",
        [key.id],
      );
      expect(await f.store.authenticate(second.access_token)).toBeNull();
      await expect(refresh(f, second.refresh_token)).rejects.toMatchObject({
        code: 'invalid_grant',
      });
      expect((await connection(f)).expiresAt).toBe(expiresAt);
    } finally {
      await f.engine.close();
    }
  });
  it('lists a live connection ahead of any number of newer ended ones', async () => {
    const f = await fixture();
    try {
      await exchange(f, (await consent(f, f.browser, f.browser.workspaceId)).code);
      const [live] = await f.store.grants(f.browser);
      await f.engine.pool.query(
        `UPDATE mr_mcp_oauth_grants SET created_at=now()-interval '1200 hours' WHERE id=$1`,
        [live!.id],
      );
      const columns = (
        await f.engine.pool.query(
          `SELECT column_name FROM information_schema.columns WHERE table_name='mr_mcp_oauth_grants' AND column_name NOT IN ('id','created_at','expires_at','revoked_at')`,
        )
      ).rows.map((row) => row.column_name);
      await f.engine.pool.query(
        `INSERT INTO mr_mcp_oauth_grants(id,created_at,expires_at,revoked_at,${columns}) SELECT gen_random_uuid(),now()-interval '1 hour',CASE WHEN n%2=0 THEN now()-interval '1 minute' ELSE now()+interval '720 hours' END,CASE WHEN n%2=0 THEN NULL ELSE now() END,${columns} FROM mr_mcp_oauth_grants,generate_series(1,100) n WHERE id=$1`,
        [live!.id],
      );
      const listed = await f.store.grants(f.browser);
      expect(listed).toHaveLength(100);
      expect(listed[0]!.id).toBe(live!.id);
    } finally {
      await f.engine.close();
    }
  });
  it('lists a connection as ending with its API key when the key ends first', async () => {
    const f = await fixture();
    try {
      const key = await f.engine.accounts.createKey(f.browser.workspaceId, {
        name: 'CLI',
        scopes: ['read', 'generate'],
      });
      const actor = (await f.engine.accounts.authenticate(key.token))!;
      await exchange(f, (await consent(f, actor, actor.workspaceId)).code);
      const keyEnds = async (sql: string) => {
        await f.engine.pool.query(`UPDATE mr_api_keys SET expires_at=${sql} WHERE id=$1`, [key.id]);
        const listed = await f.store.grants(f.browser);
        expect(listed).toHaveLength(1);
        const days = (listed[0]!.expires_at.getTime() - Date.now()) / day;
        return { days: Math.round(days), ends_with_key: listed[0]!.ends_with_key };
      };
      expect(await keyEnds("now()+interval '240 hours'")).toEqual({
        days: 10,
        ends_with_key: true,
      });
      expect(await keyEnds("now()+interval '2400 hours'")).toEqual({
        days: 30,
        ends_with_key: false,
      });
      expect(await keyEnds('NULL')).toEqual({ days: 30, ends_with_key: false });
      expect(await keyEnds("now()-interval '24 hours'")).toEqual({ days: -1, ends_with_key: true });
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
  describe('hourly limits', () => {
    // Counting happens before validation, so a registration without a callback is counted and
    // leaves no record behind.
    const attempt = (f: Awaited<ReturnType<typeof fixture>>, address: string) =>
      f.store.registerClient({ redirectUris: [] }, address).then(
        () => 'registered',
        (error: { code: string }) => error.code,
      );
    const counted = 'invalid_client_metadata';
    async function limits() {
      const f = await fixture();
      const reset = () => f.engine.pool.query('DELETE FROM mr_mcp_oauth_limits');
      await reset();
      return {
        f,
        close: async () => {
          await reset();
          await f.engine.close();
        },
      };
    }
    it('gives each address 250 registrations, and a refused one takes nothing from the others', async () => {
      const { f, close } = await limits();
      try {
        for (let index = 0; index < 250; index++)
          expect(await attempt(f, '198.51.100.1')).toBe(counted);
        // Together with the 250 above, this is more than the whole installation may register.
        for (let index = 0; index < 300; index++)
          expect(await attempt(f, '198.51.100.1')).toBe('slow_down');
        expect(await attempt(f, '198.51.100.2')).toBe(counted);
      } finally {
        await close();
      }
    });
    it('still stops at 500 registrations for the whole installation', async () => {
      const { f, close } = await limits();
      try {
        for (const address of ['198.51.100.1', '198.51.100.2'])
          for (let index = 0; index < 250; index++) expect(await attempt(f, address)).toBe(counted);
        expect(await attempt(f, '198.51.100.3')).toBe('slow_down');
      } finally {
        await close();
      }
    });
    it('does not count a refused sign-in against the installation either', async () => {
      const { f, close } = await limits();
      try {
        const begin = () =>
          f.store
            .beginAuthorization(
              {
                clientId: 'og_client_missing',
                redirectUri: 'https://client.example/callback',
                responseType: 'code',
                codeChallenge: challenge,
                codeChallengeMethod: 'S256',
              },
              '198.51.100.1',
            )
            .catch((error: { code: string }) => error.code);
        for (let index = 0; index < 120; index++) expect(await begin()).toBe('invalid_request');
        for (let index = 0; index < 5; index++) expect(await begin()).toBe('slow_down');
        const counts = await f.engine.pool.query<{ count: number }>(
          'SELECT count FROM mr_mcp_oauth_limits ORDER BY count',
        );
        expect(counts.rows.map((row) => row.count)).toEqual([120, 125]);
      } finally {
        await close();
      }
    });
  });
  describe('app records nobody approved', () => {
    const callback = 'https://client.example/callback';
    async function records() {
      const f = await fixture();
      const register = async (name: string) =>
        (await f.store.registerClient({ clientName: name, redirectUris: [callback] }, f.subject))
          .client_id;
      const age = (id: string, days: number) =>
        f.engine.pool.query(
          `UPDATE mr_mcp_oauth_clients SET created_at=now()-$2::int*interval '24 hours' WHERE id=$1`,
          [id, days],
        );
      const begin = async (clientId: string, store = f.store) =>
        (
          await store.beginAuthorization(
            {
              clientId,
              redirectUri: callback,
              responseType: 'code',
              codeChallenge: challenge,
              codeChallengeMethod: 'S256',
            },
            f.subject,
          )
        ).requestId;
      const expire = (requestId: string) =>
        f.engine.pool.query(
          `UPDATE mr_mcp_oauth_requests SET expires_at=now()-interval '2 hours' WHERE id=$1`,
          [requestId],
        );
      // The sign-in itself is long over by the time a record is old enough to remove.
      const approve = async (clientId: string) => {
        const request = await begin(clientId);
        const approved = await f.store.approve(request, f.browser, f.browser.workspaceId, ['read']);
        const tokens = await f.store.exchangeCode({
          clientId,
          code: new URL(approved.redirectTo).searchParams.get('code')!,
          redirectUri: callback,
          verifier,
        });
        await expire(request);
        return tokens;
      };
      const exists = async (id: string) =>
        Boolean(
          (await f.engine.pool.query('SELECT 1 FROM mr_mcp_oauth_clients WHERE id=$1', [id]))
            .rowCount,
        );
      return { ...f, register, age, begin, approve, expire, exists };
    }
    it('removes one after 14 days, when the next app registers', async () => {
      const f = await records();
      try {
        const untouched = await f.register('Never opened');
        const abandoned = await f.register('Sign-in left open');
        const refused = await f.register('Sign-in refused');
        const recent = await f.register('Registered 13 days ago');
        await f.expire(await f.begin(abandoned));
        const refusal = await f.begin(refused);
        await f.store.approve(refusal, f.browser, f.browser.workspaceId, [], false);
        await f.expire(refusal);
        for (const id of [untouched, abandoned, refused]) await f.age(id, 15);
        await f.age(recent, 13);
        await f.register('Next app');
        for (const id of [untouched, abandoned, refused]) expect(await f.exists(id)).toBe(false);
        expect(await f.exists(recent)).toBe(true);
        // A person who comes back to a removed app sees this in the browser.
        await expect(f.begin(untouched)).rejects.toMatchObject({
          code: 'invalid_request',
          message: expect.stringContaining('connect it again'),
        });
      } finally {
        await f.engine.close();
      }
    });
    it('keeps any record with an approval, a live connection or a sign-in in progress', async () => {
      const f = await records();
      try {
        const connected = await f.register('Connected');
        const tokens = await f.approve(connected);
        const ended = await f.register('Connection ended');
        await f.approve(ended);
        await f.engine.pool.query(
          `UPDATE mr_mcp_oauth_grants SET revoked_at=now(),expires_at=now()-interval '24 hours' WHERE client_id=$1`,
          [ended],
        );
        const signingIn = await f.register('Signing in');
        for (const id of [connected, ended, signingIn]) await f.age(id, 400);
        const request = await f.begin(signingIn);
        await f.register('Next app');
        for (const id of [connected, ended, signingIn]) expect(await f.exists(id)).toBe(true);
        await expect(
          f.store.refresh({ clientId: connected, refreshToken: tokens.refresh_token }),
        ).resolves.toMatchObject({ token_type: 'Bearer' });
        await expect(
          f.store.approve(request, f.browser, f.browser.workspaceId, ['read']),
        ).resolves.toMatchObject({ redirectTo: expect.stringContaining('code=') });
      } finally {
        await f.engine.close();
      }
    });
    it.skipIf(process.env.TEST_NATIVE_POSTGRES !== '1')(
      'leaves a record alone while a sign-in for it is being saved',
      async () => {
        const f = await records();
        const signIn = await f.engine.pool.connect();
        try {
          const id = await f.register('Starting to sign in');
          await f.age(id, 15);
          await signIn.query('BEGIN');
          await signIn.query(
            `INSERT INTO mr_mcp_oauth_requests(id,client_id,redirect_uri,scopes,challenge,resource,expires_at) VALUES($1,$2,$3,'["read"]',$4,$5,now()+interval '10 minutes')`,
            [`og_req_${randomUUID()}`, id, callback, challenge, f.store.resource],
          );
          await f.register('Next app');
          await signIn.query('COMMIT');
          expect(await f.exists(id)).toBe(true);
        } finally {
          signIn.release();
          await f.engine.close();
        }
      },
    );
    it.skipIf(process.env.TEST_NATIVE_POSTGRES !== '1')(
      'keeps a record that is looked up for a sign-in just before the clean-up',
      async () => {
        const f = await records();
        // Another app registers after the sign-in has found the record and before it is saved.
        const interrupted = <T extends object>(target: T): T =>
          new Proxy(target, {
            get(object, key) {
              const value = Reflect.get(object, key);
              if (typeof value !== 'function') return value;
              return async (...args: unknown[]) => {
                if (key === 'query' && /^INSERT INTO mr_mcp_oauth_requests/.test(String(args[0])))
                  await f.register('Next app');
                const result = await value.apply(object, args);
                return key === 'connect' ? interrupted(result) : result;
              };
            },
          });
        try {
          const id = await f.register('Starting to sign in');
          await f.age(id, 15);
          const store = new McpOAuthStore(interrupted(f.engine.pool), f.engine.accounts, {
            issuer,
          });
          await expect(f.begin(id, store)).resolves.toMatch(/^og_req_/);
          expect(await f.exists(id)).toBe(true);
        } finally {
          await f.engine.close();
        }
      },
    );
    it.skipIf(process.env.TEST_NATIVE_POSTGRES !== '1')(
      'says to connect again when the clean-up is already removing the record',
      async () => {
        const f = await records();
        const cleanUp = await f.engine.pool.connect();
        try {
          const id = await f.register('Too late');
          await cleanUp.query('BEGIN');
          await cleanUp.query('DELETE FROM mr_mcp_oauth_clients WHERE id=$1', [id]);
          const outcome = f.begin(id).catch((error: unknown) => error);
          await expect
            .poll(async () => {
              const waiting = await f.engine.pool.query('SELECT 1 FROM pg_locks WHERE NOT granted');
              return waiting.rowCount;
            })
            .toBeGreaterThan(0);
          await cleanUp.query('COMMIT');
          expect(await outcome).toMatchObject({
            code: 'invalid_request',
            message: expect.stringContaining('connect it again'),
          });
        } finally {
          cleanUp.release();
          await f.engine.close();
        }
      },
    );
    it('counts only them towards the 5,000 records an installation keeps', async () => {
      const f = await records();
      const filler = `filler-${randomUUID()}`;
      try {
        await f.engine.pool.query(
          `INSERT INTO mr_mcp_oauth_clients(id,name,redirect_uris)
           SELECT $1||n,$1,'[]' FROM generate_series(1,5000-(SELECT count(*) FROM mr_mcp_oauth_clients c
             WHERE c.document_expires_at IS NULL
               AND NOT EXISTS (SELECT 1 FROM mr_mcp_oauth_grants g WHERE g.client_id=c.id))) n`,
          [filler],
        );
        await expect(f.register('One too many')).rejects.toMatchObject({ statusCode: 503 });
        await f.approve(f.client.client_id);
        await expect(f.register('Room again')).resolves.toMatch(/^og_client_/);
        await expect(f.register('Full again')).rejects.toMatchObject({ statusCode: 503 });
      } finally {
        await f.engine.pool.query('DELETE FROM mr_mcp_oauth_clients WHERE name=$1', [filler]);
        await f.engine.close();
      }
    });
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

  it('retains expired browser OAuth requests for 30 days for drop-off auditing while still rejecting their use', async () => {
    const f = await fixture();
    try {
      const abandoned = await f.store.beginAuthorization(
        {
          clientId: f.client.client_id,
          redirectUri: f.client.redirect_uris[0]!,
          responseType: 'code',
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
        },
        f.subject,
      );
      const stale = await f.store.beginAuthorization(
        {
          clientId: f.client.client_id,
          redirectUri: f.client.redirect_uris[0]!,
          responseType: 'code',
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
        },
        f.subject,
      );
      await f.engine.pool.query(
        `UPDATE mr_mcp_oauth_requests SET expires_at=now()-interval '2 hours' WHERE id=$1`,
        [abandoned.requestId],
      );
      await f.engine.pool.query(
        `UPDATE mr_mcp_oauth_requests SET expires_at=now()-($2::int+1)*interval '24 hours' WHERE id=$1`,
        [stale.requestId, mcpEndedRequestRetentionDays],
      );

      // A new authorization triggers removeEndedRequests(): recent expired browser request stays, >30d stale row is pruned.
      await f.store.beginAuthorization(
        {
          clientId: f.client.client_id,
          redirectUri: f.client.redirect_uris[0]!,
          responseType: 'code',
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
        },
        f.subject,
      );

      const remaining = (
        await f.engine.pool.query<{ id: string }>(
          'SELECT id FROM mr_mcp_oauth_requests WHERE id=ANY($1::text[])',
          [[abandoned.requestId, stale.requestId]],
        )
      ).rows.map((row) => row.id);
      expect(remaining).toEqual([abandoned.requestId]);
      expect(await f.store.pendingAuthorization(abandoned.requestId)).toBe(false);
      await expect(f.store.consentView(abandoned.requestId, f.browser)).rejects.toMatchObject({
        code: 'invalid_grant',
      });
      await expect(
        f.store.approve(abandoned.requestId, f.browser, f.browser.workspaceId, ['read']),
      ).rejects.toMatchObject({ code: 'invalid_grant' });

      // When an unapproved client is pruned after 14 days, its browser abandonment record is
      // archived into mr_mcp_oauth_ended_requests for the remainder of the 30-day window.
      const unapproved = await f.store.registerClient(
        {
          clientName: 'Claude Desktop Abandoned',
          redirectUris: ['https://claude.ai/api/mcp/auth_callback'],
        },
        f.subject,
      );
      const clientAbandoned = await f.store.beginAuthorization(
        {
          clientId: unapproved.client_id,
          redirectUri: unapproved.redirect_uris[0]!,
          responseType: 'code',
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
        },
        f.subject,
      );
      await f.engine.pool.query(
        `UPDATE mr_mcp_oauth_requests SET expires_at=now()-interval '2 hours' WHERE id=$1`,
        [clientAbandoned.requestId],
      );
      await f.engine.pool.query(
        `UPDATE mr_mcp_oauth_clients SET created_at=now()-interval '15 days' WHERE id=$1`,
        [unapproved.client_id],
      );
      // Trigger removeUnapprovedClients() via a new registration.
      await f.store.registerClient(
        { clientName: 'Trigger cleanup', redirectUris: ['https://client.example/callback'] },
        f.subject,
      );
      const clientStillThere = (
        await f.engine.pool.query('SELECT 1 FROM mr_mcp_oauth_clients WHERE id=$1', [
          unapproved.client_id,
        ])
      ).rowCount;
      expect(clientStillThere).toBe(0);
      const archivedRows = (
        await f.engine.pool.query<{ id: string; client_id: string; client_name: string }>(
          'SELECT id,client_id,client_name FROM mr_mcp_oauth_ended_requests WHERE id=$1',
          [clientAbandoned.requestId],
        )
      ).rows;
      expect(archivedRows).toEqual([
        {
          id: clientAbandoned.requestId,
          client_id: unapproved.client_id,
          client_name: 'Claude Desktop Abandoned',
        },
      ]);
      expect(await f.store.authorizationAssistant(clientAbandoned.requestId)).toBe('claude');

      // Once archived row exceeds the 30-day window, removeEndedRequests() prunes it cleanly.
      await f.engine.pool.query(
        `UPDATE mr_mcp_oauth_ended_requests SET expires_at=now()-($2::int+1)*interval '24 hours' WHERE id=$1`,
        [clientAbandoned.requestId, mcpEndedRequestRetentionDays],
      );
      await f.store.beginAuthorization(
        {
          clientId: f.client.client_id,
          redirectUri: f.client.redirect_uris[0]!,
          responseType: 'code',
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
        },
        f.subject,
      );
      const archivedAfterRetention = (
        await f.engine.pool.query('SELECT 1 FROM mr_mcp_oauth_ended_requests WHERE id=$1', [
          clientAbandoned.requestId,
        ])
      ).rowCount;
      expect(archivedAfterRetention).toBe(0);
    } finally {
      await f.engine.close();
    }
  });

  it('distinguishes pending, redeemed, and expired approvals in consentView without cross-tenant leakage or re-approval', async () => {
    const f = await fixture();
    try {
      // 1. Approved but code not yet redeemed (still valid) -> completionState: 'pending'.
      const { request, code } = await consent(f);
      expect(await f.store.consentView(request.requestId, f.browser)).toMatchObject({
        requestId: request.requestId,
        alreadyCompleted: true,
        completionState: 'pending',
        client: {
          id: f.client.client_id,
          name: 'Synthetic hosted client',
          redirectOrigin: 'https://client.example',
        },
        availableScopes: ['read', 'generate'],
        workspaces: [expect.objectContaining({ id: f.browser.workspaceId })],
      });

      // 2. Once code is redeemed via exchangeCode -> completionState: 'connected' even after request expires.
      await exchange(f, code);
      await f.engine.pool.query(
        `UPDATE mr_mcp_oauth_requests SET expires_at=now()-interval '2 hours' WHERE id=$1`,
        [request.requestId],
      );
      expect(await f.store.consentView(request.requestId, f.browser)).toMatchObject({
        requestId: request.requestId,
        alreadyCompleted: true,
        completionState: 'connected',
      });

      // 3. Approved but code expired before client redeemed it -> completionState: 'expired'.
      const unredeemed = await consent(f);
      await f.engine.pool.query(
        `UPDATE mr_mcp_oauth_codes SET expires_at=now()-interval '1 minute' WHERE request_id=$1`,
        [unredeemed.request.requestId],
      );
      expect(await f.store.consentView(unredeemed.request.requestId, f.browser)).toMatchObject({
        requestId: unredeemed.request.requestId,
        alreadyCompleted: true,
        completionState: 'expired',
      });

      // Another signed-in user cannot learn anything about this completed request.
      await expect(f.store.consentView(request.requestId, f.other)).rejects.toMatchObject({
        code: 'invalid_grant',
      });

      // Double approval remains strictly refused.
      await expect(
        f.store.approve(request.requestId, f.browser, f.browser.workspaceId, ['read']),
      ).rejects.toMatchObject({ code: 'invalid_grant' });

      // Once the grant is revoked, alreadyCompleted is no longer returned.
      const grants = await f.store.grants(f.browser);
      expect(grants.length).toBeGreaterThan(0);
      for (const grant of grants) {
        await f.store.revokeGrant(f.browser, grant.id);
      }
      await expect(f.store.consentView(request.requestId, f.browser)).rejects.toMatchObject({
        code: 'invalid_grant',
      });

      // A denied request also returns invalid_grant instead of alreadyCompleted.
      const deniedReq = await f.store.beginAuthorization(
        {
          clientId: f.client.client_id,
          redirectUri: f.client.redirect_uris[0]!,
          responseType: 'code',
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
        },
        f.subject,
      );
      await f.store.approve(deniedReq.requestId, f.browser, f.browser.workspaceId, [], false);
      await expect(f.store.consentView(deniedReq.requestId, f.browser)).rejects.toMatchObject({
        code: 'invalid_grant',
      });
    } finally {
      await f.engine.close();
    }
  });
});
