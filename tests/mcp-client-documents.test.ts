import { createHash, randomUUID } from 'node:crypto';
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { createSocket } from 'node:dgram';
import type { LookupAddress } from 'node:dns';
import dns from 'node:dns/promises';
import { syncBuiltinESMExports } from 'node:module';
import type { AddressInfo } from 'node:net';
import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { createEngine, type Principal } from '@media-router/engine';
import { McpOAuthStore } from '../packages/engine/src/mcp-oauth';
import {
  assertClientDocumentUrl,
  readClientDocument,
  type ClientDocumentNetwork,
} from '../packages/engine/src/mcp-client-document';
import { registerMcpAuthorization } from '../apps/server/src/mcp-authorization';

// The app is identified by the address of a JSON document it publishes, so OpenGen reads an address
// that a caller chose. A real web server answers here, behind the guard that production uses. Only
// the DNS answer and the socket's destination are replaced.
const issuer = 'https://opengen.example';
const appUrl = 'https://app.example/oauth/client.json';
const callback = 'https://app.example/callback';
const verifier = 'a'.repeat(43);
const challenge = createHash('sha256').update(verifier).digest('base64url');
const publicAddress: LookupAddress[] = [{ address: '93.184.216.34', family: 4 }];

const details = (change: Record<string, unknown> = {}) => ({
  client_id: appUrl,
  client_name: 'Example App',
  redirect_uris: [callback],
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  token_endpoint_auth_method: 'none',
  ...change,
});
type Answer = (request: IncomingMessage, response: ServerResponse) => void;
const json =
  (body: unknown, headers: Record<string, string> = {}): Answer =>
  (_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json', ...headers });
    response.end(JSON.stringify(body));
  };
