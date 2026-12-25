import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, realpath, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEngine } from '@media-router/engine';
import { buildApp } from '../apps/server/src/app';
import { buildCli } from '../scripts/build-cli.mjs';
import { isolatedEngineDatabase } from './helpers/isolated-engine';

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as { port: number };
  await new Promise((done) => server.close(done));
  return port;
}

/** The packaged tool in its own process, the real API, and a person who only sends HTTP requests. */
describe('signing in to the packaged command-line tool from another device', () => {
  let directory: string,
    executable: string,
    origin: string,
    cookie: string,
    workspaceId: string,
    stop: (() => Promise<unknown>)[];
  const secrets = /og_(?:dev|mcp|code)_/;

  beforeAll(async () => {
    stop = [];
    directory = await realpath(await mkdtemp(join(tmpdir(), 'opengen-cli-journey-')));
    stop.push(() => rm(directory, { recursive: true, force: true }));
    await buildCli({ outputDirectory: join(directory, 'package') });
    executable = join(directory, 'package', 'bin', 'opengen.mjs');

    let databaseUrl = process.env.TEST_DATABASE_URL;
    if (!databaseUrl) {
      const database = new PGlite();
      const socket = new PGLiteSocketServer({
        db: database,
        host: '127.0.0.1',
        port: 0,
        maxConnections: 20,
      });
      await socket.start();
      stop.push(async () => {
        await socket.stop();
        await database.close();
      });
      databaseUrl = `postgres://postgres:postgres@${socket.getServerConn()}/postgres`;
    }
    const isolated = await isolatedEngineDatabase(databaseUrl);
    stop.push(() => isolated.close());
    const port = await freePort();
    origin = `http://127.0.0.1:${port}`;
    const engine = isolated.bind(
      createEngine({ databaseUrl: isolated.databaseUrl, publicUrl: origin }),
    );
    stop.push(() => engine.close());
    await engine.initialize();
    const app = await buildApp({
      engine,
      publicUrl: origin,
      env: { NODE_ENV: 'test', OPENGEN_MEDIA_SIGNING_SECRET: 'c'.repeat(64) },
    });
    stop.push(async () => {
      app.server.closeAllConnections();
      await app.close();
    });
    await app.listen({ host: '127.0.0.1', port });
    const person = await engine.accounts.identity('https://identity.example', randomUUID());
    workspaceId = person.workspaceId;
    cookie = `og_session=${await engine.accounts.createSession(person)}`;
  }, 60_000);
  afterAll(async () => {
    for (const step of stop.reverse()) await step();
  });

  function run(home: string, args: string[], env: Record<string, string> = {}) {
    const child = spawn(process.execPath, [executable, ...args], {
      cwd: directory,
      // A PATH without a program that opens a browser: nothing may appear on this computer.
      env: {
        PATH: dirname(process.execPath),
        HOME: home,
        XDG_CONFIG_HOME: join(home, 'config'),
        OPENGEN_API_URL: origin,
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const output = { stdout: '', stderr: '' };
    child.stdout.on('data', (chunk) => (output.stdout += chunk));
    child.stderr.on('data', (chunk) => (output.stderr += chunk));
    const ended = new Promise<number | null>((done) => child.once('close', done));
    stop.push(async () => child.kill('SIGKILL'));
    return { output, ended, interrupt: () => child.kill('SIGINT') };
  }
  const newHome = () => mkdtemp(join(directory, 'home-'));
  const send = (path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) =>
    fetch(`${origin}${path}`, {
      method: init.method ?? 'GET',
      redirect: 'manual',
      headers: {
        origin,
        ...(init.cookie ? { cookie: init.cookie } : {}),
        ...(init.body ? { 'content-type': 'application/json' } : {}),
      },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    });
  async function answer(requestId: string, approve = true) {
    const view = await (await send(`/oauth/consent?request=${requestId}`, { cookie })).json();
    expect(view.client).toMatchObject({ name: 'OpenGen CLI' });
    const response = await send('/oauth/consent', {
      method: 'POST',
      cookie,
      body: { requestId, workspaceId, scopes: approve ? ['read', 'generate'] : [], approve },
    });
    expect(response.status).toBe(200);
    return { view, redirectTo: new URL((await response.json()).redirectTo) };
  }
  async function typeCode(userCode: string) {
    const response = await send('/oauth/device', { method: 'POST', body: { userCode } });
    expect(response.status).toBe(200);
    return (await response.json()).requestId as string;
  }

  it('waits, finishes by itself after the approval, and keeps the login private', async () => {
    const home = await newHome();
    const cli = run(home, ['login', '--device']);
    await expect
      .poll(() => cli.output.stderr, { timeout: 15_000 })
      .toContain('Waiting for your approval. The code works for 15 minutes.');
    const [, link] = /open this link on any device:\n {2}(\S+)\n/.exec(cli.output.stderr)!;
    const [, code] = /page shows this code: (\S+)\n/.exec(cli.output.stderr)!;
    expect(link).toBe(`${origin}/device?user_code=${code}`);
    expect(cli.output.stdout).toBe('');

    const { view, redirectTo } = await answer(await typeCode(code!.toLowerCase()));
    expect(view.client).toMatchObject({
      redirectOrigin: 'http://127.0.0.1',
      otherDevice: true,
      userCode: code,
    });
    expect(redirectTo.href).toBe(`${origin}/oauth/device?result=approved`);

    expect(await cli.ended).toBe(0);
    expect(JSON.parse(cli.output.stdout)).toMatchObject({ connected: true, workspaceId });
    expect(cli.output.stdout + cli.output.stderr).not.toMatch(secrets);
    const folder = join(home, 'config', 'opengen');
    expect(await readdir(folder)).toEqual(['auth.json']);
    expect((await stat(join(folder, 'auth.json'))).mode & 0o777).toBe(0o600);
    expect((await stat(folder)).mode & 0o777).toBe(0o700);

    const status = run(home, ['status']);
    expect(await status.ended).toBe(0);
    expect(JSON.parse(status.output.stdout)).toMatchObject({ connected: true, workspaceId });
    const signedOut = run(home, ['logout']);
    expect(await signedOut.ended).toBe(0);
    expect(await readdir(folder)).toEqual([]);
  }, 40_000);

  it('lets an agent on a remote machine finish in a second command', async () => {
    const home = await newHome();
    // No flag: over SSH and without a terminal, the tool picks this by itself.
    const first = run(home, ['login'], { SSH_CONNECTION: '10.0.0.1 1 10.0.0.2 22' });
    // Nobody is signed in yet, so `opengen login && opengen generate` must stop here.
    expect(await first.ended).toBe(1);
    const started = JSON.parse(first.output.stdout);
    expect(started).toMatchObject({
      status: 'approval_required',
      nextCommand: 'opengen login --resume',
    });
    const file = join(home, 'config', 'opengen', 'login-pending.json');
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    const waiting = run(home, ['login', '--resume', '--no-wait']);
    expect(await waiting.ended).toBe(1);
    expect(JSON.parse(waiting.output.stdout)).toMatchObject({ status: 'waiting' });

    await answer(await typeCode(started.userCode));
    const second = run(home, ['login', '--resume']);
    expect(await second.ended).toBe(0);
    expect(JSON.parse(second.output.stdout)).toMatchObject({ connected: true, workspaceId });
    expect(await readdir(dirname(file))).toEqual(['auth.json']);
    expect(first.output.stdout + second.output.stdout).not.toMatch(secrets);
  }, 40_000);

  it('can still finish after Ctrl-C, because the link still works', async () => {
    const home = await newHome();
    const waiting = run(home, ['login', '--device']);
    await expect
      .poll(() => waiting.output.stderr, { timeout: 15_000 })
      .toContain('Waiting for your approval.');
    const [, code] = /page shows this code: (\S+)\n/.exec(waiting.output.stderr)!;
    waiting.interrupt();
    expect(await waiting.ended).toBe(130);
    expect(waiting.output.stderr).toContain('run opengen login --resume.');

    await answer(await typeCode(code!));
    const resumed = run(home, ['login', '--resume']);
    expect(await resumed.ended).toBe(0);
    expect(JSON.parse(resumed.output.stdout)).toMatchObject({ connected: true, workspaceId });
    expect(await readdir(join(home, 'config', 'opengen'))).toEqual(['auth.json']);
  }, 40_000);

  it('tells the person who refused, and stops', async () => {
    const home = await newHome();
    const started = run(home, ['login', '--no-wait']);
    // Starting was all that this command was asked to do.
    expect(await started.ended).toBe(0);
    const { redirectTo } = await answer(
      await typeCode(JSON.parse(started.output.stdout).userCode),
      false,
    );
    expect(redirectTo.href).toBe(`${origin}/oauth/device?result=denied`);
    const resumed = run(home, ['login', '--resume']);
    expect(await resumed.ended).toBe(1);
    expect(JSON.parse(resumed.output.stderr).error.message).toBe(
      'You refused this sign-in, so nothing is connected. Run opengen login to try again.',
    );
    await expect(readFile(join(home, 'config', 'opengen', 'auth.json'))).rejects.toThrow();
  }, 40_000);

  it('keeps the browser sign-in, and says at once when no browser opens', async () => {
    const home = await newHome();
    const cli = run(home, ['login'], { DISPLAY: ':0' });
    await expect
      .poll(() => cli.output.stderr, { timeout: 15_000 })
      .toContain('run opengen login --device to approve on another one.');
    const [, link] = /sign-in in your browser: (\S+)\n/.exec(cli.output.stderr)!;
    const consent = await fetch(link!, { redirect: 'manual' });
    const requestId = new URL(consent.headers.get('location')!).searchParams.get('request')!;
    const { redirectTo } = await answer(requestId);
    expect(redirectTo.hostname).toBe('127.0.0.1');
    expect(redirectTo.pathname).toBe('/callback');
    expect((await fetch(redirectTo)).status).toBe(200);
    expect(await cli.ended).toBe(0);
    expect(JSON.parse(cli.output.stdout)).toMatchObject({ connected: true, workspaceId });
  }, 40_000);
});
