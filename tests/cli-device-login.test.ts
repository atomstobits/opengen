import { chmod, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCommand } from '../apps/cli/src/index';
import { browserLogin } from '../apps/cli/src/login';
import { cannotOpenBrowser } from '../apps/cli/src/device-login';

// Never open a real browser from a test. `browser` says how the program that opens one ends.
const browser = vi.hoisted(() => ({
  outcome: ['error', new Error('ENOENT')] as [string, unknown],
}));
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  spawn: () => {
    const child = Object.assign(new EventEmitter(), { unref: () => {} });
    setImmediate(() => child.emit(...browser.outcome));
    return child;
  },
}));

const baseUrl = 'https://opengen.example';
const deviceGrant = 'urn:ietf:params:oauth:grant-type:device_code';
const deviceCode = `og_dev_${'d'.repeat(43)}`;
const accessToken = `og_mcp_a_${'a'.repeat(43)}`;
const refreshToken = `og_mcp_r_${'a'.repeat(43)}`;
const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(value, { status, headers });
const jsonType = { 'content-type': 'application/json' };
const refused = (error: string, status = 400) => json({ error, error_description: 'x' }, status);
const connected = () =>
  json({
    access_token: accessToken,
    refresh_token: refreshToken,
    token_type: 'Bearer',
    expires_in: 3600,
    scope: 'read generate',
    workspace_id: 'team-studio',
  });
/** The headers and half of the answer arrive, and then the connection breaks. */
const broken = (whole: Response) => {
  const half = new TextEncoder().encode('{"error":"authoriz');
  const body = new ReadableStream<Uint8Array>({
    start: (stream) => stream.enqueue(half),
    pull: (stream) => stream.error(new TypeError('terminated')),
  });
  return new Response(body, { status: whole.status, headers: whole.headers });
};
const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

/** A gateway that answers polls from a list, and a clock that moves only when the tool sleeps. */
async function fixture({
  answers = [connected],
  started = {},
  oldServer = false,
}: {
  answers?: (() => Response)[];
  started?: Record<string, unknown>;
  oldServer?: boolean;
} = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'opengen-device-login-'));
  directories.push(directory);
  const profilePath = join(directory, 'opengen', 'auth.json');
  const pendingPath = join(directory, 'opengen', 'login-pending.json');
  const calls: { path: string; body: string }[] = [];
  const pauses: number[] = [];
  const notices: string[] = [];
  const whilePending: string[] = [];
  const request: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe(baseUrl);
    expect(init?.redirect).toBe('error');
    const body = String(init?.body ?? '');
    calls.push({ path: url.pathname, body });
    if (url.pathname === '/.well-known/oauth-protected-resource/mcp')
      return json({
        resource: `${baseUrl}/mcp`,
        authorization_servers: [baseUrl],
        bearer_methods_supported: ['header'],
      });
    if (url.pathname === '/.well-known/oauth-authorization-server')
      return json({
        issuer: baseUrl,
        authorization_endpoint: `${baseUrl}/oauth/authorize`,
        token_endpoint: `${baseUrl}/oauth/token`,
        registration_endpoint: `${baseUrl}/oauth/register`,
        revocation_endpoint: `${baseUrl}/oauth/revoke`,
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
        scopes_supported: ['read', 'generate'],
        grant_types_supported: [
          'authorization_code',
          'refresh_token',
          ...(oldServer ? [] : [deviceGrant]),
        ],
        ...(oldServer
          ? {}
          : { device_authorization_endpoint: `${baseUrl}/oauth/device_authorization` }),
      });
    if (url.pathname === '/oauth/register') return json({ client_id: 'og_client_fixture' }, 201);
    if (url.pathname === '/oauth/device_authorization')
      return json({
        device_code: deviceCode,
        user_code: 'WDJB-MJHT',
        verification_uri: `${baseUrl}/device`,
        verification_uri_complete: `${baseUrl}/device?user_code=WDJB-MJHT`,
        expires_in: 900,
        interval: 5,
        ...started,
      });
    if (url.pathname === '/oauth/token') {
      if (!body.includes('grant_type=urn')) return connected();
      whilePending.push(await readFile(pendingPath, 'utf8').catch(() => ''));
      const answer = answers.length > 1 ? answers.shift()! : answers[0]!;
      return answer();
    }
    throw new Error(`Unexpected request to ${url.pathname}. Never call a generation provider.`);
  };
  let clock = Date.now();
  const options = {
    env: { NODE_ENV: 'test' as const, OPENGEN_API_URL: baseUrl },
    profilePath,
    request,
    interactive: true,
    onNotice: (text: string) => void notices.push(text),
    now: () => clock,
    sleep: async (milliseconds: number) => {
      pauses.push(milliseconds / 1000);
      clock += milliseconds;
    },
  };
  const advance = (milliseconds: number) => (clock += milliseconds);
  const polls = () => calls.filter((call) => call.path === '/oauth/token');
  return {
    options,
    profilePath,
    pendingPath,
    answers,
    calls,
    pauses,
    notices,
    whilePending,
    polls,
    advance,
  };
}
const pending = () => refused('authorization_pending');
const instructions = `To sign in, open this link on any device:
  ${baseUrl}/device?user_code=WDJB-MJHT
Check that the page shows this code: WDJB-MJHT
Waiting for your approval. The code works for 15 minutes.`;
const forScripts = `create an API key at ${baseUrl}/app/keys and set OPENGEN_API_KEY`;

