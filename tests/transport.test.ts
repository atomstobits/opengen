import { afterEach, describe, expect, it, vi } from 'vitest';
import { operationTargets, agentSkill } from '@media-router/contracts';
import { catalog, listedModels } from '@media-router/catalog';
import { createForwarder } from '../apps/web/app/proxy';
import { GET as authStartRouteGet } from '../apps/web/app/auth/start/[provider]/route';
import { GET as mediaRouteGet, HEAD as mediaRouteHead } from '../apps/web/app/media/[token]/route';
import { nativeGateway, localCatalog, nativeRoute } from '../apps/web/app/native-gateway';
import { registeredBackendPath } from '../apps/web/app/registered-http';
import { CLIENT_IP_PROOF_HEADER, verifyClientIpProof } from '../apps/server/src/client-ip';

afterEach(() => vi.unstubAllEnvs());
const backend = 'https://fixture-api-abc-uc.a.run.app';
const json = (value: unknown, status = 200) => Response.json(value, { status });

describe('hosted native API routing', () => {
  it('serves the shared public catalog before the backend is provisioned and returns real missing entries', async () => {
    vi.stubEnv('MEDIA_ROUTER_API_URL', '');
    const response = await nativeGateway(new Request('https://opengen.example/v1/models'));
    expect(response.status).toBe(200);
    const modelsText = await response.text();
    expect(Buffer.byteLength(modelsText, 'utf8')).toBeLessThan(65_000);
    const defaultModels = JSON.parse(modelsText).data as Array<{
      id: string;
      generationProfiles?: unknown[];
    }>;
    expect(defaultModels).toHaveLength(listedModels().length);
    expect(defaultModels.every((model) => model.generationProfiles === undefined)).toBe(true);
    const expandedModels = await nativeGateway(
      new Request('https://opengen.example/v1/models?expand=schemas'),
    );
    expect(expandedModels.status).toBe(200);
    const expandedData = (await expandedModels.json()).data as Array<{
      id: string;
      generationProfiles?: unknown[];
    }>;
    expect(expandedData).toHaveLength(listedModels().length);
    expect(
      expandedData.every(
        (model) => Array.isArray(model.generationProfiles) && model.generationProfiles.length > 0,
      ),
    ).toBe(true);
    expect(
      localCatalog(new Request('https://opengen.example/v1/models?expand=invalid'))!.status,
    ).toBe(400);
    const filteredModels = localCatalog(
      new Request('https://opengen.example/v1/models?q=h3&modality=video'),
    )!;
    expect(filteredModels.status).toBe(200);
    const filteredData = (await filteredModels.json()).data as Array<{
      id: string;
      generationProfiles?: unknown[];
    }>;
    expect(filteredData.some((model) => model.id === 'minimax/h3-max')).toBe(true);
    expect(filteredData.every((model) => model.generationProfiles === undefined)).toBe(true);
    const filteredExpanded = localCatalog(
      new Request('https://opengen.example/v1/models?q=h3&modality=video&expand=schemas'),
    )!;
    expect(filteredExpanded.status).toBe(200);
    expect(
      (
        (await filteredExpanded.json()).data as Array<{
          id: string;
          generationProfiles?: unknown[];
        }>
      ).find((model) => model.id === 'minimax/h3-max')?.generationProfiles?.length,
    ).toBeGreaterThan(0);
    const legacy = localCatalog(
      new Request('https://opengen.example/v1/routes?modelId=fal%2Fh3-max'),
    )!;
    const maxRoutes = (await legacy.json()).data;
    expect(maxRoutes).toHaveLength(4);
    expect(maxRoutes[0]?.id).toBe('minimax-undisclosed/minimax-h3-max');
    expect(
      maxRoutes.every((route: { modelId: string }) => route.modelId === 'minimax/h3-max'),
    ).toBe(true);
    const seedance = localCatalog(
      new Request('https://opengen.example/v1/routes?modelId=bytedance%2Fseedance-2.5'),
    )!;
    expect((await seedance.json()).data[0]?.id).toBe(
      'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5',
    );
    expect(
      maxRoutes.map((route: { providerModelName: string }) => route.providerModelName),
    ).toEqual(expect.arrayContaining(['MiniMax H3 Max', 'H3 Max']));
    expect(localCatalog(new Request('https://opengen.example/v1/companies'))).toBeUndefined();
    expect(localCatalog(new Request('https://opengen.example/v1/companies/qwen'))).toBeUndefined();
    expect(
      localCatalog(new Request('https://opengen.example/v1/companies/unknown')),
    ).toBeUndefined();
    expect((await nativeGateway(new Request('https://opengen.example/v1/companies'))).status).toBe(
      404,
    );
    expect(
      (await nativeGateway(new Request('https://opengen.example/v1/companies/qwen'))).status,
    ).toBe(404);
    expect(
      localCatalog(new Request('https://opengen.example/v1/providers/unknown')),
    ).toBeUndefined();
    expect(
      localCatalog(new Request('https://opengen.example/v1/series/minimax/h3')),
    ).toBeUndefined();
    const regional = localCatalog(
      new Request('https://opengen.example/v1/routes?modelId=alibaba%2Fwan-3.0'),
    )!;
    expect((await regional.json()).data).toHaveLength(11);
    expect(localCatalog(new Request('https://opengen.example/v1/metrics'))).toBeUndefined();
    expect(localCatalog(new Request('https://opengen.example/v1/generations'))).toBeUndefined();
    const head = await nativeGateway(
      new Request('https://opengen.example/v1/models', { method: 'HEAD' }),
    );
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
  });
  it('matches only registered methods/paths and cannot reinterpret encoded values as an origin or path', async () => {
    for (const target of Object.values(operationTargets)) {
      const path = target.path.replace(/:[a-zA-Z]+/g, 'fixture-id');
      expect(nativeRoute(path)?.methods).toContain(target.method);
      expect(registeredBackendPath(path, target.method)).toBe(true);
    }
    for (const path of [
      '/v1/not-registered',
      '/v1/companies',
      '/v1/companies/minimax',
      '/v1/providers/minimax',
      '/v1/series/minimax/h3',
      '/v1/deployments',
      '/v1/operations',
      '/v1/companies/%2Fetc',
      '/v1/companies/%5cetc',
      '/v1//models',
      '/v1/companies/..',
      '/v1/companies/%E0%A4%A',
    ])
      expect(nativeRoute(path)).toBeUndefined();
    for (const path of [
      'https://metadata.invalid/v1/models',
      '//metadata.invalid/v1/models',
      '/v1/../health',
      '/v1/models#fragment',
    ])
      expect(registeredBackendPath(path, 'GET')).toBe(false);
    const missing = await nativeGateway(new Request('https://opengen.example/v1/arbitrary-proxy'));
    expect(missing.status).toBe(404);
    const method = await nativeGateway(
      new Request('https://opengen.example/v1/models', { method: 'DELETE' }),
    );
    expect(method.status).toBe(405);
    expect(method.headers.get('allow')).toContain('GET');
    expect(agentSkill('https://opengen.example')).toContain('https://opengen.example/mcp');
    expect(agentSkill('https://opengen.example')).toContain('fail closed');
    expect(agentSkill('https://opengen.example')).toContain('https://opengen.example/openapi.json');
  });
});

