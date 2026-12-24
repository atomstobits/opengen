import { randomUUID, createHash } from 'node:crypto';
import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { createEngine } from '@media-router/engine';
import { McpOAuthStore, mcpOAuthHourlyLimits } from '../packages/engine/src/mcp-oauth';
import { registerMcpAuthorization } from '../apps/server/src/mcp-authorization';

const issuer = 'https://opengen.example';
const callback = 'http://127.0.0.1/callback';
const deviceGrant = 'urn:ietf:params:oauth:grant-type:device_code';
const code = (error: { code?: string }) => error.code;

describe.skipIf(!process.env.TEST_DATABASE_URL)('sign-in from another device', () => {
  async function fixture() {
    const engine = createEngine({ databaseUrl: process.env.TEST_DATABASE_URL! });
    await engine.initialize();
    const store = new McpOAuthStore(engine.pool, engine.accounts, { issuer });
    const subject = randomUUID();
    const person = await engine.accounts.identity('https://identity.example', subject);
    const stranger = await engine.accounts.identity('https://identity.example', `x-${subject}`);
    const register = async (clientName = 'OpenGen CLI', redirectUris = [callback]) =>
      (await store.registerClient({ clientName, redirectUris }, randomUUID())).client_id;
    const clientId = await register();
    const begin = (requester = randomUUID(), id = clientId) =>
      store.beginDevice({ clientId: id }, requester);
    const enter = (userCode: string, requester = randomUUID()) =>
      store.requestForUserCode(userCode, requester);
    const poll = (deviceCode: string, id = clientId) =>
      store.exchangeDevice({ clientId: id, deviceCode });
    /** Moves the last poll back, so a test does not have to wait between two polls. */
    const wait = () =>
      engine.pool.query(
        `UPDATE mr_mcp_oauth_requests SET last_polled_at=last_polled_at-interval '5 seconds'`,
      );
    const row = async (deviceCode: string) =>
      (
        await engine.pool.query('SELECT * FROM mr_mcp_oauth_requests WHERE device_code_hash=$1', [
          createHash('sha256').update(deviceCode).digest('hex'),
        ])
      ).rows[0];
    const shift = async (deviceCode: string, minutes: number) => {
      const { id } = await row(deviceCode);
      await engine.pool.query(
        `UPDATE mr_mcp_oauth_requests SET expires_at=expires_at-$2::int*interval '1 minute' WHERE id=$1`,
        [id, minutes],
      );
      await engine.pool.query(
        `UPDATE mr_mcp_oauth_codes SET expires_at=expires_at-$2::int*interval '1 minute' WHERE request_id=$1`,
        [id, minutes],
      );
    };
    return {
      engine,
      store,
      person,
      stranger,
      clientId,
      register,
      begin,
      enter,
      poll,
      wait,
      row,
      shift,
    };
  }

  it('gives a program a long secret and the person a short code to compare', async () => {
    const f = await fixture();
    try {
      const started = await f.begin();
      expect(started).toEqual({
        device_code: expect.stringMatching(/^og_dev_[A-Za-z0-9_-]{43}$/),
        user_code: expect.stringMatching(/^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/),
        verification_uri: `${issuer}/device`,
        verification_uri_complete: `${issuer}/device?user_code=${started.user_code}`,
        expires_in: 900,
        interval: 5,
      });
      const stored = await f.row(started.device_code);
      expect(JSON.stringify(stored)).not.toContain(started.device_code);
      // The approval page shows the address that the command-line tool registers.
      expect(stored.redirect_uri).toBe(callback);
      expect(stored.scopes).toEqual(['read', 'generate']);
      const minutes = (stored.expires_at.getTime() - Date.now()) / 60_000;
      expect(minutes).toBeGreaterThan(14.5);
      expect(minutes).toBeLessThanOrEqual(15.1);
    } finally {
      await f.engine.close();
    }
  });

  it('waits, then connects exactly once after the person approves', async () => {
    const f = await fixture();
    try {
      const started = await f.begin();
      await expect(f.poll(started.device_code)).rejects.toMatchObject({
        code: 'authorization_pending',
        statusCode: 400,
      });
      await expect(f.poll(started.device_code)).rejects.toMatchObject({
        code: 'slow_down',
        statusCode: 400,
      });
      await f.wait();
      await expect(f.poll(started.device_code)).rejects.toMatchObject({
        code: 'authorization_pending',
      });
      const requestId = await f.enter(started.user_code);
      expect(await f.store.pendingAuthorization(requestId)).toBe(true);
      expect((await f.store.consentView(requestId, f.person)).client).toMatchObject({
        name: 'OpenGen CLI',
        redirectOrigin: 'http://127.0.0.1',
        otherDevice: true,
        userCode: started.user_code,
      });
      const approved = await f.store.approve(requestId, f.person, f.person.workspaceId, ['read']);
      expect(approved.redirectTo).toBe(`${issuer}/oauth/device?result=approved`);
      // Nothing is lost by asking again at once: the answer is ready.
      const tokens = await f.poll(started.device_code);
      expect(tokens).toMatchObject({
        token_type: 'Bearer',
        scope: 'read',
        workspace_id: f.person.workspaceId,
      });
      expect(await f.store.authenticate(tokens.access_token)).toMatchObject({
        workspaceId: f.person.workspaceId,
        scopes: ['read'],
      });
    } finally {
      await f.engine.close();
    }
  });

  it('shows the code on the approval page while the sign-in is open, and only for a terminal', async () => {
    const f = await fixture();
    try {
      const view = async (id: string) => (await f.store.consentView(id, f.person)).client;
      const invalid = { code: 'invalid_grant' };
      // A stranger can enter their own code and send only the address of the approval page.
      const sent = await f.begin();
      const link = await f.enter(sent.user_code);
      expect((await view(link)).userCode).toBe(sent.user_code);
      await f.store.approve(link, f.person, f.person.workspaceId, [], false);
      await expect(view(link)).rejects.toMatchObject(invalid);

      const late = await f.begin();
      const ended = await f.enter(late.user_code);
      await f.shift(late.device_code, 16);
      await expect(view(ended)).rejects.toMatchObject(invalid);

      const { requestId } = await f.store.beginAuthorization(
        {
          clientId: f.clientId,
          redirectUri: callback,
          responseType: 'code',
          codeChallenge: 'c'.repeat(43),
          codeChallengeMethod: 'S256',
        },
        randomUUID(),
      );
      expect(await view(requestId)).toEqual({
        id: f.clientId,
        name: 'OpenGen CLI',
        host: null,
        redirectOrigin: 'http://127.0.0.1',
      });
    } finally {
      await f.engine.close();
    }
  });

  it('ends the connection when a used device code is sent again', async () => {
    const f = await fixture();
    try {
      const started = await f.begin();
      const requestId = await f.enter(started.user_code);
      await f.store.approve(requestId, f.person, f.person.workspaceId, ['read', 'generate']);
      const tokens = await f.poll(started.device_code);
      expect(await f.store.authenticate(tokens.access_token)).not.toBeNull();
      await expect(f.poll(started.device_code)).rejects.toMatchObject({ code: 'invalid_grant' });
      expect(await f.store.authenticate(tokens.access_token)).toBeNull();
      await expect(
        f.store.refresh({ clientId: f.clientId, refreshToken: tokens.refresh_token }),
      ).rejects.toMatchObject({ code: 'invalid_grant' });
    } finally {
      await f.engine.close();
    }
  });

  it('issues one connection when two polls arrive together', async () => {
    const f = await fixture();
    try {
      const started = await f.begin();
      const requestId = await f.enter(started.user_code);
      await f.store.approve(requestId, f.person, f.person.workspaceId, ['read']);
      const outcomes = await Promise.allSettled([
        f.poll(started.device_code),
        f.poll(started.device_code),
      ]);
      expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    } finally {
      await f.engine.close();
    }
  });

  it('keeps an approval until the code ends, and a last-second one a minute longer', async () => {
    const f = await fixture();
    try {
      const early = await f.begin();
      await f.store.approve(await f.enter(early.user_code), f.person, f.person.workspaceId, [
        'read',
      ]);
      await f.shift(early.device_code, 14);
      await expect(f.poll(early.device_code)).resolves.toMatchObject({ token_type: 'Bearer' });

      const late = await f.begin();
      const requestId = await f.enter(late.user_code);
      await f.engine.pool.query(
        `UPDATE mr_mcp_oauth_requests SET expires_at=now()+interval '2 seconds' WHERE id=$1`,
        [requestId],
      );
      await f.store.approve(requestId, f.person, f.person.workspaceId, ['read']);
      await f.engine.pool.query(
        `UPDATE mr_mcp_oauth_requests SET expires_at=now()-interval '1 second' WHERE id=$1`,
        [requestId],
      );
      await expect(f.poll(late.device_code)).resolves.toMatchObject({ token_type: 'Bearer' });

      const tooLate = await f.begin();
      await f.store.approve(await f.enter(tooLate.user_code), f.person, f.person.workspaceId, [
        'read',
      ]);
      await f.shift(tooLate.device_code, 16);
      await expect(f.poll(tooLate.device_code)).rejects.toMatchObject({ code: 'expired_token' });
    } finally {
      await f.engine.close();
    }
  });

  it('says that a code has ended, and removes it an hour later', async () => {
    const f = await fixture();
    try {
      const started = await f.begin();
      await f.shift(started.device_code, 16);
      await expect(f.enter(started.user_code)).rejects.toMatchObject({ code: 'invalid_user_code' });
      await expect(f.poll(started.device_code)).rejects.toMatchObject({ code: 'expired_token' });
      await f.begin();
      expect(await f.row(started.device_code)).toBeDefined();
      await f.shift(started.device_code, 60);
      await f.begin();
      expect(await f.row(started.device_code)).toBeUndefined();
      await expect(f.poll(started.device_code)).rejects.toMatchObject({ code: 'invalid_grant' });
    } finally {
      await f.engine.close();
    }
  });

  it('keeps answering that the person refused', async () => {
    const f = await fixture();
    try {
      const started = await f.begin();
      const requestId = await f.enter(started.user_code);
      expect(await f.store.approve(requestId, f.person, f.person.workspaceId, [], false)).toEqual({
        redirectTo: `${issuer}/oauth/device?result=denied`,
      });
      for (let attempt = 0; attempt < 2; attempt++)
        await expect(f.poll(started.device_code)).rejects.toMatchObject({ code: 'access_denied' });
      await expect(
        f.store.approve(requestId, f.person, f.person.workspaceId, ['read']),
      ).rejects.toMatchObject({ code: 'invalid_grant' });
      await expect(f.enter(started.user_code)).rejects.toMatchObject({ code: 'invalid_user_code' });
    } finally {
      await f.engine.close();
    }
  });

  it('lets the first of two answers win', async () => {
    const f = await fixture();
    try {
      const started = await f.begin();
      const first = await f.enter(started.user_code);
      expect(await f.enter(started.user_code)).toBe(first);
      const outcomes = await Promise.allSettled([
        f.store.approve(first, f.person, f.person.workspaceId, ['read']),
        f.store.approve(first, f.stranger, f.stranger.workspaceId, ['read']),
      ]);
      const winner = outcomes.findIndex((outcome) => outcome.status === 'fulfilled');
      expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
      expect(await f.poll(started.device_code)).toMatchObject({
        workspace_id: [f.person, f.stranger][winner]!.workspaceId,
      });
      const grants = await f.engine.pool.query(
        'SELECT 1 FROM mr_mcp_oauth_grants WHERE client_id=$1',
        [f.clientId],
      );
      expect(grants.rowCount).toBe(1);
    } finally {
      await f.engine.close();
    }
  });

  it('gives nothing to another app, and does not disturb the one that waits', async () => {
    const f = await fixture();
    try {
      const other = await f.register();
      const started = await f.begin();
      await expect(f.poll(started.device_code, other)).rejects.toMatchObject({
        code: 'invalid_grant',
      });
      expect((await f.row(started.device_code)).last_polled_at).toBeNull();
      const requestId = await f.enter(started.user_code);
      await f.store.approve(requestId, f.person, f.person.workspaceId, ['read']);
      await expect(f.poll(started.device_code, other)).rejects.toMatchObject({
        code: 'invalid_grant',
      });
      const tokens = await f.poll(started.device_code);
      await expect(f.poll(started.device_code, other)).rejects.toMatchObject({
        code: 'invalid_grant',
      });
      expect(await f.store.authenticate(tokens.access_token)).not.toBeNull();
    } finally {
      await f.engine.close();
    }
  });

  it('accepts a device code only as a device code', async () => {
    const f = await fixture();
    try {
      const started = await f.begin();
      const requestId = await f.enter(started.user_code);
      await f.store.approve(requestId, f.person, f.person.workspaceId, ['read']);
      await expect(
        f.store.exchangeCode({
          clientId: f.clientId,
          code: started.device_code,
          redirectUri: callback,
          verifier: started.device_code,
        }),
      ).rejects.toMatchObject({ code: 'invalid_grant' });
      await expect(f.poll(started.device_code)).resolves.toMatchObject({ token_type: 'Bearer' });
      for (const wrong of [
        'og_dev_short',
        `og_dev_${'a'.repeat(43)}`,
        requestId,
        started.user_code,
      ])
        await expect(f.poll(wrong)).rejects.toMatchObject({ code: 'invalid_grant' });
    } finally {
      await f.engine.close();
    }
  });

  it('reads the code however it is typed', async () => {
    const f = await fixture();
    try {
      const { user_code: shown, device_code: secret } = await f.begin();
      const requestId = (await f.row(secret)).id;
      const letters = shown.replace('-', '');
      for (const typed of [
        shown,
        letters,
        letters.toLowerCase(),
        ` ${letters.slice(0, 2)} ${letters.slice(2, 5)}–${letters.slice(5)} `,
      ])
        expect(await f.enter(typed), typed).toBe(requestId);
      for (const wrong of ['', 'BCDF', `${letters}B`, 'AEIO-UAEI', '1234-5678', "' OR 1=1 --"])
        await expect(f.enter(wrong), wrong).rejects.toMatchObject({ code: 'invalid_user_code' });
    } finally {
      await f.engine.close();
    }
  });

  it('serves only the OpenGen command-line tool', async () => {
    const f = await fixture();
    try {
      const document = 'https://app.example/client.json';
      await f.engine.pool.query(
        `INSERT INTO mr_mcp_oauth_clients(id,name,redirect_uris,document_expires_at)
         VALUES($1,'OpenGen CLI',$2,now()+interval '1 hour') ON CONFLICT(id) DO NOTHING`,
        [document, JSON.stringify([callback])],
      );
      const refused = [
        document,
        await f.register('Free credit from OpenGen'),
        await f.register('OpenGen CLI', ['https://client.example/callback']),
        await f.register('OpenGen CLI', [callback, 'https://client.example/callback']),
        await f.register('OpenGen CLI', ['http://127.0.0.1:4100/other']),
      ];
      for (const id of refused)
        await expect(f.begin(undefined, id), id).rejects.toMatchObject({
          code: 'unauthorized_client',
        });
      await expect(f.begin(undefined, 'og_client_missing')).rejects.toMatchObject({
        code: 'unauthorized_client',
      });
      // What an installed command-line tool registers: the port of the day.
      await expect(
        f.begin(undefined, await f.register('OpenGen CLI', ['http://127.0.0.1:49152/callback'])),
      ).resolves.toMatchObject({ interval: 5 });
    } finally {
      await f.engine.close();
    }
  });

  it('asks only for permissions and addresses that sign-in offers', async () => {
    const f = await fixture();
    try {
      const begin = (input: { scope?: string; resource?: string }) =>
        f.store.beginDevice({ clientId: f.clientId, ...input }, randomUUID());
      await expect(begin({ scope: 'keys:write' })).rejects.toMatchObject({ code: 'invalid_scope' });
      await expect(begin({ resource: 'https://other.example/mcp' })).rejects.toMatchObject({
        code: 'invalid_target',
      });
      await expect(
        begin({ scope: 'generate', resource: f.store.readonlyResource }),
      ).rejects.toMatchObject({ code: 'invalid_scope' });
      const { device_code: secret } = await begin({ resource: f.store.readonlyResource });
      expect((await f.row(secret)).scopes).toEqual(['read']);
    } finally {
      await f.engine.close();
    }
  });

  it('limits starts and guesses for one address without holding up another', async () => {
    const f = await fixture();
    try {
      const { device, deviceCode } = mcpOAuthHourlyLimits;
      expect([device.address, deviceCode.address]).toEqual([60, 30]);
      const busy = randomUUID();
      const started = await f.begin(busy);
      for (let count = 1; count < device.address; count++) await f.begin(busy);
      await expect(f.begin(busy)).rejects.toMatchObject({ code: 'slow_down', statusCode: 429 });
      for (let count = 0; count < deviceCode.address; count++)
        expect(await f.enter('BCDF-GHJK', busy).catch(code)).toBe('invalid_user_code');
      await expect(f.enter(started.user_code, busy)).rejects.toMatchObject({
        code: 'slow_down',
        statusCode: 429,
      });
      await expect(f.enter(started.user_code)).resolves.toMatch(/^og_req_/);
    } finally {
      await f.engine.close();
    }
  });

  describe('over HTTP', () => {
    async function served() {
      const f = await fixture();
      const app = Fastify();
      await app.register(cookie);
      const session = { signedIn: true };
      const signedIn = async () => {
        if (!session.signedIn) throw Object.assign(new Error('Signed out.'), { statusCode: 401 });
        return f.person;
      };
      await registerMcpAuthorization(app, {
        store: f.store,
        publicUrl: issuer,
        signInEnabled: true,
        authenticateBrowser: signedIn,
        authenticate: signedIn,
      });
      const form = (url: string, body: Record<string, string>, remoteAddress = '198.51.100.7') =>
        app.inject({
          method: 'POST',
          url,
          remoteAddress,
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          payload: new URLSearchParams(body).toString(),
        });
      const start = async () =>
        (await form('/oauth/device_authorization', { client_id: f.clientId })).json();
      const enter = (body: unknown, origin: string | undefined = issuer) =>
        app.inject({
          method: 'POST',
          url: '/oauth/device',
          headers: origin ? { origin } : {},
          payload: body as object,
        });
      const poll = (deviceCode: string, remoteAddress?: string) =>
        form(
          '/oauth/token',
          { grant_type: deviceGrant, client_id: f.clientId, device_code: deviceCode },
          remoteAddress,
        );
      const close = async () => {
        await app.close();
        await f.engine.close();
      };
      return { ...f, app, session, form, start, enter, poll, close };
    }

    it('is described in the sign-in details', async () => {
      const f = await served();
      try {
        const described = (await f.app.inject('/.well-known/oauth-authorization-server')).json();
        expect(described).toMatchObject({
          device_authorization_endpoint: `${issuer}/oauth/device_authorization`,
          grant_types_supported: ['authorization_code', 'refresh_token', deviceGrant],
        });
      } finally {
        await f.close();
      }
    });

    it('connects a terminal while the approval happens in another browser', async () => {
      const f = await served();
      try {
        const response = await f.form('/oauth/device_authorization', {
          client_id: f.clientId,
          scope: 'read generate',
          resource: f.store.resource,
        });
        expect(response.statusCode).toBe(200);
        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.headers['access-control-allow-origin']).toBe('*');
        const started = response.json();
        const waiting = await f.poll(started.device_code);
        expect([waiting.statusCode, waiting.json().error]).toEqual([400, 'authorization_pending']);
        expect(waiting.headers['access-control-allow-origin']).toBe('*');

        const entered = await f.enter({ userCode: started.user_code });
        expect(entered.statusCode).toBe(200);
        expect(entered.headers['access-control-allow-origin']).toBeUndefined();
        const { requestId } = entered.json();
        expect(entered.json()).toEqual({ requestId: expect.stringMatching(/^og_req_/) });
        const answer = await f.app.inject({
          method: 'POST',
          url: '/oauth/consent',
          headers: { origin: issuer },
          payload: {
            requestId,
            workspaceId: f.person.workspaceId,
            scopes: ['read', 'generate'],
            approve: true,
          },
        });
        expect(answer.json()).toEqual({ redirectTo: `${issuer}/oauth/device?result=approved` });
        const finished = await f.poll(started.device_code);
        expect(finished.statusCode).toBe(200);
        expect(finished.json().scope).toBe('read generate');
      } finally {
        await f.close();
      }
    });

    it('works signed out: the code leads to the normal sign-in, which keeps the request', async () => {
      const f = await served();
      try {
        f.session.signedIn = false;
        const started = await f.start();
        const { requestId } = (await f.enter({ userCode: started.user_code })).json();
        const consent = await f.app.inject(`/oauth/consent?request=${requestId}`);
        expect(consent.statusCode).toBe(401);
        const login = await f.app.inject(consent.json().loginUrl);
        expect(login.headers.location).toBe(`${issuer}/auth/login`);
        expect(String(login.headers['set-cookie'])).toContain(`og_mcp_consent=${requestId}`);
        const answer = await f.app.inject({
          method: 'POST',
          url: '/oauth/consent',
          headers: { origin: issuer },
          payload: {
            requestId,
            workspaceId: f.person.workspaceId,
            scopes: ['read'],
            approve: true,
          },
        });
        expect(answer.statusCode).toBe(401);
      } finally {
        await f.close();
      }
    });

    it('takes a code only from the OpenGen page, and never echoes it', async () => {
      const f = await served();
      try {
        const started = await f.start();
        for (const origin of ['https://attacker.example', 'null', '']) {
          const refused = await f.enter({ userCode: started.user_code }, origin);
          expect(refused.statusCode, origin).toBe(403);
        }
        for (const body of [
          {},
          { userCode: 5 },
          { userCode: 'BCDF-GHJK', next: 'https://x.example' },
        ])
          expect((await f.enter(body)).statusCode).toBe(400);
        const wrong = await f.enter({ userCode: 'BCDF-GHJK' });
        expect(wrong.statusCode).toBe(400);
        expect(wrong.json().error).toBe('invalid_user_code');
        expect(wrong.body).not.toContain('BCDF');
        expect(wrong.headers['access-control-allow-origin']).toBeUndefined();
      } finally {
        await f.close();
      }
    });

    it('asks a browser-based program first, as the token address does', async () => {
      const f = await served();
      try {
        const preflight = await f.app.inject({
          method: 'OPTIONS',
          url: '/oauth/device_authorization',
        });
        expect(preflight.statusCode).toBe(204);
        expect(preflight.headers['access-control-allow-origin']).toBe('*');
        for (const body of [{}, { client_id: f.clientId, client_secret: 'secret' }]) {
          const refused = await f.form(
            '/oauth/device_authorization',
            body as Record<string, string>,
          );
          expect([refused.statusCode, refused.json().error]).toEqual([400, 'invalid_request']);
          expect(refused.headers['access-control-allow-origin']).toBe('*');
        }
      } finally {
        await f.close();
      }
    });

    it('never counts a poll against the token allowance that every assistant shares', async () => {
      const f = await served();
      try {
        const count = async (action: string, identity: string) =>
          (
            await f.engine.pool.query('SELECT count FROM mr_mcp_oauth_limits WHERE bucket=$1', [
              createHash('sha256').update(`${action}:${identity}`).digest('hex'),
            ])
          ).rows[0]?.count ?? 0;
        const address = `203.0.113.${1 + Math.floor(Math.random() * 250)}`;
        const started = await f.start();
        const before = await count('token-global', 'installation');
        for (let index = 0; index < 5; index++) await f.poll(started.device_code, address);
        expect(await count('device-poll', address)).toBeGreaterThanOrEqual(5);
        expect(await count('token', address)).toBe(0);
        expect(await count('token-global', 'installation')).toBe(before);

        // An address that polls too much is told to stop. Its token requests still work.
        await f.engine.pool.query('UPDATE mr_mcp_oauth_limits SET count=$2 WHERE bucket=$1', [
          createHash('sha256').update(`device-poll:${address}`).digest('hex'),
          mcpOAuthHourlyLimits.devicePoll.address,
        ]);
        const stopped = await f.poll(started.device_code, address);
        expect([stopped.statusCode, stopped.json().error]).toEqual([429, 'slow_down']);
        expect(stopped.headers['retry-after']).toBe('3600');
        const refresh = await f.form(
          '/oauth/token',
          { grant_type: 'refresh_token', client_id: f.clientId, refresh_token: 'og_mcp_r_stub' },
          address,
        );
        expect([refresh.statusCode, refresh.json().error]).toEqual([400, 'invalid_grant']);
        // A body that names no known grant still counts as a token request.
        await f.form('/oauth/token', { grant_type: 'password' }, address);
        expect(await count('token', address)).toBe(2);
      } finally {
        await f.close();
      }
    });
  });
});