describe('opengen login --device', () => {
  it('shows a link and a code, waits, and saves a private login', async () => {
    const f = await fixture({ answers: [pending, pending, connected] });
    const result = await runCommand(['login', '--device'], f.options);
    expect(f.notices).toEqual([instructions]);
    expect(f.pauses).toEqual([5, 5]);
    expect(result).toMatchObject({ connected: true, workspaceId: 'team-studio', baseUrl });
    const shown = JSON.stringify([result, f.notices]);
    for (const secret of [accessToken, refreshToken, deviceCode])
      expect(shown).not.toContain(secret);
    expect(JSON.parse(await readFile(f.profilePath, 'utf8'))).toMatchObject({
      accessToken,
      refreshToken,
      clientId: 'og_client_fixture',
    });
    expect((await stat(f.profilePath)).mode & 0o777).toBe(0o600);
    expect(f.calls.map((call) => call.path)).toEqual([
      '/.well-known/oauth-protected-resource/mcp',
      '/.well-known/oauth-authorization-server',
      '/oauth/register',
      '/oauth/device_authorization',
      '/oauth/token',
      '/oauth/token',
      '/oauth/token',
    ]);
    expect(JSON.parse(f.calls[2]!.body)).toMatchObject({
      client_name: 'OpenGen CLI',
      redirect_uris: ['http://127.0.0.1/callback'],
      token_endpoint_auth_method: 'none',
    });
    expect(Object.fromEntries(new URLSearchParams(f.calls[3]!.body))).toEqual({
      client_id: 'og_client_fixture',
      scope: 'read generate',
      resource: `${baseUrl}/mcp`,
    });
    expect(Object.fromEntries(new URLSearchParams(f.calls[4]!.body))).toEqual({
      grant_type: deviceGrant,
      client_id: 'og_client_fixture',
      device_code: deviceCode,
      resource: `${baseUrl}/mcp`,
    });
    // A stopped process can be continued with --resume. A finished sign-in leaves nothing behind.
    expect(f.whilePending[0]).toContain(deviceCode);
    await expect(stat(f.pendingPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('asks less often when told to, and much less when the limit is reached', async () => {
    const f = await fixture({
      answers: [
        () => refused('slow_down'),
        pending,
        () => json({ error: 'slow_down' }, 429, { 'retry-after': '3600' }),
        connected,
      ],
    });
    await runCommand(['login', '--device'], f.options);
    expect(f.pauses).toEqual([10, 10, 60]);
  });

  it('keeps waiting through a lost connection or a server that restarts', async () => {
    const f = await fixture({
      answers: [
        () => {
          throw new TypeError('fetch failed');
        },
        () => new Response('<html>Bad gateway</html>', { status: 502 }),
        pending,
        connected,
      ],
    });
    expect(await runCommand(['login', '--device'], f.options)).toMatchObject({ connected: true });
    expect(f.pauses).toEqual([10, 20, 5]);
  });

  it('keeps waiting when the connection breaks in the middle of an answer', async () => {
    const f = await fixture({ answers: [() => broken(pending()), pending, connected] });
    expect(await runCommand(['login', '--device'], f.options)).toMatchObject({ connected: true });
    expect(f.pauses).toEqual([10, 5]);

    const later = await fixture({ answers: [() => broken(pending()), connected] });
    await runCommand(['login', '--no-wait'], later.options);
    expect(await runCommand(['login', '--resume', '--no-wait'], later.options)).toMatchObject({
      status: 'waiting',
    });
    expect(await runCommand(['login', '--resume'], later.options)).toMatchObject({
      connected: true,
    });
  });

  it('says that the reply was lost when the code turns out to be used', async () => {
    const lost: (() => Response)[] = [
      () => {
        throw new TypeError('fetch failed');
      },
      () => new Response('<html>Gateway timeout</html>', { status: 504 }),
      () => broken(connected()),
    ];
    for (const reply of lost) {
      const f = await fixture({ answers: [pending, reply, () => refused('invalid_grant')] });
      await expect(runCommand(['login', '--device'], f.options)).rejects.toThrow(
        'You approved this sign-in, but the reply with the login was lost on the way. The code works only once. Run opengen login again.',
      );
      expect(f.polls()).toHaveLength(3);
      await expect(stat(f.profilePath)).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(stat(f.pendingPath)).rejects.toMatchObject({ code: 'ENOENT' });
    }
    // The server answered in between, so nothing was lost and the reason is another one.
    const answered = await fixture({
      answers: [lost[0]!, pending, () => refused('invalid_grant')],
    });
    await expect(runCommand(['login', '--device'], answered.options)).rejects.toThrow(
      'This sign-in has ended, or its login was already collected. Run opengen login again.',
    );
  });

  it('collects an approval that comes in the last second', async () => {
    const f = await fixture({ answers: [connected], started: { expires_in: 12 } });
    const waits = [pending, pending, pending];
    const { request } = f.options;
    f.options.request = async (input, init) => {
      const response = await request(input, init);
      return String(input).endsWith('/oauth/token') && waits.length ? waits.pop()!() : response;
    };
    expect(await runCommand(['login', '--device'], f.options)).toMatchObject({ connected: true });
    // The last wait ends exactly when the code does.
    expect(f.pauses).toEqual([5, 5, 2]);
  });

  it('says what to do when nobody approves in time', async () => {
    const f = await fixture({ answers: [pending] });
    const outcome = runCommand(['login', '--device'], f.options);
    await expect(outcome).rejects.toThrow(
      `Sign-in timed out. Run opengen login again. For scripts, ${forScripts}.`,
    );
    expect(f.pauses.reduce((sum, pause) => sum + pause, 0)).toBe(900);
    await expect(stat(f.pendingPath)).rejects.toMatchObject({ code: 'ENOENT' });
    const ended = await fixture({ answers: [() => refused('expired_token')] });
    await expect(runCommand(['login', '--device'], ended.options)).rejects.toThrow(
      'Sign-in timed out.',
    );
  });

  it('stops at once when the person refuses, or the server gives an answer it cannot use', async () => {
    const denied = await fixture({ answers: [pending, () => refused('access_denied')] });
    await expect(runCommand(['login', '--device'], denied.options)).rejects.toThrow(
      'You refused this sign-in, so nothing is connected. Run opengen login to try again.',
    );
    expect(denied.polls()).toHaveLength(2);
    for (const answer of [
      () => json({ access_token: 'private-value' }),
      () => new Response(accessToken, { status: 400 }),
      // Whole answers that arrived, but are not what the protocol says.
      () => new Response('{"error":"authoriz', { status: 400, headers: jsonType }),
      () => new Response('{"access_token":', { headers: jsonType }),
      () => json(['authorization_pending'], 400),
      () => json({ error: 'authorization_pending', padding: 'x'.repeat(20_000) }, 400),
    ]) {
      const f = await fixture({ answers: [answer] });
      const error = await runCommand(['login', '--device'], f.options).catch((cause) => cause);
      expect(error.message).toBe(
        'OpenGen sign-in could not be completed. No tokens or private response details were printed.',
      );
      expect(f.polls()).toHaveLength(1);
      await expect(stat(f.profilePath)).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(stat(f.pendingPath)).rejects.toMatchObject({ code: 'ENOENT' });
    }
  });

  it('never prints a link or code that the gateway could use to mislead', async () => {
    for (const started of [
      { verification_uri_complete: 'https://attacker.example/device?user_code=WDJB-MJHT' },
      { verification_uri_complete: 'javascript:alert(1)' },
      { user_code: 'WDJB\u001b[2J' },
      { user_code: 'Send your password to me' },
      { device_code: 'short' },
      { expires_in: 0 },
      { expires_in: 86_400 },
      { interval: -1 },
    ]) {
      const f = await fixture({ started });
      await expect(runCommand(['login', '--device'], f.options)).rejects.toThrow(
        'OpenGen sign-in could not be completed.',
      );
      expect(f.notices).toEqual([]);
      expect(f.polls()).toEqual([]);
    }
  });

  it('only stops waiting when the person presses Ctrl-C, so --resume can still finish', async () => {
    const f = await fixture({ answers: [pending] });
    const interrupted = async (args: string[]) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 100);
      await expect(
        runCommand(args, {
          ...f.options,
          sleep: undefined,
          now: undefined,
          signal: controller.signal,
        }),
      ).rejects.toThrow(
        'OpenGen stopped waiting, and nobody is signed in yet. The link works until the code ends. To finish, approve the sign-in and run opengen login --resume.',
      );
    };
    await interrupted(['login', '--device']);
    await interrupted(['login', '--resume']);
    f.answers.splice(0, 1, connected);
    expect(await runCommand(['login', '--resume'], f.options)).toMatchObject({ connected: true });
    expect(await readdir(dirname(f.profilePath))).toEqual(['auth.json']);
  });

  it('keeps a login that is on its way when the person presses Ctrl-C', async () => {
    // The gateway gives a login once, so a reply that is cut off is a login that is lost.
    const f = await fixture();
    const controller = new AbortController();
    const { request } = f.options;
    f.options.request = async (input, init) => {
      const answer = await request(input, init);
      if (!String(input).endsWith('/oauth/token')) return answer;
      controller.abort();
      await new Promise((next) => setTimeout(next, 200));
      init?.signal?.throwIfAborted();
      return answer;
    };
    expect(
      await runCommand(['login', '--device'], { ...f.options, signal: controller.signal }),
    ).toMatchObject({ connected: true });
    expect(await readdir(dirname(f.profilePath))).toEqual(['auth.json']);
  });

  it('ends soon after Ctrl-C when the server does not answer', async () => {
    const f = await fixture();
    const controller = new AbortController();
    const { request } = f.options;
    f.options.request = async (input, init) => {
      if (!String(input).endsWith('/oauth/token')) return request(input, init);
      setTimeout(() => controller.abort(), 0);
      return new Promise((_, reject) =>
        init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)),
      );
    };
    const from = performance.now();
    await expect(
      runCommand(['login', '--device'], { ...f.options, signal: controller.signal }),
    ).rejects.toThrow('OpenGen stopped waiting, and nobody is signed in yet.');
    expect(performance.now() - from).toBeLessThan(4000);
    // The person may still approve, so another command can finish.
    expect(await readdir(dirname(f.profilePath))).toEqual(['login-pending.json']);
  });

  it('says that the login was cancelled when Ctrl-C comes before there is a link', async () => {
    const f = await fixture();
    const signal = AbortSignal.abort();
    f.options.request = async (_, init) => {
      init?.signal?.throwIfAborted();
      throw new Error('The request must carry the signal.');
    };
    await expect(runCommand(['login', '--device'], { ...f.options, signal })).rejects.toThrow(
      'OpenGen login was cancelled.',
    );
  });

  it('keeps the approval when another command is renewing the login at that moment', async () => {
    const f = await fixture();
    await runCommand(['login', '--no-wait'], f.options);
    await writeFile(`${f.profilePath}.lock`, '');
    setTimeout(() => void rm(`${f.profilePath}.lock`), 300);
    expect(await runCommand(['login', '--resume'], f.options)).toMatchObject({ connected: true });
    expect(await readdir(dirname(f.profilePath))).toEqual(['auth.json']);
  });

  it('names the problem when the server refuses to start a sign-in or cannot be reached', async () => {
    const problems: [() => Response, string][] = [
      [
        () => json({ error: 'slow_down' }, 429, { 'retry-after': '3600' }),
        'There were too many sign-in requests from this network. Wait up to an hour, then try again.',
      ],
      [
        () => new Response('<h1>Bad gateway</h1>', { status: 502 }),
        `The OpenGen server at ${baseUrl} cannot answer right now (HTTP 502). Try again in a few minutes.`,
      ],
      [
        () => {
          throw new TypeError('fetch failed');
        },
        `The OpenGen server at ${baseUrl} gave no usable answer. Check the address and your connection, then try again.`,
      ],
    ];
    for (const [answer, message] of problems)
      for (const path of ['/oauth/device_authorization', '/oauth-protected-resource/mcp']) {
        const f = await fixture();
        const { request } = f.options;
        f.options.request = async (input, init) =>
          String(input).endsWith(path) ? answer() : request(input, init);
        await expect(runCommand(['login', '--device'], f.options)).rejects.toThrow(message);
      }
  });
});