async function site(first: Answer = json(details())) {
  const seen: IncomingMessage[] = [];
  let answer = first;
  let addresses = publicAddress;
  const server = createServer((request, response) => {
    seen.push(request);
    answer(request, response);
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const network: ClientDocumentNetwork = {
    resolve: async () => addresses,
    httpsRequest: ((
      url: URL,
      options: { headers: Record<string, string>; signal?: AbortSignal; method: string },
      done: (response: IncomingMessage) => void,
    ) =>
      httpRequest(
        {
          host: '127.0.0.1',
          port: (server.address() as AddressInfo).port,
          path: url.pathname + url.search,
          method: options.method,
          headers: { ...options.headers, host: url.host },
          signal: options.signal,
          agent: false,
        },
        done,
      )) as unknown as ClientDocumentNetwork['httpsRequest'],
  };
  return {
    network,
    seen,
    answer: (next: Answer) => (answer = next),
    resolveTo: (next: LookupAddress[]) => (addresses = next),
    close: () =>
      new Promise<void>((closed) => {
        server.closeAllConnections();
        server.close(() => closed());
      }),
  };
}
async function withSite<T>(answer: Answer, use: (s: Awaited<ReturnType<typeof site>>) => T) {
  const s = await site(answer);
  try {
    return await use(s);
  } finally {
    await s.close();
  }
}

describe('reading the document an app publishes about itself', () => {
  it('reads a valid document, and sends nothing about the person or the installation', () =>
    withSite(json(details()), async (s) => {
      await expect(readClientDocument(appUrl, { network: s.network })).resolves.toMatchObject({
        clientName: 'Example App',
        redirectUris: [callback],
      });
      expect(s.seen).toHaveLength(1);
      expect(s.seen[0]).toMatchObject({ method: 'GET', url: '/oauth/client.json' });
      expect(Object.keys(s.seen[0]!.headers).sort()).toEqual([
        'accept',
        'connection',
        'host',
        'user-agent',
      ]);
      expect(s.seen[0]!.headers.accept).toBe('application/json');
    }));
  it('refuses a document that belongs to another address', () =>
    withSite(json(details()), async (s) => {
      for (const client_id of [
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        `${appUrl}/`,
        'https://APP.example/oauth/client.json',
        undefined,
      ]) {
        s.answer(json(details({ client_id })));
        await expect(
          readClientDocument(appUrl, { network: s.network }),
          String(client_id),
        ).rejects.toMatchObject({
          code: 'invalid_client',
          statusCode: 400,
          message: expect.stringContaining('client_id'),
        });
      }
    }));
  it('never connects to a private address, even when only one of the answers is private', () =>
    withSite(json(details()), async (s) => {
      for (const address of [
        '127.0.0.1',
        '10.0.0.12',
        '172.16.0.1',
        '192.168.1.1',
        '169.254.169.254',
        '100.64.0.1',
        '::1',
        'fd00::1',
        '::ffff:10.0.0.1',
      ]) {
        const answer = { address, family: address.includes(':') ? 6 : 4 };
        for (const answers of [[answer], [...publicAddress, answer]]) {
          s.resolveTo(answers);
          await expect(
            readClientDocument(appUrl, { network: s.network }),
            address,
          ).rejects.toMatchObject({ name: 'McpOAuthError' });
        }
      }
      expect(s.seen).toHaveLength(0);
    }));
  it('does not follow a redirect', () =>
    withSite(
      (request, response) => {
        if (request.url !== '/oauth/client.json') return json(details())(request, response);
        response.writeHead(302, { location: 'https://app.example/elsewhere.json' });
        response.end();
      },
      async (s) => {
        await expect(readClientDocument(appUrl, { network: s.network })).rejects.toMatchObject({
          name: 'McpOAuthError',
        });
        expect(s.seen.map((request) => request.url)).toEqual(['/oauth/client.json']);
      },
    ));
  it('stops reading a document over 5 KB, and accepts one just under it', () =>
    withSite(json(details()), async (s) => {
      const sized = (bytes: number) => {
        const empty = JSON.stringify(details({ note: '' })).length;
        return details({ note: 'x'.repeat(bytes - empty) });
      };
      s.answer(json(sized(5 * 1024)));
      await expect(readClientDocument(appUrl, { network: s.network })).resolves.toBeTruthy();
      s.answer(json(sized(5 * 1024 + 1)));
      await expect(readClientDocument(appUrl, { network: s.network })).rejects.toMatchObject({
        name: 'McpOAuthError',
      });
      // One that never ends is cut off, not collected.
      let stopped: () => void;
      const cut = new Promise<void>((done) => (stopped = done));
      s.answer((_request, response) => {
        response.writeHead(200, { 'content-type': 'application/json' });
        const more = setInterval(() => response.write('x'.repeat(1024)), 1);
        response.on('close', () => {
          clearInterval(more);
          stopped();
        });
      });
      await expect(readClientDocument(appUrl, { network: s.network })).rejects.toMatchObject({
        name: 'McpOAuthError',
      });
      await cut;
    }));
  it('gives up on a slow site, whether it is silent or sends a little at a time', () =>
    withSite(json(details()), async (s) => {
      const silent: Answer = () => undefined;
      const trickle: Answer = (_request, response) => {
        response.writeHead(200, { 'content-type': 'application/json' });
        const more = setInterval(() => response.write(' '), 20);
        response.on('close', () => clearInterval(more));
      };
      for (const answer of [silent, trickle]) {
        s.answer(answer);
        const started = performance.now();
        await expect(
          readClientDocument(appUrl, { network: s.network, timeoutMs: 200 }),
        ).rejects.toMatchObject({ code: 'temporarily_unavailable', statusCode: 503 });
        expect(performance.now() - started).toBeLessThan(2_000);
      }
    }));
  it('gives up after 5 seconds unless told otherwise', () =>
    withSite(json(details()), async (s) => {
      const limit = vi.spyOn(AbortSignal, 'timeout');
      try {
        await readClientDocument(appUrl, { network: s.network });
        expect(limit.mock.calls[0]).toEqual([5_000]);
      } finally {
        limit.mockRestore();
      }
    }));
  it('does not wait for a site that switches to another protocol', () =>
    withSite(json(details()), async (s) => {
      s.answer((request) => {
        request.socket.end(
          'HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: other\r\n\r\n',
        );
      });
      const outcome = await Promise.race([
        readClientDocument(appUrl, { network: s.network, timeoutMs: 200 }).catch(
          (error: { code: string }) => error.code,
        ),
        new Promise((done) => setTimeout(done, 2_000, 'still waiting')),
      ]);
      expect(outcome).toBe('temporarily_unavailable');
    }));
  it('looks names up without holding up the other lookups of the process', async () => {
    // Node runs only a few system lookups at a time, and one cannot be stopped. A name server that
    // never answers would make every provider call and database connection wait for its turn.
    const system = vi.spyOn(dns, 'lookup');
    syncBuiltinESMExports();
    const server = createSocket('udp4');
    const asked: Buffer[] = [];
    let address: number[] | undefined;
    server.on('message', (query, from) => {
      asked.push(query);
      if (!address) return;
      // Repeat the question, and answer it only when it asks for an IPv4 address (type 1).
      const end = query.indexOf(0, 12) + 5;
      const isV4 = query.readUInt16BE(end - 4) === 1;
      const head = Buffer.from(query.subarray(0, 12));
      head.writeUInt16BE(0x8180, 2);
      head.writeUInt16BE(isV4 ? 1 : 0, 6);
      head.writeUInt32BE(0, 8);
      const record = Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, ...address]);
      server.send(
        Buffer.concat([head, query.subarray(12, end), ...(isV4 ? [record] : [])]),
        from.port,
        from.address,
      );
    });
    await new Promise<void>((ready) => server.bind(0, '127.0.0.1', ready));
    try {
      await withSite(json(details()), async (s) => {
        const network: ClientDocumentNetwork = {
          httpsRequest: s.network.httpsRequest,
          dnsServers: [`127.0.0.1:${server.address().port}`],
        };
        const started = performance.now();
        await expect(readClientDocument(appUrl, { network, timeoutMs: 300 })).rejects.toMatchObject(
          { code: 'temporarily_unavailable' },
        );
        expect(performance.now() - started).toBeLessThan(2_000);
        expect(asked.length).toBeGreaterThan(0);
        // It stops asking as soon as the sign-in has its answer.
        const stopped = asked.length;
        await new Promise((done) => setTimeout(done, 1_500));
        expect(asked).toHaveLength(stopped);

        address = [10, 0, 0, 12];
        await expect(readClientDocument(appUrl, { network })).rejects.toMatchObject({
          code: 'temporarily_unavailable',
        });
        expect(s.seen).toHaveLength(0);
        address = [93, 184, 216, 34];
        await expect(readClientDocument(appUrl, { network })).resolves.toMatchObject({
          clientName: 'Example App',
        });
        expect(system).not.toHaveBeenCalled();
      });
    } finally {
      server.close();
      system.mockRestore();
      syncBuiltinESMExports();
    }
  });
  it('refuses anything that is not a usable JSON document', () =>
    withSite(json(details()), async (s) => {
      const text =
        (body: string, type = 'application/json'): Answer =>
        (_request, response) => {
          response.writeHead(200, { 'content-type': type });
          response.end(body);
        };
      const cases: Record<string, Answer> = {
        'not JSON': text('<html></html>'),
        'a list': text('[]'),
        nothing: text(''),
        // Many trusted sites serve text that anyone posted. Few of them serve it as JSON.
        'JSON served as text': text(JSON.stringify(details()), 'text/plain'),
        'no redirect addresses': json(details({ redirect_uris: undefined })),
        'an empty list of redirect addresses': json(details({ redirect_uris: [] })),
        'only sign-in with a shared secret': json(
          details({ token_endpoint_auth_method: 'client_secret_basic' }),
        ),
        'only sign-in with a signed key': json(
          details({ token_endpoint_auth_method: 'private_key_jwt' }),
        ),
        'no authorization code': json(details({ grant_types: ['client_credentials'] })),
        'no code response': json(details({ response_types: ['token'] })),
      };
      for (const [name, answer] of Object.entries(cases)) {
        s.answer(answer);
        await expect(
          readClientDocument(appUrl, { network: s.network }),
          name,
        ).rejects.toMatchObject({ code: 'invalid_client', statusCode: 400 });
      }
    }));
  it('tells a removed document from a site that is only having trouble', () =>
    withSite(json(details()), async (s) => {
      const status =
        (code: number): Answer =>
        (_request, response) => {
          response.writeHead(code, { 'content-type': 'application/json' });
          response.end(JSON.stringify(details()));
        };
      for (const [code, expected] of [
        [404, 'invalid_client'],
        [410, 'invalid_client'],
        [201, 'temporarily_unavailable'],
        [403, 'temporarily_unavailable'],
        [429, 'temporarily_unavailable'],
        [500, 'temporarily_unavailable'],
      ] as const) {
        s.answer(status(code));
        await expect(
          readClientDocument(appUrl, { network: s.network }),
          String(code),
        ).rejects.toMatchObject({ code: expected });
      }
    }));
  it('keeps a copy for as long as the site allows, between 5 minutes and a day', () =>
    withSite(json(details()), async (s) => {
      for (const [cacheControl, seconds] of [
        [undefined, 3_600],
        ['public, max-age=1800', 1_800],
        ['max-age=5', 300],
        ['no-store,no-cache,max-age=0', 300],
        ['no-cache', 300],
        ['public, s-maxage=9000', 3_600],
        ['max-age=99999999999999999999', 86_400],
      ] as const) {
        s.answer(json(details(), cacheControl ? { 'cache-control': cacheControl } : {}));
        await expect(
          readClientDocument(appUrl, { network: s.network }),
          cacheControl,
        ).resolves.toMatchObject({ cacheSeconds: seconds });
      }
    }));
  it('accepts only a plain public HTTPS address, written in its normal form', () => {
    for (const allowed of [
      appUrl,
      'https://claude.ai/oauth/mcp-oauth-client-metadata',
      'https://app.example/client.json?version=2',
      'https://xn--e1awd7f.example/client.json',
    ])
      expect(() => assertClientDocumentUrl(allowed, issuer), allowed).not.toThrow();
    for (const refused of [
      'http://app.example/client.json',
      'https://app.example',
      'https://app.example/',
      'https://app.example:8443/client.json',
      'https://app.example:443/client.json',
      'https://user@app.example/client.json',
      'https://user:secret@app.example/client.json',
      'https://app.example/client.json#',
      'https://app.example/client.json#part',
      'https://app.example/a/../client.json',
      'https://app.example/a/%2e%2e/client.json',
      'https://app.example/./client.json',
      'https://APP.example/client.json',
      'https://app.example\\client.json',
      'https://app.example/client json',
      'https://app.example./client.json',
      'https://93.184.216.34/client.json',
      'https://[2606:4700::1]/client.json',
      'https://2130706433/client.json',
      'https://localhost/client.json',
      'https://intranet/client.json',
      'https://printer.local/client.json',
      'https://metadata.google.internal/client.json',
      `https://app.example/${'a'.repeat(2_048)}`,
      // OpenGen must never ask itself.
      'https://opengen.example/client.json',
      'https://',
    ])
      expect(() => assertClientDocumentUrl(refused, issuer), refused).toThrow(
        expect.objectContaining({ code: 'invalid_client' }),
      );
  });
});