describe('frontend proxy authorization and media negotiation', () => {
  it('preserves caller authorization, idempotency, sessions and protocol headers while separating service identity', async () => {
    let outbound: RequestInit | undefined;
    let destination: string | undefined;
    const request: typeof fetch = async (url, init) => {
      outbound = init;
      destination = String(url);
      return new Response(JSON.stringify({ error: 'unauthorized' }), {
        status: 401,
        headers: {
          'Content-Type': 'application/json',
          'WWW-Authenticate':
            'Bearer resource_metadata="https://opengen.example/.well-known/oauth-protected-resource/mcp"',
          'Set-Cookie': 'og_session=rotated; HttpOnly; Secure',
          'Mcp-Protocol-Version': '2025-06-18',
          'X-Serverless-Authorization': 'must-not-return-service-token',
        },
      });
    };
    const forward = createForwarder({
      env: {
        NODE_ENV: 'test',
        MEDIA_ROUTER_API_URL: backend,
        MR_API_TOKEN: 'operator-must-not-be-injected',
      },
      request,
      transport: async () => 'service-identity',
    });
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const response = await forward(
      new Request('https://opengen.example/mcp', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer caller-key',
          'Idempotency-Key': 'stable-request',
          Cookie: 'og_session=private-session',
          Origin: 'https://opengen.example',
          Accept: 'application/json, text/event-stream',
          'Content-Type': 'application/json',
          'Mcp-Protocol-Version': '2025-06-18',
          'Mcp-Session-Id': 'caller-session',
          'X-Serverless-Authorization': 'attacker-selected-service-token',
          'X-HTTP-Method-Override': 'DELETE',
        },
        body,
      }),
      '/mcp',
    );
    const headers = new Headers(outbound!.headers);
    expect(destination).toBe(backend + '/mcp');
    expect(outbound!.redirect).toBe('manual');
    expect(outbound!.body).toBe(body);
    expect(headers.get('authorization')).toBe('Bearer caller-key');
    expect(headers.get('x-serverless-authorization')).toBe('Bearer service-identity');
    expect(headers.get('idempotency-key')).toBe('stable-request');
    expect(headers.get('cookie')).toBe('og_session=private-session');
    expect(headers.get('origin')).toBe('https://opengen.example');
    expect(headers.get('accept')).toBe('application/json, text/event-stream');
    expect(headers.get('mcp-protocol-version')).toBe('2025-06-18');
    expect(headers.get('mcp-session-id')).toBe('caller-session');
    expect(headers.has('x-http-method-override')).toBe(false);
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toContain('resource_metadata=');
    expect(response.headers.get('set-cookie')).toContain('og_session=rotated');
    expect(response.headers.get('x-serverless-authorization')).toBeNull();
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
  it('does not inject an operator credential, preserves non-JSON output and fails closed when transport fails', async () => {
    let headers: Headers | undefined;
    const forward = createForwarder({
      env: { NODE_ENV: 'test', MR_API_TOKEN: 'operator-private-value' },
      transport: async () => undefined,
      request: async (_url, init) => {
        headers = new Headers(init?.headers);
        return new Response('id,amount\nfixture,1\n', {
          headers: {
            'Content-Type': 'text/csv',
            'Content-Disposition': 'attachment; filename="ledger.csv"',
            'X-Next-Cursor': 'next-page',
          },
        });
      },
    });
    const response = await forward(
      new Request('https://opengen.example/v1/ledger/export'),
      '/v1/ledger/export?format=json',
    );
    expect(headers!.has('authorization')).toBe(false);
    expect(headers!.has('x-serverless-authorization')).toBe(false);
    expect(response.headers.get('content-type')).toBe('text/csv');
    expect(response.headers.get('content-disposition')).toContain('ledger.csv');
    expect(response.headers.get('x-next-cursor')).toBe('next-page');
    expect(await response.text()).toBe('id,amount\nfixture,1\n');
    let calls = 0;
    const closed = createForwarder({
      transport: async () => {
        throw new Error('secret-subject-token-must-not-return');
      },
      request: async () => {
        calls++;
        return json({});
      },
    });
    const rejected = await closed(
      new Request('https://opengen.example/v1/generations'),
      '/v1/generations',
    );
    expect(rejected.status).toBe(503);
    expect(await rejected.text()).not.toContain('secret-subject-token');
    expect(calls).toBe(0);
  });
  it('rejects unregistered targets, non-JSON mutations and oversized bodies before transport or backend calls', async () => {
    let calls = 0;
    const forward = createForwarder({
      request: async () => {
        calls++;
        return json({});
      },
      transport: async () => {
        calls++;
        return undefined;
      },
    });
    expect(
      (
        await forward(
          new Request('https://opengen.example/v1/models'),
          '//attacker.invalid/v1/models',
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await forward(
          new Request('https://opengen.example/v1/models', { method: 'DELETE' }),
          '/v1/models',
        )
      ).status,
    ).toBe(404);
    const text = new Request('https://opengen.example/v1/generations', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: '{}',
    });
    expect((await forward(text, '/v1/generations')).status).toBe(415);
    const large = new Request('https://opengen.example/v1/generations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: ' '.repeat(1_000_001),
    });
    expect((await forward(large, '/v1/generations')).status).toBe(413);
    expect(calls).toBe(0);
  });
  it('allows only fixed OAuth protocol paths and bounded token/revoke forms, preserving public-client CORS', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const forward = createForwarder({
      env: { NODE_ENV: 'test', MEDIA_ROUTER_API_URL: backend, MR_API_TOKEN: 'never-inject' },
      transport: async () => undefined,
      request: async (url, init) => {
        calls.push({ url: String(url), init });
        return new Response(null, {
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type',
            'Access-Control-Max-Age': '600',
            'Access-Control-Allow-Credentials': 'true',
          },
        });
      },
    });
    for (const path of ['/oauth/token', '/oauth/revoke', '/oauth/device_authorization']) {
      const body = new URLSearchParams({
        client_id: 'public-client',
        token: 'opaque-token',
      }).toString();
      const response = await forward(
        new Request(`https://opengen.example${path}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            origin: 'https://client.example',
          },
          body,
        }),
        path,
      );
      const call = calls.at(-1)!;
      expect(call.url).toBe(backend + path);
      expect(call.init?.body).toBe(body);
      expect(new Headers(call.init?.headers).get('content-type')).toBe(
        'application/x-www-form-urlencoded',
      );
      expect(new Headers(call.init?.headers).has('authorization')).toBe(false);
      expect(response.headers.get('access-control-allow-origin')).toBe('*');
      expect(response.headers.has('access-control-allow-credentials')).toBe(false);
    }
    for (const path of [
      '/oauth/token',
      '/oauth/revoke',
      '/oauth/register',
      '/oauth/device_authorization',
    ]) {
      const response = await forward(
        new Request(`https://opengen.example${path}`, { method: 'OPTIONS' }),
        path,
      );
      expect(response.status).toBe(204);
      expect(response.headers.get('access-control-allow-methods')).toBe('POST, OPTIONS');
    }
    expect(registeredBackendPath('/.well-known/oauth-authorization-server', 'GET')).toBe(true);
    expect(registeredBackendPath('/.well-known/oauth-authorization-server', 'HEAD')).toBe(true);
    expect(registeredBackendPath('/.well-known/oauth-authorization-server', 'OPTIONS')).toBe(true);
    expect(registeredBackendPath('/.well-known/oauth-protected-resource', 'OPTIONS')).toBe(true);
    expect(registeredBackendPath('/.well-known/oauth-protected-resource/mcp', 'OPTIONS')).toBe(
      true,
    );
    expect(
      registeredBackendPath('/.well-known/oauth-protected-resource/mcp/readonly', 'OPTIONS'),
    ).toBe(true);
    expect(registeredBackendPath('/.well-known/oauth-authorization-server', 'POST')).toBe(false);
    for (const path of [
      '/.well-known/oauth-authorization-server',
      '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-protected-resource/mcp',
      '/.well-known/oauth-protected-resource/mcp/readonly',
    ]) {
      const preflight = await forward(
        new Request(`https://opengen.example${path}`, { method: 'OPTIONS' }),
        path,
      );
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get('access-control-allow-origin')).toBe('*');
      expect(preflight.headers.has('access-control-allow-credentials')).toBe(false);
    }
    expect(registeredBackendPath('/oauth/authorize?client_id=public-client', 'GET')).toBe(true);
    expect(nativeRoute('/v1/oauth/grants')?.methods).toContain('GET');
    expect(registeredBackendPath('/oauth/device', 'POST')).toBe(true);
    // Only the OpenGen page sends a code, so no other site may ask to.
    for (const method of ['GET', 'OPTIONS'])
      expect(registeredBackendPath('/oauth/device', method)).toBe(false);
    const count = calls.length;
    // A form on another site can post this type without asking first, so a code entry refuses it.
    for (const path of ['/oauth/register', '/oauth/consent', '/oauth/device', '/v1/generations'])
      expect(
        (
          await forward(
            new Request(`https://opengen.example${path}`, {
              method: 'POST',
              headers: { 'content-type': 'application/x-www-form-urlencoded' },
              body: 'anything=value',
            }),
            path,
          )
        ).status,
      ).toBe(415);
    expect(
      (
        await forward(
          new Request('https://opengen.example/oauth/token', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: ' '.repeat(16385),
          }),
          '/oauth/token',
        )
      ).status,
    ).toBe(413);
    for (const path of ['/oauth/anything', '/oauth/../auth/login', '/oauth/token/extra'])
      expect(
        (
          await forward(
            new Request('https://opengen.example/oauth/token', { method: 'POST' }),
            path,
          )
        ).status,
      ).toBe(404);
    expect(calls.length).toBe(count);
  });

  it('signs the caller address on the OAuth requests that are limited by address, and on no other OAuth request', async () => {
    const secret = 'p'.repeat(40);
    const fixedNow = 1_800_000_000_000;
    const sent: Headers[] = [];
    const proxy = (platform: Record<string, string>) =>
      createForwarder({
        env: {
          NODE_ENV: 'test',
          MEDIA_ROUTER_API_URL: backend,
          OPENGEN_PROXY_CLIENT_SECRET: secret,
          ...platform,
        },
        transport: async () => 'gcp-id-token',
        now: () => fixedNow,
        request: async (_url, init) => {
          sent.push(new Headers(init?.headers));
          return Response.json({});
        },
      });
    const call = async (
      forward: ReturnType<typeof createForwarder>,
      method: string,
      path: string,
    ) => {
      await forward(
        new Request(`https://opengen.example${path}`, {
          method,
          headers: {
            // Only the last header is set by the platform. A caller can send the other three.
            'x-forwarded-for': '203.0.113.99',
            'x-real-ip': '203.0.113.99',
            [CLIENT_IP_PROOF_HEADER]: 'v1.1800000000.MjAzLjAuMTEzLjk5.forged',
            'x-vercel-forwarded-for': '198.51.100.77',
            ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
          },
          ...(method === 'POST' ? { body: '{}' } : {}),
        }),
        path,
      );
      return sent.at(-1)!;
    };
    const hosted = proxy({ VERCEL: '1' });
    for (const [method, path] of [
      ['POST', '/oauth/register'],
      ['GET', '/oauth/authorize?client_id=public-client'],
      ['POST', '/oauth/token'],
      ['POST', '/oauth/revoke'],
      ['POST', '/oauth/device_authorization'],
      ['POST', '/oauth/device'],
    ] as const) {
      const headers = await call(hosted, method, path);
      expect(
        verifyClientIpProof({
          proof: headers.get(CLIENT_IP_PROOF_HEADER),
          secret,
          method,
          pathname: path.split('?')[0]!,
          nowMs: fixedNow,
        }),
        path,
      ).toBe('198.51.100.77');
      expect(headers.has('x-forwarded-for'), path).toBe(false);
      expect(headers.has('x-real-ip'), path).toBe(false);
    }
    for (const [method, path] of [
      ['GET', '/oauth/login'],
      ['GET', '/oauth/consent?request=og_req_x'],
      ['POST', '/oauth/consent'],
    ] as const)
      expect((await call(hosted, method, path)).has(CLIENT_IP_PROOF_HEADER), path).toBe(false);
    // With no platform header to trust, nothing is signed and the caller's own proof is dropped.
    expect((await call(proxy({}), 'POST', '/oauth/register')).has(CLIENT_IP_PROOF_HEADER)).toBe(
      false,
    );
  });
});