describe('sign-in for an agent, in two commands', () => {
  it('prints what to show the person and finishes later', async () => {
    const f = await fixture({ answers: [connected] });
    const first = (await runCommand(['login', '--no-wait'], f.options)) as Record<string, string>;
    expect(first).toEqual({
      connected: false,
      status: 'approval_required',
      message: `Ask the person to open verificationUrl on any device and to check that the page shows userCode. Then run nextCommand. For scripts, ${forScripts} instead.`,
      verificationUrl: `${baseUrl}/device?user_code=WDJB-MJHT`,
      userCode: 'WDJB-MJHT',
      expiresAt: expect.any(String),
      nextCommand: 'opengen login --resume',
    });
    expect(Date.parse(first.expiresAt!) - f.options.now()).toBe(900_000);
    expect(f.polls()).toEqual([]);
    expect(f.notices).toEqual([]);
    expect((await stat(f.pendingPath)).mode & 0o777).toBe(0o600);

    const second = await runCommand(['login', '--resume'], f.options);
    expect(second).toMatchObject({ connected: true, workspaceId: 'team-studio' });
    expect(JSON.stringify([first, second])).not.toContain(deviceCode);
    await expect(stat(f.pendingPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('returns before an agent’s own time limit, and can be asked again', async () => {
    const f = await fixture({ answers: [pending] });
    f.options.interactive = false;
    await runCommand(['login', '--no-wait'], f.options);
    const waiting = await runCommand(['login', '--resume'], f.options);
    expect(waiting).toMatchObject({
      connected: false,
      status: 'waiting',
      userCode: 'WDJB-MJHT',
      verificationUrl: `${baseUrl}/device?user_code=WDJB-MJHT`,
      nextCommand: 'opengen login --resume',
    });
    expect(f.pauses.reduce((sum, pause) => sum + pause, 0)).toBe(110);
    f.pauses.length = 0;
    // One look, without waiting.
    expect(await runCommand(['login', '--resume', '--no-wait'], f.options)).toMatchObject({
      status: 'waiting',
    });
    expect(f.pauses).toEqual([]);
    f.advance(15 * 60_000);
    await expect(runCommand(['login', '--resume'], f.options)).rejects.toThrow(
      'Sign-in timed out.',
    );
    await expect(runCommand(['login', '--resume'], f.options)).rejects.toThrow(
      'No sign-in is waiting. Run opengen login to start one.',
    );
  });

  it('leaves another sign-in that started meanwhile alone', async () => {
    const f = await fixture({ answers: [pending, connected] });
    const other = { deviceCode: `og_dev_${'e'.repeat(43)}` };
    const { sleep } = f.options;
    f.options.sleep = async (milliseconds) => {
      const saved = JSON.parse(await readFile(f.pendingPath, 'utf8'));
      await writeFile(f.pendingPath, JSON.stringify({ ...saved, ...other }));
      await sleep(milliseconds);
    };
    await runCommand(['login', '--device'], f.options);
    expect(JSON.parse(await readFile(f.pendingPath, 'utf8'))).toMatchObject(other);
  });

  it('does not use a code again after a new sign-in took its place', async () => {
    // Two commands wait for one code, and a third starts a new sign-in. The first one to ask signs
    // in. The other must not ask again, because that would revoke the login that was just saved.
    const f = await fixture({ answers: [pending, connected] });
    await runCommand(['login', '--no-wait'], f.options);
    const other = { deviceCode: `og_dev_${'e'.repeat(43)}` };
    const saved = JSON.parse(await readFile(f.pendingPath, 'utf8'));
    let first: unknown;
    const second = runCommand(['login', '--resume'], {
      ...f.options,
      sleep: async () => {
        first = await runCommand(['login', '--resume'], f.options);
        await writeFile(f.pendingPath, JSON.stringify({ ...saved, ...other }), { mode: 0o600 });
      },
    });
    await expect(second).rejects.toThrow(
      'This sign-in has ended in another opengen command. Run opengen status to see whether you are signed in.',
    );
    expect(first).toMatchObject({ connected: true });
    expect(f.polls()).toHaveLength(2);
    expect(JSON.parse(await readFile(f.pendingPath, 'utf8'))).toMatchObject(other);
  });

  it('goes on waiting when another command on the same code is stopped', async () => {
    const f = await fixture({ answers: [pending] });
    await runCommand(['login', '--no-wait'], f.options);
    const controller = new AbortController();
    const stopped = runCommand(['login', '--resume'], {
      ...f.options,
      sleep: undefined,
      signal: controller.signal,
    });
    void stopped.catch(() => {});
    let pauses = 0;
    f.options.sleep = async () => {
      // The other command is stopped during the first pause. The person approves after it.
      if (pauses++) return void f.answers.splice(0, 1, connected);
      controller.abort();
      await expect(stopped).rejects.toThrow('OpenGen stopped waiting');
    };
    expect(await runCommand(['login', '--resume'], f.options)).toMatchObject({ connected: true });
  });

  it('does not say that nobody answered when the server could not be asked', async () => {
    for (const answer of [
      () => json({ error: 'slow_down' }, 429),
      () => new Response('down', { status: 503 }),
      () => {
        throw new TypeError('fetch failed');
      },
    ]) {
      const f = await fixture({ answers: [answer] });
      await runCommand(['login', '--no-wait'], f.options);
      expect(await runCommand(['login', '--resume', '--no-wait'], f.options)).toMatchObject({
        status: 'waiting',
        message:
          'The OpenGen server could not be asked whether the person has approved. Wait a moment, then run nextCommand again.',
        nextCommand: 'opengen login --resume',
      });
    }
  });

  it('stops asking once another command has finished the sign-in', async () => {
    // Asking again with a code that was already used would revoke the login that just succeeded.
    const f = await fixture({ answers: [pending, connected] });
    f.options.sleep = async () => rm(f.pendingPath);
    await expect(runCommand(['login', '--device'], f.options)).rejects.toThrow(
      'This sign-in has ended in another opengen command. Run opengen status to see whether you are signed in.',
    );
    expect(f.polls()).toHaveLength(1);
  });

  it('lets only one of two commands at the same moment use the code', async () => {
    // The gateway revokes the login when its code is used twice, so the second must not ask.
    let answered = 0;
    const f = await fixture({
      answers: [() => (answered++ ? refused('invalid_grant') : connected())],
    });
    const { request } = f.options;
    f.options.request = async (input, init) => {
      const answer = await request(input, init);
      // Both commands are running before the first gets its answer.
      if (String(input).endsWith('/oauth/token'))
        await new Promise((next) => setTimeout(next, 300));
      return answer;
    };
    await runCommand(['login', '--no-wait'], f.options);
    const both = await Promise.allSettled([
      runCommand(['login', '--resume'], f.options),
      runCommand(['login', '--resume'], f.options),
    ]);
    expect(f.polls()).toHaveLength(1);
    expect(both.filter(({ status }) => status === 'fulfilled')).toEqual([
      { status: 'fulfilled', value: expect.objectContaining({ connected: true }) },
    ]);
    expect(both.find(({ status }) => status === 'rejected')).toMatchObject({
      reason: new Error(
        'This sign-in has ended in another opengen command. Run opengen status to see whether you are signed in.',
      ),
    });
    expect(await readdir(dirname(f.profilePath))).toEqual(['auth.json']);
  });

  it('is not blocked by a command that was stopped while it asked', async () => {
    const f = await fixture();
    await runCommand(['login', '--no-wait'], f.options);
    await writeFile(`${f.pendingPath}.lock`, '');
    const minuteAgo = new Date(Date.now() - 60_000);
    await utimes(`${f.pendingPath}.lock`, minuteAgo, minuteAgo);
    expect(await runCommand(['login', '--resume'], f.options)).toMatchObject({ connected: true });
    expect(await readdir(dirname(f.profilePath))).toEqual(['auth.json']);
  });

  it('continues only its own private file, for the same gateway', async () => {
    const f = await fixture();
    await expect(runCommand(['login', '--resume'], f.options)).rejects.toThrow(
      'No sign-in is waiting.',
    );
    await runCommand(['login', '--no-wait'], f.options);
    await expect(
      runCommand(['login', '--resume'], {
        ...f.options,
        env: { NODE_ENV: 'test', OPENGEN_API_URL: 'https://other.example' },
      }),
    ).rejects.toThrow('No sign-in is waiting.');
    const saved = JSON.parse(await readFile(f.pendingPath, 'utf8'));
    await writeFile(
      f.pendingPath,
      JSON.stringify({ ...saved, issuer: 'https://attacker.example' }),
    );
    await expect(runCommand(['login', '--resume'], f.options)).rejects.toThrow(
      'OpenGen sign-in could not be completed.',
    );
    await writeFile(f.pendingPath, JSON.stringify(saved));
    await chmod(f.pendingPath, 0o644);
    for (const flag of ['--resume', '--no-wait', '--device'])
      await expect(runCommand(['login', flag], f.options)).rejects.toThrow(
        `An OpenGen sign-in file must be a private regular file (0600): ${f.pendingPath}`,
      );
    expect(f.polls()).toEqual([]);
  });
});

describe('choosing how to sign in', () => {
  it('knows when this machine cannot open a browser', () => {
    const cases: [NodeJS.ProcessEnv, NodeJS.Platform, boolean][] = [
      [{}, 'darwin', false],
      [{}, 'win32', false],
      [{}, 'linux', true],
      [{ DISPLAY: ':0' }, 'linux', false],
      [{ WAYLAND_DISPLAY: 'wayland-0' }, 'linux', false],
      [{ DISPLAY: '' }, 'linux', true],
      [{ DISPLAY: 'localhost:10.0', SSH_CONNECTION: '10.0.0.1 1 10.0.0.2 22' }, 'linux', true],
      [{ SSH_CLIENT: '10.0.0.1 1 22' }, 'darwin', true],
      [{ SSH_TTY: '/dev/ttys001' }, 'darwin', true],
      [{ CI: 'true' }, 'darwin', true],
      [{ CI: 'false' }, 'darwin', false],
      [{ CI: '0' }, 'darwin', false],
      [{ CI: '' }, 'darwin', false],
    ];
    for (const [env, platform, expected] of cases)
      expect(cannotOpenBrowser(env, platform), JSON.stringify([env, platform])).toBe(expected);
  });

  it('signs in from another device by itself over SSH', async () => {
    const f = await fixture();
    const env = { ...f.options.env, SSH_CONNECTION: '10.0.0.1 1 10.0.0.2 22' };
    expect(await runCommand(['login'], { ...f.options, env })).toMatchObject({ connected: true });
    expect(f.notices).toEqual([instructions]);
    // Without a terminal nobody sees the notice in time, so the answer comes at once.
    expect(await runCommand(['login'], { ...f.options, env, interactive: false })).toMatchObject({
      status: 'approval_required',
    });
  });

  it('refuses a time limit that is not a number, instead of asking without a pause', async () => {
    const f = await fixture();
    const env = { ...f.options.env, SSH_CONNECTION: '10.0.0.1 1 10.0.0.2 22' };
    for (const value of ['5m', '0', '-1', '900001'])
      for (const flags of [['login'], ['login', '--device']])
        await expect(
          runCommand([...flags, `--timeout-ms=${value}`], { ...f.options, env }),
          `${flags.join(' ')} ${value}`,
        ).rejects.toThrow('Login timeout must be between 1 and 900000 milliseconds.');
    expect(f.calls).toEqual([]);
  });

  it('keeps the browser sign-in wherever a browser opens', async () => {
    const f = await fixture();
    const result = await runCommand(['login'], {
      ...f.options,
      env: { ...f.options.env, CI: 'true' },
      openBrowser: async (value) => {
        const callback = new URL(new URL(value).searchParams.get('redirect_uri')!);
        callback.searchParams.set('state', new URL(value).searchParams.get('state')!);
        callback.searchParams.set('code', 'one-time-code');
        await fetch(callback);
      },
    });
    expect(result).toMatchObject({ connected: true });
    expect(f.calls.map((call) => call.path)).not.toContain('/oauth/device_authorization');
    expect(f.notices).toEqual([]);
  });

  it('says so in one sentence when the gateway is too old', async () => {
    const f = await fixture({ oldServer: true });
    for (const flag of ['--device', '--no-wait'])
      await expect(runCommand(['login', flag], f.options)).rejects.toThrow(
        `This OpenGen server cannot sign in from another device yet. Run opengen login on a computer with a browser, or ${forScripts}.`,
      );
    expect(f.calls.map((call) => call.path)).not.toContain('/oauth/register');
  });

  it('falls back to the browser sign-in when it chose the other way by itself', async () => {
    const f = await fixture({ oldServer: true });
    let link = '';
    const outcome = runCommand(['login', '--timeout-ms', '300'], {
      ...f.options,
      env: { ...f.options.env, SSH_CONNECTION: '10.0.0.1 1 10.0.0.2 22' },
      onLoginUrl: (url) => (link = url),
    });
    await expect(outcome).rejects.toThrow('Sign-in timed out.');
    expect(link).toContain(`${baseUrl}/oauth/authorize?`);
    // Neither text may offer what this gateway cannot do.
    expect(f.notices).toEqual([
      `This OpenGen server cannot sign in from another device yet, so the link must be opened on this machine. For scripts, ${forScripts}.`,
      'No browser could be opened here. Open the link on this computer.',
    ]);
    expect((await outcome.catch((error) => error)).message).not.toContain('--device');
  });

  it.each([
    ['is missing', ['error', new Error('ENOENT')]],
    ['finds no browser', ['exit', 3]],
  ] as [string, [string, unknown]][])(
    'says at once when the program that opens one %s',
    async (_, end) => {
      browser.outcome = end;
      const f = await fixture();
      const outcome = browserLogin({
        baseUrl,
        profilePath: f.profilePath,
        request: f.options.request,
        onNotice: f.options.onNotice,
        timeoutMs: 300,
      });
      void outcome.catch(() => {});
      await expect
        .poll(() => f.notices, { timeout: 250 })
        .toEqual([
          'No browser could be opened here. Open the link on this computer, or press Ctrl-C and run opengen login --device to approve on another one.',
        ]);
      await expect(outcome).rejects.toThrow(
        `Sign-in timed out. Run opengen login again. If your browser is on another device, run opengen login --device. For scripts, ${forScripts}.`,
      );
    },
  );

  it('says nothing more when a browser opened', async () => {
    browser.outcome = ['exit', 0];
    const f = await fixture();
    await expect(
      browserLogin({
        baseUrl,
        profilePath: f.profilePath,
        request: f.options.request,
        onNotice: f.options.onNotice,
        timeoutMs: 100,
      }),
    ).rejects.toThrow('Sign-in timed out.');
    expect(f.notices).toEqual([]);
  });

  it('names the key for scripts in the help and in the first diagnosis', async () => {
    const f = await fixture();
    const help = String(await runCommand(['--help'], f.options));
    for (const text of ['login --device', 'login --no-wait', 'login --resume', 'OPENGEN_API_KEY'])
      expect(help).toContain(text);
    expect(help).toMatch(
      /scripts and CI, create an API key at .*\/app\/keys and set OPENGEN_API_KEY/,
    );
    const diagnosis = await runCommand(['status'], {
      ...f.options,
      request: async () => json({ error: { code: 'unauthorized', message: 'No.' } }, 401),
    });
    expect(diagnosis).toMatchObject({
      nextCommand: 'opengen login',
      nextBlocker: {
        code: 'credential_missing',
        message: expect.stringContaining(
          `If this machine has no browser, run opengen login --device. For scripts, ${forScripts}.`,
        ),
      },
    });
  });
});