const databaseDescribe = process.env.TEST_DATABASE_URL ? describe : describe.skip;
databaseDescribe('signing in with the address of a client document', () => {
  async function fixture(answer?: Answer, options: { clientIdDocuments?: boolean } = {}) {
    const engine = createEngine({ databaseUrl: process.env.TEST_DATABASE_URL! });
    await engine.initialize();
    const s = await site(answer);
    const store = new McpOAuthStore(engine.pool, engine.accounts, {
      issuer,
      clientDocumentNetwork: s.network,
      ...options,
    });
    const subject = randomUUID();
    const browser = await engine.accounts.identity('https://identity.example', subject);
    const useUpReads = () =>
      engine.pool.query(
        `INSERT INTO mr_mcp_oauth_limits(bucket,window_start,count) VALUES($1,date_trunc('hour',now()),500)
         ON CONFLICT(bucket) DO UPDATE SET window_start=EXCLUDED.window_start,count=500`,
        [createHash('sha256').update('document-global:installation').digest('hex')],
      );
    const reset = () =>
      engine.pool.query('DELETE FROM mr_mcp_oauth_limits WHERE bucket=ANY($1::text[])', [
        ['authorize', 'register', 'document'].map((action) =>
          createHash('sha256').update(`${action}-global:installation`).digest('hex'),
        ),
      ]);
    await reset();
    // Every test has its own address, so tests cannot read each other's stored copy.
    const url = `https://app.example/${subject}/client.json`;
    const document = (change: Record<string, unknown> = {}) =>
      details({ client_id: url, ...change });
    if (!answer) s.answer(json(document()));
    const begin = (change: Record<string, unknown> = {}, requester = subject) =>
      store.beginAuthorization(
        {
          clientId: url,
          redirectUri: callback,
          responseType: 'code',
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
          ...change,
        },
        requester,
      );
    const expireCopy = (hoursAgo: number, id = url) =>
      engine.pool.query(
        `UPDATE mr_mcp_oauth_clients SET document_expires_at=now()-$2::int*interval '1 hour' WHERE id=$1`,
        [id, hoursAgo],
      );
    const expireSignIns = (id = url) =>
      engine.pool.query(
        `UPDATE mr_mcp_oauth_requests SET expires_at=now()-interval '2 hours' WHERE client_id=$1`,
        [id],
      );
    const exists = async (id = url) =>
      Boolean(
        (await engine.pool.query('SELECT 1 FROM mr_mcp_oauth_clients WHERE id=$1', [id])).rowCount,
      );
    const close = async () => {
      await reset();
      await s.close();
      await engine.close();
    };
    return {
      ...{ engine, store, browser, subject, url, s, close },
      ...{ document, begin, expireCopy, expireSignIns, exists, useUpReads, resetReads: reset },
    };
  }
  async function connect(f: Awaited<ReturnType<typeof fixture>>, redirectUri = callback) {
    const { requestId } = await f.begin({ redirectUri });
    const approved = await f.store.approve(requestId, f.browser, f.browser.workspaceId, ['read']);
    return f.store.exchangeCode({
      clientId: f.url,
      code: new URL(approved.redirectTo).searchParams.get('code')!,
      redirectUri,
      verifier,
    });
  }

  it('connects an app that never registered, from sign-in to refresh and revocation', async () => {
    const f = await fixture();
    const app = Fastify();
    await app.register(cookie);
    const actor = async (): Promise<Principal> => f.browser;
    await registerMcpAuthorization(app, {
      store: f.store,
      publicUrl: issuer,
      authenticateBrowser: actor,
      authenticate: actor,
    });
    const form = (url: string, values: Record<string, string>) =>
      app.inject({
        method: 'POST',
        url,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams(values).toString(),
      });
    try {
      expect(
        (await app.inject({ url: '/.well-known/oauth-authorization-server' })).json(),
      ).toMatchObject({
        client_id_metadata_document_supported: true,
        authorization_response_iss_parameter_supported: true,
        // Claude picks a document only when "none" is offered as well.
        token_endpoint_auth_methods_supported: ['none'],
        registration_endpoint: `${issuer}/oauth/register`,
      });
      const authorize = await app.inject({
        url: '/oauth/authorize',
        query: {
          client_id: f.url,
          redirect_uri: callback,
          response_type: 'code',
          code_challenge: challenge,
          code_challenge_method: 'S256',
          state: 'caller-state',
        },
      });
      expect(authorize.statusCode).toBe(302);
      const requestId = new URL(authorize.headers.location!).searchParams.get('request')!;
      const view = await app.inject({ url: '/oauth/consent', query: { request: requestId } });
      expect(view.json().client).toEqual({
        id: f.url,
        name: 'Example App',
        host: 'app.example',
        redirectOrigin: 'https://app.example',
      });
      const approval = await app.inject({
        method: 'POST',
        url: '/oauth/consent',
        headers: { origin: issuer },
        payload: {
          requestId,
          workspaceId: f.browser.workspaceId,
          scopes: ['read'],
          approve: true,
        },
      });
      const returned = new URL(approval.json().redirectTo);
      expect(returned.searchParams.get('state')).toBe('caller-state');
      const tokens = await form('/oauth/token', {
        grant_type: 'authorization_code',
        client_id: f.url,
        code: returned.searchParams.get('code')!,
        redirect_uri: callback,
        code_verifier: verifier,
      });
      expect(tokens.statusCode).toBe(200);
      await expect(f.store.authenticate(tokens.json().access_token)).resolves.toMatchObject({
        workspaceId: f.browser.workspaceId,
        clientId: f.url,
        scopes: ['read'],
      });
      const refreshed = await form('/oauth/token', {
        grant_type: 'refresh_token',
        client_id: f.url,
        refresh_token: tokens.json().refresh_token,
      });
      expect(refreshed.statusCode).toBe(200);
      const { access_token: token } = refreshed.json();
      expect((await form('/oauth/revoke', { client_id: f.url, token })).statusCode).toBe(200);
      await expect(f.store.authenticate(token)).resolves.toBeNull();
      // Only the sign-in reads the document. Tokens never depend on the app's site.
      expect(f.s.seen).toHaveLength(1);
    } finally {
      await app.close();
      await f.close();
    }
  });
  it('names itself in every answer it sends back, for registered apps too', async () => {
    const f = await fixture();
    try {
      const registered = await f.store.registerClient(
        { clientName: 'Registered', redirectUris: [callback] },
        f.subject,
      );
      for (const clientId of [f.url, registered.client_id])
        for (const approve of [true, false]) {
          const { requestId } = await f.begin({ clientId, state: 'kept' });
          const answer = await f.store.approve(
            requestId,
            f.browser,
            f.browser.workspaceId,
            ['read'],
            approve,
          );
          const query = new URL(answer.redirectTo).searchParams;
          expect(query.getAll('iss'), `${clientId} ${approve}`).toEqual([issuer]);
          expect(query.get('state')).toBe('kept');
          expect(query.has(approve ? 'code' : 'error')).toBe(true);
        }
    } finally {
      await f.close();
    }
  });
  it('reads the document once, then again when the copy is out of date', async () => {
    const f = await fixture();
    try {
      await f.begin();
      await f.begin({}, 'another person');
      expect(f.s.seen).toHaveLength(1);
      const moved = 'https://app.example/new-callback';
      f.s.answer(json(f.document({ client_name: 'New name', redirect_uris: [moved] })));
      await f.expireCopy(0);
      const { requestId } = await f.begin({ redirectUri: moved });
      expect(f.s.seen).toHaveLength(2);
      await expect(f.store.consentView(requestId, f.browser)).resolves.toMatchObject({
        client: { name: 'New name' },
      });
      // The app took this address out of its document.
      await expect(f.begin()).rejects.toMatchObject({ code: 'invalid_request' });
    } finally {
      await f.close();
    }
  });
  it('uses its last copy for up to a day while the site is down', async () => {
    const f = await fixture();
    try {
      await f.begin();
      f.s.answer((_request, response) => response.writeHead(500).end());
      await f.expireCopy(23);
      await expect(f.begin()).resolves.toMatchObject({ requestId: expect.any(String) });
      await f.expireCopy(25);
      await expect(f.begin()).rejects.toMatchObject({ statusCode: 503 });
      f.s.answer(json(f.document()));
      await expect(f.begin()).resolves.toMatchObject({ requestId: expect.any(String) });
    } finally {
      await f.close();
    }
  });
  it('stops using its copy as soon as the document is gone or no longer valid', async () => {
    const f = await fixture();
    const withdrawn: Record<string, Answer> = {
      gone: (_request, response) => response.writeHead(404).end(),
      'someone else’s': json(f.document({ client_id: 'https://other.example/client.json' })),
      'without an address OpenGen accepts': json(f.document({ redirect_uris: ['myapp://back'] })),
      'without a usable name': json(f.document({ client_name: 'x'.repeat(121) })),
    };
    try {
      for (const [reason, answer] of Object.entries(withdrawn)) {
        f.s.answer(json(f.document()));
        await expect(f.begin(), reason).resolves.toBeTruthy();
        await f.expireCopy(0);
        f.s.answer(answer);
        await expect(f.begin(), reason).rejects.toMatchObject({ statusCode: 400 });
        // Neither a site that is down nor a used-up limit brings the old copy back.
        f.s.answer((_request, response) => response.writeHead(500).end());
        await expect(f.begin(), reason).rejects.toMatchObject({ statusCode: 503 });
        await f.useUpReads();
        await expect(f.begin(), reason).rejects.toMatchObject({ statusCode: 429 });
        await f.resetReads();
      }
      // The app publishes its document again.
      f.s.answer(json(f.document()));
      await expect(f.begin()).resolves.toBeTruthy();
    } finally {
      await f.close();
    }
  });
  it('holds redirect addresses to the rules for registered apps', async () => {
    const f = await fixture();
    try {
      f.s.answer(
        json(
          f.document({
            redirect_uris: [
              callback,
              'myapp://callback',
              'http://app.example/plain',
              'https://10.0.0.1/private',
              'https://app.example/callback?code=chosen',
            ],
          }),
        ),
      );
      await expect(f.begin()).resolves.toMatchObject({ requestId: expect.any(String) });
      for (const redirectUri of [
        'https://attacker.example/callback',
        `${callback}/more`,
        'myapp://callback',
        'http://app.example/plain',
        'https://10.0.0.1/private',
        'https://app.example/callback?code=chosen',
      ])
        await expect(f.begin({ redirectUri }), redirectUri).rejects.toMatchObject({
          code: 'invalid_request',
        });
      f.s.answer(json(f.document({ redirect_uris: ['myapp://callback'] })));
      await f.expireCopy(0);
      await expect(f.begin()).rejects.toMatchObject({ code: 'invalid_client' });
    } finally {
      await f.close();
    }
  });
  it('names an app without a usable name after its host', async () => {
    const f = await fixture();
    try {
      f.s.answer(json(f.document({ client_name: '  ' })));
      const { requestId } = await f.begin();
      await expect(f.store.consentView(requestId, f.browser)).resolves.toMatchObject({
        client: { name: 'app.example', host: 'app.example' },
      });
      const host = `${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(50)}.example`;
      const clientId = `https://${host}/${randomUUID()}.json`;
      f.s.answer(json(details({ client_id: clientId, client_name: undefined })));
      const long = await f.begin({ clientId });
      await expect(f.store.consentView(long.requestId, f.browser)).resolves.toMatchObject({
        client: { name: host.slice(0, 120), host },
      });
    } finally {
      await f.close();
    }
  });
  it('never reads its own address, or one that can be written in another way', async () => {
    const f = await fixture();
    try {
      for (const clientId of [
        `${issuer}/client.json`,
        'https://app.example/a/../client.json',
        'https://APP.example/client.json',
        'https://app.example/',
      ])
        await expect(f.begin({ clientId }), clientId).rejects.toMatchObject({
          code: 'invalid_client',
        });
      expect(f.s.seen).toHaveLength(0);
    } finally {
      await f.close();
    }
  });
  it('still needs a port on the localhost address of a registered app', async () => {
    const f = await fixture();
    try {
      for (const redirectUris of [
        ['http://localhost/callback'],
        [callback, 'http://localhost/callback'],
      ])
        await expect(
          f.store.registerClient({ redirectUris }, f.subject),
          redirectUris.join(),
        ).rejects.toMatchObject({ code: 'invalid_redirect_uri' });
      const redirectUris = [callback, 'http://localhost:8787/callback'];
      const { client_id: clientId } = await f.store.registerClient({ redirectUris }, f.subject);
      await expect(f.begin({ clientId, redirectUri: redirectUris[1] })).resolves.toBeTruthy();
      await expect(
        f.begin({ clientId, redirectUri: 'http://localhost:8788/callback' }),
      ).rejects.toMatchObject({ code: 'invalid_request' });
    } finally {
      await f.close();
    }
  });
  it('signs in the assistants that publish a document today', async () => {
    // What each site served on 2026-12-22, and the redirect address its assistant sends. Claude Code
    // and Codex listen on a new port each time and publish their address without one.
    const published = {
      'https://claude.ai/oauth/mcp-oauth-client-metadata': {
        document: {
          client_name: 'Claude',
          client_uri: 'https://claude.ai',
          redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
          grant_types: [
            'authorization_code',
            'refresh_token',
            'urn:ietf:params:oauth:grant-type:jwt-bearer',
          ],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
        },
        sends: ['https://claude.ai/api/mcp/auth_callback'],
        host: 'claude.ai',
        assistant: 'claude',
      },
      'https://claude.ai/oauth/claude-code-client-metadata': {
        document: {
          client_name: 'Claude Code',
          client_uri: 'https://claude.ai',
          redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'],
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          application_type: 'native',
          token_endpoint_auth_method: 'none',
        },
        sends: ['http://localhost:59158/callback', 'http://127.0.0.1:59158/callback'],
        host: 'claude.ai',
        assistant: 'claude_code',
      },
      'https://chatgpt.com/oauth/client.json': {
        document: {
          client_uri: 'https://chatgpt.com/',
          redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
          client_name: 'ChatGPT',
          token_endpoint_auth_method: 'private_key_jwt',
          token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
          grant_types: [
            'authorization_code',
            'refresh_token',
            'urn:ietf:params:oauth:grant-type:jwt-bearer',
          ],
          response_types: ['code'],
          token_endpoint_auth_signing_alg: 'RS256',
          jwks_uri: 'https://chatgpt.com/oauth/jwks.json',
        },
        sends: ['https://chatgpt.com/connector_platform_oauth_redirect'],
        host: 'chatgpt.com',
        assistant: 'chatgpt',
      },
      'https://chatgpt.com/oauth/codex/client.json': {
        document: {
          client_uri: 'https://chatgpt.com/codex',
          application_type: 'native',
          redirect_uris: ['http://127.0.0.1/callback', 'http://localhost/callback'],
          token_endpoint_auth_method: 'none',
          token_endpoint_auth_methods_supported: ['none'],
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          client_name: 'Codex',
        },
        sends: ['http://127.0.0.1:59158/callback'],
        host: 'chatgpt.com',
        assistant: 'codex',
      },
      'https://vscode.dev/oauth/client-metadata.json': {
        document: {
          client_name: 'Visual Studio Code',
          grant_types: [
            'authorization_code',
            'refresh_token',
            'urn:ietf:params:oauth:grant-type:device_code',
          ],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
          application_type: 'native',
          client_uri: 'https://vscode.dev/product',
          redirect_uris: ['http://127.0.0.1:33418/', 'https://vscode.dev/redirect'],
        },
        sends: ['http://127.0.0.1:33418/', 'https://vscode.dev/redirect'],
        host: 'vscode.dev',
        assistant: 'vscode',
      },
    };
    const f = await fixture();
    try {
      for (const [clientId, { document, sends, host, assistant }] of Object.entries(published)) {
        f.s.answer(json({ client_id: clientId, ...document }));
        for (const redirectUri of sends) {
          const { requestId, ...begun } = await f.begin({ clientId, redirectUri });
          expect(begun.assistant, clientId).toBe(assistant);
          expect(await f.store.authorizationAssistant(requestId), clientId).toBe(assistant);
          await expect(f.store.consentView(requestId, f.browser), clientId).resolves.toMatchObject({
            client: { host, name: document.client_name },
          });
        }
      }
      // Any port, but only on this computer and only the published path.
      const clientId = 'https://claude.ai/oauth/claude-code-client-metadata';
      for (const redirectUri of [
        'http://localhost:59158/other',
        'http://localhost:0/callback',
        'http://localhost:59158/callback?code=chosen',
        'http://localhost.evil.example:59158/callback',
        'http://app.localhost:59158/callback',
        'https://localhost:59158/callback',
      ])
        await expect(f.begin({ clientId, redirectUri }), redirectUri).rejects.toMatchObject({
          code: 'invalid_request',
        });
    } finally {
      await f.engine.pool.query(
        'DELETE FROM mr_mcp_oauth_requests WHERE client_id=ANY($1::text[])',
        [Object.keys(published)],
      );
      await f.engine.pool.query('DELETE FROM mr_mcp_oauth_clients WHERE id=ANY($1::text[])', [
        Object.keys(published),
      ]);
      await f.close();
    }
  });
  it('gives each address 30 reads an hour, and never holds up an app it already knows', async () => {
    const f = await fixture((_request, response) => response.writeHead(500).end());
    try {
      const unknown = () =>
        f
          .begin({ clientId: `https://app.example/${randomUUID()}.json` })
          .catch((error: { code: string }) => error.code);
      for (let index = 0; index < 30; index++)
        expect(await unknown()).toBe('temporarily_unavailable');
      for (let index = 0; index < 5; index++) expect(await unknown()).toBe('slow_down');
      expect(f.s.seen).toHaveLength(30);
      // The five that were refused took nothing from everyone else.
      const installation = await f.engine.pool.query<{ count: number }>(
        'SELECT count FROM mr_mcp_oauth_limits WHERE bucket=$1',
        [createHash('sha256').update('document-global:installation').digest('hex')],
      );
      expect(installation.rows).toEqual([{ count: 30 }]);
      f.s.answer(json(f.document()));
      await expect(f.begin()).rejects.toMatchObject({ statusCode: 429 });
      await expect(f.begin({}, 'another person')).resolves.toBeTruthy();
      await expect(f.begin()).resolves.toBeTruthy();
      await f.expireCopy(1);
      await expect(f.begin()).resolves.toBeTruthy();
      // Registered apps are not read from anywhere.
      const registered = await f.store.registerClient({ redirectUris: [callback] }, f.subject);
      await expect(f.begin({ clientId: registered.client_id })).resolves.toBeTruthy();
      expect(f.s.seen).toHaveLength(31);
    } finally {
      await f.close();
    }
  });
  it('stops at 500 reads an hour for the whole installation', async () => {
    const f = await fixture();
    try {
      await f.begin();
      await f.useUpReads();
      await expect(
        f.begin({ clientId: 'https://app.example/one-too-many.json' }, 'another person'),
      ).rejects.toMatchObject({ statusCode: 429 });
      expect(f.s.seen).toHaveLength(1);
    } finally {
      await f.close();
    }
  });
  it('removes a stored copy a day after it runs out, unless someone approved the app', async () => {
    const f = await fixture();
    try {
      const store = async (name: string) => {
        const clientId = `https://app.example/${f.subject}/${name}.json`;
        f.s.answer(json(details({ client_id: clientId })));
        await f.begin({ clientId });
        return clientId;
      };
      const unapproved = await store('unapproved');
      const recent = await store('recent');
      const signingIn = await store('signing-in');
      f.s.answer(json(f.document()));
      await connect(f);
      for (const id of [unapproved, recent, f.url]) await f.expireSignIns(id);
      for (const id of [unapproved, signingIn, f.url]) await f.expireCopy(26, id);
      // A sign-in that is starting may still use this one, which ran out a day ago.
      await f.expireCopy(24, recent);
      await store('next');
      expect(await f.exists(unapproved)).toBe(false);
      for (const id of [recent, signingIn, f.url]) expect(await f.exists(id), id).toBe(true);
      // Coming back needs nothing from the person: the document is read again.
      f.s.answer(json(details({ client_id: unapproved })));
      await expect(f.begin({ clientId: unapproved })).resolves.toBeTruthy();
    } finally {
      await f.close();
    }
  });
  it('does not let stored copies use up the 5,000 places for registered apps', async () => {
    const f = await fixture();
    const filler = `https://filler.example/${randomUUID()}/`;
    try {
      await f.engine.pool.query(
        `INSERT INTO mr_mcp_oauth_clients(id,name,redirect_uris,document_expires_at)
         SELECT $1||n,'Filler','[]',now()+interval '1 hour' FROM generate_series(1,5000) n`,
        [filler],
      );
      await expect(
        f.store.registerClient({ redirectUris: [callback] }, f.subject),
      ).resolves.toMatchObject({ client_id: expect.stringMatching(/^og_client_/) });
    } finally {
      await f.engine.pool.query('DELETE FROM mr_mcp_oauth_clients WHERE starts_with(id,$1)', [
        filler,
      ]);
      await f.close();
    }
  });
  it('can be switched off, and then neither offers nor reads documents', async () => {
    const f = await fixture(undefined, { clientIdDocuments: false });
    const setting = process.env.OPENGEN_CLIENT_ID_DOCUMENTS_ENABLED;
    try {
      for (const [value, offered] of [
        [undefined, true],
        ['true', true],
        ['false', false],
      ] as const) {
        if (value === undefined) delete process.env.OPENGEN_CLIENT_ID_DOCUMENTS_ENABLED;
        else process.env.OPENGEN_CLIENT_ID_DOCUMENTS_ENABLED = value;
        const { mcpOAuth } = createEngine({ pool: f.engine.pool, databaseUrl: '' });
        expect('client_id_metadata_document_supported' in mcpOAuth.metadata(), value).toBe(offered);
      }
      expect(f.store.metadata()).not.toHaveProperty('client_id_metadata_document_supported');
      // This app connected before the switch. Its copy may be old, and is not read again now.
      const before = new McpOAuthStore(f.engine.pool, f.engine.accounts, {
        issuer,
        clientDocumentNetwork: f.s.network,
      });
      await before.beginAuthorization(
        {
          clientId: f.url,
          redirectUri: callback,
          responseType: 'code',
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
        },
        f.subject,
      );
      await expect(f.begin()).rejects.toMatchObject({
        code: 'invalid_request',
        message: expect.stringContaining('connect it again'),
      });
      expect(f.s.seen).toHaveLength(1);
      const registered = await f.store.registerClient({ redirectUris: [callback] }, f.subject);
      const { requestId } = await f.begin({ clientId: registered.client_id });
      await expect(f.store.consentView(requestId, f.browser)).resolves.toMatchObject({
        client: { id: registered.client_id, name: 'MCP client', host: null },
      });
    } finally {
      if (setting === undefined) delete process.env.OPENGEN_CLIENT_ID_DOCUMENTS_ENABLED;
      else process.env.OPENGEN_CLIENT_ID_DOCUMENTS_ENABLED = setting;
      await f.close();
    }
  });

  it('auto-skips consent on repeat authorize for verified remote document clients with an active covering grant and enforces all safety guardrails', async () => {
    const f = await fixture();
    const other = await f.engine.accounts.identity('https://identity.example', randomUUID());
    const events: Array<{
      name: string;
      distinctId?: string;
      properties?: Record<string, unknown>;
    }> = [];
    const app = Fastify();
    await app.register(cookie);
    await registerMcpAuthorization(app, {
      store: f.store,
      publicUrl: issuer,
      signInEnabled: true,
      authenticateBrowser: async (request) => {
        if (request.headers['x-test-actor'] === 'other') return other;
        if (request.headers['x-test-actor'] === 'browser') return f.browser;
        throw Object.assign(new Error('unauthenticated'), { statusCode: 401 });
      },
      authenticate: async () => f.browser,
      onTelemetryEvent: (event) => {
        events.push(event);
      },
    });
    try {
      // 1. pendingAuthorizationSummary identifies verified remote document clients as combined-login eligible.
      const first = await f.begin({ scope: 'read' });
      const summary = await f.store.pendingAuthorizationSummary(first.requestId);
      expect(summary).toMatchObject({
        requestId: first.requestId,
        assistant: 'other',
        requestedScopes: ['read'],
        eligibleForCombinedLoginConsent: true,
        client: {
          id: f.url,
          name: 'Example App',
          host: 'app.example',
          redirectOrigin: 'https://app.example',
          isLocal: false,
          isConfirmed: true,
          otherDevice: false,
        },
      });
      // consentView also exposes assistant for client-side telemetry.
      await expect(f.store.consentView(first.requestId, f.browser)).resolves.toMatchObject({
        assistant: 'other',
      });

      // 2. Without any existing grant yet, GET /oauth/authorize still sends a signed-in user to /oauth/consent.
      const authorizePath = (extra = '') =>
        `/oauth/authorize?client_id=${encodeURIComponent(f.url)}&redirect_uri=${encodeURIComponent(callback)}&response_type=code&code_challenge=${challenge}&code_challenge_method=S256${extra}`;
      const beforeGrant = await app.inject({
        url: authorizePath('&scope=read'),
        headers: { 'x-test-actor': 'browser' },
      });
      expect(beforeGrant.statusCode).toBe(302);
      expect(beforeGrant.headers.location).toMatch(
        new RegExp(`^${issuer.replace('.', '\\.')}/oauth/consent\\?request=og_req_`),
      );

      // Approve only `read` scope on the first request.
      await f.store.approve(first.requestId, f.browser, f.browser.workspaceId, ['read']);

      // 3. Re-authorizing with the same/subset scope (`read`) auto-skips consent and redirects straight to the client callback.
      events.length = 0;
      const autoSkipped = await app.inject({
        url: authorizePath('&scope=read&state=reconnect-1'),
        headers: { 'x-test-actor': 'browser' },
      });
      expect(autoSkipped.statusCode).toBe(302);
      const skippedUrl = new URL(autoSkipped.headers.location as string);
      expect(skippedUrl.origin).toBe('https://app.example');
      expect(skippedUrl.pathname).toBe('/callback');
      expect(skippedUrl.searchParams.get('state')).toBe('reconnect-1');
      expect(skippedUrl.searchParams.get('code')).toMatch(/^og_code_/);
      expect(events).toContainEqual(
        expect.objectContaining({
          name: 'mcp_oauth_consent_approved',
          distinctId: f.browser.workspaceId,
          properties: expect.objectContaining({
            scopes: 'read',
            approval_mode: 'existing_grant',
          }),
        }),
      );

      // 4. Requesting a broader scope (`read generate`) MUST NOT auto-skip when the active grant only covers `read`.
      const broader = await app.inject({
        url: authorizePath('&scope=read%20generate'),
        headers: { 'x-test-actor': 'browser' },
      });
      expect(broader.statusCode).toBe(302);
      expect(broader.headers.location).toContain('/oauth/consent?request=');

      // 5. Explicit prompt=consent MUST bypass auto-skip even when an active covering grant exists.
      const forcedPrompt = await app.inject({
        url: authorizePath('&scope=read&prompt=consent'),
        headers: { 'x-test-actor': 'browser' },
      });
      expect(forcedPrompt.statusCode).toBe(302);
      expect(forcedPrompt.headers.location).toContain('/oauth/consent?request=');

      // 6. Another signed-in user without a grant MUST NOT auto-skip.
      const otherUser = await app.inject({
        url: authorizePath('&scope=read'),
        headers: { 'x-test-actor': 'other' },
      });
      expect(otherUser.statusCode).toBe(302);
      expect(otherUser.headers.location).toContain('/oauth/consent?request=');

      // 7. Unconfirmed DCR clients and localhost document clients NEVER auto-skip or qualify for combined-login auto-consent.
      const dcr = await f.store.registerClient(
        { clientName: 'Unconfirmed DCR', redirectUris: [callback] },
        f.subject,
      );
      const dcrReq = await f.begin({ clientId: dcr.client_id, scope: 'read' });
      expect(
        (await f.store.pendingAuthorizationSummary(dcrReq.requestId))
          ?.eligibleForCombinedLoginConsent,
      ).toBe(false);
      await expect(
        f.store.tryAutoApproveFromCombinedLogin(dcrReq.requestId, f.browser),
      ).resolves.toBeNull();
      await f.store.approve(dcrReq.requestId, f.browser, f.browser.workspaceId, ['read']);
      const dcrSecond = await f.begin({ clientId: dcr.client_id, scope: 'read' });
      await expect(
        f.store.tryAutoApproveExistingGrant(dcrSecond.requestId, f.browser),
      ).resolves.toBeNull();

      const localDocUrl = `https://app.example/${f.subject}/local-cli.json`;
      f.s.answer(
        json(
          details({
            client_id: localDocUrl,
            client_name: 'Local CLI',
            redirect_uris: ['http://127.0.0.1/callback'],
          }),
        ),
      );
      const localReq = await f.begin({
        clientId: localDocUrl,
        redirectUri: 'http://127.0.0.1:54321/callback',
        scope: 'read',
      });
      expect(
        (await f.store.pendingAuthorizationSummary(localReq.requestId))
          ?.eligibleForCombinedLoginConsent,
      ).toBe(false);
      await expect(
        f.store.tryAutoApproveFromCombinedLogin(localReq.requestId, f.browser),
      ).resolves.toBeNull();

      // 8. Combined-login auto-approval succeeds for a single-workspace user on a verified remote client.
      f.s.answer(json(f.document()));
      const combinedReq = await f.begin({ scope: 'read generate' });
      const combinedDecision = await f.store.tryAutoApproveFromCombinedLogin(
        combinedReq.requestId,
        f.browser,
      );
      expect(combinedDecision).toMatchObject({
        workspaceId: f.browser.workspaceId,
        scopes: ['read', 'generate'],
      });
      expect(new URL(combinedDecision!.redirectTo).searchParams.get('code')).toMatch(/^og_code_/);
      // Pending summary returns null once completed.
      await expect(f.store.pendingAuthorizationSummary(combinedReq.requestId)).resolves.toBeNull();

      // 9. Multi-workspace users NEVER auto-approve on either combined-login or existing-grant reconnects.
      const secondWsId = `team-${randomUUID()}`;
      await f.engine.pool.query(
        'INSERT INTO mr_workspaces(id,name,available_micros) VALUES($1,$2,0)',
        [secondWsId, 'Second Studio'],
      );
      await f.engine.pool.query(
        `INSERT INTO mr_memberships(id,workspace_id,issuer,subject,role,accepted_at)
         VALUES($1,$2,$3,$4,'admin',now())`,
        [randomUUID(), secondWsId, f.browser.identity!.issuer, f.browser.identity!.subject],
      );
      const multiWsReq = await f.begin({ scope: 'read' });
      await expect(
        f.store.tryAutoApproveExistingGrant(multiWsReq.requestId, f.browser),
      ).resolves.toBeNull();
      await expect(
        f.store.tryAutoApproveFromCombinedLogin(multiWsReq.requestId, f.browser),
      ).resolves.toBeNull();

      // 10. Silent reconnects lock and reuse the covering grant row, preserving its grant_id and
      // original 180-day approval deadline (never creating a duplicate grant or resetting created_at).
      const otherGrantReq = await f.begin({ scope: 'read' });
      await f.store.approve(otherGrantReq.requestId, other, other.workspaceId, ['read']);
      const originalGrantId = (await f.store.grants(other))[0]!.id;
      const originalCreatedAt = new Date(Date.now() - 175 * 24 * 60 * 60 * 1000);
      await f.engine.pool.query(
        `UPDATE mr_mcp_oauth_grants SET created_at=$2, expires_at=now()+interval '2 days' WHERE id=$1`,
        [originalGrantId, originalCreatedAt.toISOString()],
      );
      const nearCeilingReq = await f.begin({ scope: 'read' });
      const nearCeilingRes = await f.store.tryAutoApproveExistingGrant(
        nearCeilingReq.requestId,
        other,
      );
      expect(nearCeilingRes).not.toBeNull();
      const reusedRow = (
        await f.engine.pool.query<{ id: string; created_at: Date; expires_at: Date }>(
          `SELECT g.id, g.created_at, g.expires_at
           FROM mr_mcp_oauth_codes oc
           JOIN mr_mcp_oauth_grants g ON g.id=oc.grant_id
           WHERE oc.request_id=$1`,
          [nearCeilingReq.requestId],
        )
      ).rows[0]!;
      expect(reusedRow.id).toBe(originalGrantId);
      expect(Math.abs(reusedRow.created_at.getTime() - originalCreatedAt.getTime())).toBeLessThan(
        1000,
      );
      const maxDeadlineMs = originalCreatedAt.getTime() + 180 * 24 * 60 * 60 * 1000;
      expect(reusedRow.expires_at.getTime()).toBeLessThanOrEqual(maxDeadlineMs + 1000);
      expect(reusedRow.expires_at.getTime()).toBeGreaterThan(maxDeadlineMs - 5000);

      // Once the original 180-day approval deadline has passed, silent reconnect refuses and requires fresh consent.
      await f.engine.pool.query(
        `UPDATE mr_mcp_oauth_grants SET created_at=now()-interval '180 days', expires_at=now()+interval '1 day' WHERE id=$1`,
        [originalGrantId],
      );
      const pastCeilingReq = await f.begin({ scope: 'read' });
      await expect(
        f.store.tryAutoApproveExistingGrant(pastCeilingReq.requestId, other),
      ).resolves.toBeNull();

      // 11. Revoking the covering grant invalidates BOTH an already-issued silent-reconnect code AND future silent reconnects.
      await f.engine.pool.query(
        `UPDATE mr_mcp_oauth_grants SET created_at=now(), expires_at=now()+interval '30 days' WHERE id=$1`,
        [originalGrantId],
      );
      const beforeRevokeReq = await f.begin({ scope: 'read' });
      const beforeRevokeRes = await f.store.tryAutoApproveExistingGrant(
        beforeRevokeReq.requestId,
        other,
      );
      expect(beforeRevokeRes).not.toBeNull();
      const silentCode = new URL(beforeRevokeRes!.redirectTo).searchParams.get('code')!;
      await f.store.revokeGrant(other, originalGrantId);
      await expect(
        f.store.exchangeCode({
          clientId: f.url,
          code: silentCode,
          redirectUri: callback,
          verifier,
        }),
      ).rejects.toMatchObject({ code: 'invalid_grant' });
      const afterRevokeReq = await f.begin({ scope: 'read' });
      await expect(
        f.store.tryAutoApproveExistingGrant(afterRevokeReq.requestId, other),
      ).resolves.toBeNull();
    } finally {
      await app.close();
      await f.close();
    }
  });
});