describe('first-party /media/:token capability proxy', () => {
  const sampleToken = `v1.${'A'.repeat(50)}.${'B'.repeat(43)}.png`;

  it('registers GET and HEAD for single-segment /media/:token paths and blocks traversal or write methods', () => {
    expect(registeredBackendPath(`/media/${sampleToken}`, 'GET')).toBe(true);
    expect(registeredBackendPath(`/media/${sampleToken}`, 'HEAD')).toBe(true);
    expect(registeredBackendPath(`/media/${sampleToken}?utm_source=chatgpt.com`, 'GET')).toBe(true);
    expect(registeredBackendPath(`/media/${sampleToken}`, 'POST')).toBe(false);
    expect(registeredBackendPath(`/media/${sampleToken}`, 'DELETE')).toBe(false);
    for (const invalid of ['/media/..', '/media/%2Fetc', '/media/a/b', '/media/'])
      expect(registeredBackendPath(invalid, 'GET')).toBe(false);
  });

  it('strips query parameters, cookies, and authorization while preserving private media headers and 302 redirects', async () => {
    const calls: { url: string; headers: Headers; method?: string }[] = [];
    const forward = createForwarder({
      env: { NODE_ENV: 'test', MEDIA_ROUTER_API_URL: backend },
      transport: async () => 'gcp-id-token',
      request: async (url, init) => {
        const headers = new Headers(init?.headers);
        calls.push({ url: String(url), headers, method: init?.method });
        if (String(url).endsWith('.mp4')) {
          return new Response(null, {
            status: 302,
            headers: {
              Location: 'https://storage.example/private-bucket/outputs/a/b.mp4?X-Amz-Signature=ok',
              'Cache-Control': 'private, no-store',
              'Referrer-Policy': 'no-referrer',
              'X-Robots-Tag': 'noindex, nofollow, noarchive',
              'X-Content-Type-Options': 'nosniff',
              'Set-Cookie': 'must-not-forward=1',
            },
          });
        }
        return new Response(new Uint8Array([137, 80, 78, 71]), {
          status: 200,
          headers: {
            'Content-Type': 'image/png',
            'Content-Length': '4',
            'Accept-Ranges': 'bytes',
            'Content-Disposition': 'inline; filename="opengen-11111111.png"',
            'Cache-Control': 'private, no-store',
            'Referrer-Policy': 'no-referrer',
            'X-Robots-Tag': 'noindex, nofollow, noarchive',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "default-src 'none'; sandbox",
            'Cross-Origin-Resource-Policy': 'cross-origin',
            'Set-Cookie': 'must-not-forward=1',
          },
        });
      },
    });

    const imageRes = await forward(
      new Request(`https://opengen.example/media/${sampleToken}?utm_source=chatgpt.com`, {
        method: 'GET',
        headers: {
          cookie: 'og_session=secret',
          authorization: 'Bearer og_live_secret',
          accept: 'image/png,*/*',
        },
      }),
      `/media/${sampleToken}?utm_source=chatgpt.com`,
    );
    expect(imageRes.status).toBe(200);
    expect(calls[0]!.url).toBe(`${backend}/media/${sampleToken}`);
    expect(calls[0]!.headers.has('cookie')).toBe(false);
    expect(calls[0]!.headers.has('authorization')).toBe(false);
    expect(calls[0]!.headers.get('accept')).toBe('image/png,*/*');
    expect(calls[0]!.headers.get('x-serverless-authorization')).toBe('Bearer gcp-id-token');
    expect(imageRes.headers.get('content-type')).toBe('image/png');
    expect(imageRes.headers.get('accept-ranges')).toBe('bytes');
    expect(imageRes.headers.get('cache-control')).toBe('private, no-store');
    expect(imageRes.headers.get('referrer-policy')).toBe('no-referrer');
    expect(imageRes.headers.get('x-robots-tag')).toBe('noindex, nofollow, noarchive');
    expect(imageRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(imageRes.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(imageRes.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect(imageRes.headers.get('set-cookie')).toBeNull();

    const mp4Token = `v1.${'A'.repeat(50)}.${'B'.repeat(43)}.mp4`;
    const redirectRes = await forward(
      new Request(`https://opengen.example/media/${mp4Token}?utm_source=chatgpt.com`, {
        method: 'GET',
        headers: { range: 'bytes=0-100' },
      }),
      `/media/${mp4Token}?utm_source=chatgpt.com`,
    );
    expect(redirectRes.status).toBe(302);
    expect(calls[1]!.url).toBe(`${backend}/media/${mp4Token}`);
    expect(calls[1]!.headers.get('range')).toBe('bytes=0-100');
    expect(redirectRes.headers.get('location')).toBe(
      'https://storage.example/private-bucket/outputs/a/b.mp4?X-Amz-Signature=ok',
    );
    expect(redirectRes.headers.get('content-type')).toBeNull();
    expect(redirectRes.headers.get('cache-control')).toBe('private, no-store');
    expect(redirectRes.headers.get('set-cookie')).toBeNull();
  });

  it('rejects encoded traversal tokens cleanly in the Next.js /media/[token] route handler', async () => {
    for (const bad of ['..', 'a/b']) {
      const getRes = await mediaRouteGet(
        new Request(
          `https://opengen.example/media/${encodeURIComponent(bad)}?utm_source=chatgpt.com`,
        ),
        { params: Promise.resolve({ token: bad }) },
      );
      expect(getRes.status).toBe(404);
      const headRes = await mediaRouteHead(
        new Request(`https://opengen.example/media/${encodeURIComponent(bad)}`, { method: 'HEAD' }),
        { params: Promise.resolve({ token: bad }) },
      );
      expect(headRes.status).toBe(404);
    }
  });
});

describe('direct OAuth /auth/start/:provider proxy route', () => {
  it('registers GET only for /auth/start/{oidc,google,github} and rejects other methods or encoded paths', async () => {
    for (const path of ['/auth/start/oidc', '/auth/start/google', '/auth/start/github']) {
      expect(registeredBackendPath(path, 'GET')).toBe(true);
      expect(registeredBackendPath(`${path}?t=signed-token`, 'GET')).toBe(true);
      expect(nativeRoute(path)).toBeUndefined();
      for (const method of ['POST', 'HEAD', 'OPTIONS', 'PUT', 'PATCH', 'DELETE']) {
        expect(registeredBackendPath(path, method)).toBe(false);
      }
    }
    for (const badPath of [
      '/auth/start/other',
      '/auth/start/google/extra',
      '/auth/start/%67oogle',
      '/auth/start/../login',
      '//attacker.example/auth/start/google',
    ]) {
      expect(registeredBackendPath(badPath, 'GET')).toBe(false);
    }
    // Route handler preserves raw percent-encoding so registeredBackendPath fails closed.
    const encodedRes = await authStartRouteGet(
      new Request('https://opengen.example/auth/start/%67oogle?t=abc', { method: 'GET' }),
    );
    expect(encodedRes.status).toBe(404);
  });

  it('forwards navigation guard headers, client IP proof, cookies, and 303 redirect headers strictly on /auth/start/*', async () => {
    const secret = 'p'.repeat(40);
    const fixedNow = 1_800_000_000_000;
    const calls: { url: string; headers: Headers; method?: string; redirect?: RequestRedirect }[] =
      [];
    const forward = createForwarder({
      env: {
        NODE_ENV: 'test',
        MEDIA_ROUTER_API_URL: backend,
        VERCEL: '1',
        OPENGEN_PROXY_CLIENT_SECRET: secret,
      },
      transport: async () => 'gcp-id-token',
      now: () => fixedNow,
      request: async (url, init) => {
        calls.push({
          url: String(url),
          headers: new Headers(init?.headers),
          method: init?.method,
          redirect: init?.redirect,
        });
        const headers = new Headers({
          location: 'https://accounts.google.com/o/oauth2/v2/auth?state=synthetic',
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
          'x-content-type-options': 'nosniff',
          'x-robots-tag': 'noindex, nofollow',
        });
        headers.append('set-cookie', 'og_login_intent=; HttpOnly; Secure; Max-Age=0');
        headers.append('set-cookie', 'og_oidc=signed-tx; HttpOnly; Secure; SameSite=Lax');
        return new Response(null, { status: 303, headers });
      },
    });

    const startRes = await forward(
      new Request('https://opengen.example/auth/start/google?t=signed-token', {
        method: 'GET',
        headers: {
          cookie: 'og_login_intent=signed',
          'sec-fetch-site': 'same-origin',
          'sec-purpose': 'prefetch',
          purpose: 'prefetch',
          referer: 'https://opengen.example/auth/login',
          'x-vercel-forwarded-for': '198.51.100.77',
        },
      }),
      '/auth/start/google?t=signed-token',
    );
    expect(startRes.status).toBe(303);
    expect(startRes.headers.get('location')).toBe(
      'https://accounts.google.com/o/oauth2/v2/auth?state=synthetic',
    );
    expect(startRes.headers.get('cache-control')).toBe('no-store');
    expect(startRes.headers.get('referrer-policy')).toBe('no-referrer');
    expect(startRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(startRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(startRes.headers.has('content-type')).toBe(false);
    expect(startRes.headers.getSetCookie()).toHaveLength(2);
    expect(calls[0]!.url).toBe(`${backend}/auth/start/google?t=signed-token`);
    expect(calls[0]!.redirect).toBe('manual');
    expect(calls[0]!.headers.get('sec-fetch-site')).toBe('same-origin');
    expect(calls[0]!.headers.get('sec-purpose')).toBe('prefetch');
    expect(calls[0]!.headers.get('purpose')).toBe('prefetch');
    expect(calls[0]!.headers.get('referer')).toBe('https://opengen.example/auth/login');
    expect(calls[0]!.headers.get('cookie')).toBe('og_login_intent=signed');
    expect(
      verifyClientIpProof({
        proof: calls[0]!.headers.get(CLIENT_IP_PROOF_HEADER),
        secret,
        method: 'GET',
        pathname: '/auth/start/google',
        nowMs: fixedNow,
      }),
    ).toBe('198.51.100.77');

    // /auth/login forwards prefetch, navigation-signal, and GPC headers so the backend can reject
    // speculative prefetches, respect Sec-GPC, and classify automated scrapers, while withholding
    // sec-fetch-site / referer.
    await forward(
      new Request('https://opengen.example/auth/login?returnTo=%2Fapp%2Fkeys', {
        method: 'GET',
        headers: {
          cookie: 'og_login_intent=signed',
          'accept-language': 'en-US,en;q=0.9',
          'sec-fetch-site': 'same-origin',
          'sec-fetch-mode': 'navigate',
          'sec-fetch-dest': 'document',
          'sec-fetch-user': '?1',
          'sec-gpc': '1',
          'sec-purpose': 'prefetch',
          purpose: 'prefetch',
          referer: 'https://opengen.example/playground',
        },
      }),
      '/auth/login?returnTo=%2Fapp%2Fkeys',
    );
    expect(calls[1]!.url).toBe(`${backend}/auth/login?returnTo=%2Fapp%2Fkeys`);
    expect(calls[1]!.headers.get('sec-purpose')).toBe('prefetch');
    expect(calls[1]!.headers.get('purpose')).toBe('prefetch');
    expect(calls[1]!.headers.get('accept-language')).toBe('en-US,en;q=0.9');
    expect(calls[1]!.headers.get('sec-fetch-mode')).toBe('navigate');
    expect(calls[1]!.headers.get('sec-fetch-dest')).toBe('document');
    expect(calls[1]!.headers.get('sec-fetch-user')).toBe('?1');
    expect(calls[1]!.headers.get('sec-gpc')).toBe('1');
    expect(calls[1]!.headers.has('sec-fetch-site')).toBe(false);
    expect(calls[1]!.headers.has('referer')).toBe(false);

    // Navigation guard headers are not forwarded on unrelated routes.
    await forward(
      new Request('https://opengen.example/v1/session', {
        headers: {
          'accept-language': 'en-US,en;q=0.9',
          'sec-fetch-site': 'same-origin',
          'sec-fetch-mode': 'cors',
          'sec-fetch-dest': 'empty',
          'sec-fetch-user': '?1',
          'sec-gpc': '1',
          'sec-purpose': 'prefetch',
          purpose: 'prefetch',
          referer: 'https://opengen.example/auth/login',
        },
      }),
      '/v1/session',
    );
    expect(calls[2]!.headers.has('accept-language')).toBe(false);
    expect(calls[2]!.headers.has('sec-fetch-site')).toBe(false);
    expect(calls[2]!.headers.has('sec-fetch-mode')).toBe(false);
    expect(calls[2]!.headers.has('sec-fetch-dest')).toBe(false);
    expect(calls[2]!.headers.has('sec-fetch-user')).toBe(false);
    expect(calls[2]!.headers.has('sec-gpc')).toBe(false);
    expect(calls[2]!.headers.has('sec-purpose')).toBe(false);
    expect(calls[2]!.headers.has('purpose')).toBe(false);
    expect(calls[2]!.headers.has('referer')).toBe(false);
  });

  it('blocks known automated crawlers on /auth/login and /auth/start/* before forwarding to the backend', async () => {
    const backendCalls: string[] = [];
    const forward = createForwarder({
      env: { MEDIA_ROUTER_API_URL: backend },
      transport: async () => 'gcp-id-token',
      request: async (url) => {
        backendCalls.push(String(url));
        return new Response('<html>sign in</html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      },
    });

    for (const [path, ua] of [
      [
        '/auth/login?returnTo=%2Fkling',
        'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      ],
      [
        '/auth/start/google?t=signed',
        'Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)',
      ],
      [
        '/auth/start/github?t=signed',
        'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.0',
      ],
      [
        '/auth/login',
        'Mozilla/5.0 (compatible; SemrushBot/7~bl; +http://www.semrush.com/bot.html)',
      ],
      ['/auth/login?returnTo=%2Fapp%2Fkeys', 'ProngBot/1'],
      [
        '/auth/login?returnTo=%2Fplayground',
        'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; Perplexity-User/1.0',
      ],
      [
        '/auth/login?returnTo=%2Fbilling',
        'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0',
      ],
      [
        '/auth/login',
        'Mozilla/5.0 (X11; U; Linux i686; en-US) AppleWebKit/534.16 (KHTML, like Gecko) Ubuntu/10.10 Chromium/10.0.642.0 Chrome/10.0.642.0 Safari/534.16',
      ],
    ] as const) {
      const res = await forward(
        new Request(`https://opengen.example${path}`, {
          method: 'GET',
          headers: { 'user-agent': ua },
        }),
        path,
      );
      expect(res.status, path).toBe(403);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    }
    expect(backendCalls).toHaveLength(0);

    // Normal browser user agents (including phone brands whose names end in "bot", like Cubot, and
    // headless browser automation used by Playwright E2E) still forward to /auth/login cleanly.
    for (const ua of [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36',
      'Mozilla/5.0 (Linux; Android 14; CUBOT P80) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36',
      'Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/135.0.0.0 Safari/537.36',
    ]) {
      const humanRes = await forward(
        new Request('https://opengen.example/auth/login?returnTo=%2Fbilling', {
          method: 'GET',
          headers: { 'user-agent': ua },
        }),
        '/auth/login?returnTo=%2Fbilling',
      );
      expect(humanRes.status, ua).toBe(200);
    }
    expect(backendCalls).toEqual([
      `${backend}/auth/login?returnTo=%2Fbilling`,
      `${backend}/auth/login?returnTo=%2Fbilling`,
      `${backend}/auth/login?returnTo=%2Fbilling`,
    ]);
  });

  it('blocks cookieless non-same-origin link-harvester requests on /auth/start/* before forwarding and forwards user-agent/fetch-metadata on valid /auth/start/* navigations', async () => {
    const calls: Array<{ url: string; headers: Headers }> = [];
    const forward = createForwarder({
      env: { MEDIA_ROUTER_API_URL: backend },
      transport: async () => 'gcp-id-token',
      request: async (url, init) => {
        calls.push({ url: String(url), headers: new Headers(init?.headers) });
        return new Response(null, {
          status: 303,
          headers: { location: 'https://accounts.google.com/o/oauth2/v2/auth' },
        });
      },
    });

    // Cookieless crawler with spoofed desktop UA and no same-origin /auth/login navigation signal is blocked with 403.
    for (const path of [
      '/auth/start/google?t=expired',
      '/auth/start/github?t=expired',
      '/auth/start/oidc?t=expired',
    ]) {
      const blocked = await forward(
        new Request(`https://opengen.example${path}`, {
          method: 'GET',
          headers: {
            'user-agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36',
          },
        }),
        path,
      );
      expect(blocked.status, path).toBe(403);
      expect(await blocked.json()).toEqual({
        error: {
          code: 'origin_denied',
          message: 'Sign-in continuation requires an active login session from /auth/login.',
        },
      });
      expect(blocked.headers.get('cache-control')).toBe('no-store');
      expect(blocked.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    }
    expect(calls).toHaveLength(0);

    // Cookieless same-origin non-/auth/login or non-navigate requests (e.g., CORS or /playground referer) are also blocked with 403.
    for (const headers of [
      {
        'user-agent': 'Mozilla/5.0 Chrome/157.0.0.0 Safari/537.36',
        'sec-fetch-site': 'same-origin',
        'sec-fetch-mode': 'cors',
        referer: 'https://opengen.example/playground',
      },
      {
        'user-agent': 'Mozilla/5.0 Chrome/157.0.0.0 Safari/537.36',
        'sec-fetch-site': 'same-origin',
        'sec-fetch-mode': 'navigate',
        referer: 'https://opengen.example/playground',
      },
      {
        'user-agent': 'Mozilla/5.0 Chrome/157.0.0.0 Safari/537.36',
        'sec-fetch-site': 'same-origin',
      },
    ]) {
      const rejected = await forward(
        new Request('https://opengen.example/auth/start/google?t=expired', {
          method: 'GET',
          headers,
        }),
        '/auth/start/google?t=expired',
      );
      expect(rejected.status).toBe(403);
      expect(await rejected.json()).toMatchObject({ error: { code: 'origin_denied' } });
    }
    expect(calls).toHaveLength(0);

    // Same-origin browser navigation from /auth/login (even without cookies) forwards cleanly with user-agent & fetch metadata.
    const sameOriginNoCookie = await forward(
      new Request('https://opengen.example/auth/start/google?t=signed', {
        method: 'GET',
        headers: {
          'user-agent': 'Mozilla/5.0 Chrome/157.0.0.0 Safari/537.36',
          'sec-fetch-site': 'same-origin',
          'sec-fetch-mode': 'navigate',
          'sec-fetch-dest': 'document',
          'sec-fetch-user': '?1',
          referer: 'https://opengen.example/auth/login?returnTo=%2Fbilling',
        },
      }),
      '/auth/start/google?t=signed',
    );
    expect(sameOriginNoCookie.status).toBe(303);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.headers.get('user-agent')).toBe('Mozilla/5.0 Chrome/157.0.0.0 Safari/537.36');
    expect(calls[0]!.headers.get('sec-fetch-mode')).toBe('navigate');
    expect(calls[0]!.headers.get('sec-fetch-dest')).toBe('document');
    expect(calls[0]!.headers.get('sec-fetch-user')).toBe('?1');

    // Privacy browsers that strip Referer on same-origin navigate clicks still forward.
    const strippedRefererNavigate = await forward(
      new Request('https://opengen.example/auth/start/google?t=signed', {
        method: 'GET',
        headers: {
          'user-agent': 'Mozilla/5.0 Chrome/157.0.0.0 Safari/537.36',
          'sec-fetch-site': 'same-origin',
          'sec-fetch-mode': 'navigate',
        },
      }),
      '/auth/start/google?t=signed',
    );
    expect(strippedRefererNavigate.status).toBe(303);
    expect(calls).toHaveLength(2);

    // Request carrying og_login_intent cookie forwards even when referer/sec-fetch-site are omitted (e.g. privacy browsers).
    const cookieOnly = await forward(
      new Request('https://opengen.example/auth/start/github?t=signed', {
        method: 'GET',
        headers: {
          cookie: 'og_login_intent=signed',
          'user-agent': 'Mozilla/5.0 Safari/605.1.15',
        },
      }),
      '/auth/start/github?t=signed',
    );
    expect(cookieOnly.status).toBe(303);
    expect(calls).toHaveLength(3);
    expect(calls[2]!.headers.get('user-agent')).toBe('Mozilla/5.0 Safari/605.1.15');
  });

  it('recognizes configured OPENGEN_PUBLIC_URL /auth/login referers when Next.js internal request.url uses a different bind host', async () => {
    const calls: Array<{ url: string; headers: Headers }> = [];
    const forward = createForwarder({
      env: {
        MEDIA_ROUTER_API_URL: backend,
        OPENGEN_PUBLIC_URL: 'http://127.0.0.1:4323',
      },
      transport: async () => 'gcp-id-token',
      request: async (url, init) => {
        calls.push({ url: String(url), headers: new Headers(init?.headers) });
        return new Response(null, {
          status: 303,
          headers: { location: 'https://accounts.google.com/o/oauth2/v2/auth' },
        });
      },
    });

    // Next.js `next start --hostname 127.0.0.1` exposes `http://localhost:4323/...` in request.url
    // while the browser sends `referer: http://127.0.0.1:4323/auth/login`.
    const configuredOriginReferer = await forward(
      new Request('http://localhost:4323/auth/start/oidc?t=signed', {
        method: 'GET',
        headers: {
          'sec-fetch-site': 'same-origin',
          referer: 'http://127.0.0.1:4323/auth/login',
        },
      }),
      '/auth/start/oidc?t=signed',
    );
    expect(configuredOriginReferer.status).toBe(303);
    expect(calls).toHaveLength(1);

    // Untrusted external origins remain rejected at the edge with structured origin_denied.
    const crossOriginReferer = await forward(
      new Request('http://localhost:4323/auth/start/oidc?t=signed', {
        method: 'GET',
        headers: {
          'sec-fetch-site': 'same-origin',
          referer: 'https://attacker.example/auth/login',
        },
      }),
      '/auth/start/oidc?t=signed',
    );
    expect(crossOriginReferer.status).toBe(403);
    expect(await crossOriginReferer.json()).toMatchObject({ error: { code: 'origin_denied' } });
    expect(calls).toHaveLength(1);
  });
});
