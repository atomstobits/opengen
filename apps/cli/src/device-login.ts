import { stat, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  baseOrigin,
  boundedJson,
  ConnectionLostError,
  defaultLoginProfile,
  deviceGrantType,
  discoverAuthority,
  keysForScripts,
  loginAuthority,
  LoginCancelledError,
  loginError,
  post,
  profileFromResponse,
  readPrivateJson,
  registerClient,
  savePrivateJson,
  sleep,
  storeLogin,
  withLock,
} from './login.js';

/** A sign-in that waits for the person. The private file holds it, so another command can finish it. */
interface PendingLogin {
  version: 1;
  baseUrl: string;
  issuer: string;
  resource: string;
  clientId: string;
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  expiresAt: string;
  intervalSeconds: number;
}
interface DeviceLoginOptions {
  baseUrl: string;
  profilePath?: string;
  request?: typeof fetch;
  signal?: AbortSignal;
  onNotice?: (text: string) => void;
  /** Longest wait for the person. By default, until the code ends. */
  timeoutMs?: number;
  /** For tests, which must not wait for real minutes. */
  now?: () => number;
  sleep?: (milliseconds: number, signal?: AbortSignal) => Promise<void>;
}
/** The gateway is older than sign-in from another device. */
export class DeviceLoginUnavailableError extends Error {
  constructor(readonly keys: string) {
    super(
      `This OpenGen server cannot sign in from another device yet. Run opengen login on a computer with a browser, or ${keys}.`,
    );
    this.name = 'DeviceLoginUnavailableError';
  }
}

/** Whether a browser opened here would not be in front of the person, or could not open at all. */
export function cannotOpenBrowser(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY) return true;
  if (env.CI && !['0', 'false'].includes(env.CI.toLowerCase())) return true;
  return platform !== 'darwin' && platform !== 'win32' && !env.DISPLAY && !env.WAYLAND_DISPLAY;
}

const pendingPath = (profilePath?: string) =>
  join(dirname(profilePath ?? defaultLoginProfile()), 'login-pending.json');
const timedOut = (pending: PendingLogin) =>
  new Error(
    `Sign-in timed out. Run opengen login again. For scripts, ${keysForScripts(pending.issuer)}.`,
  );

function verified(pending: PendingLogin): PendingLogin {
  const { issuer } = loginAuthority(baseOrigin(pending.baseUrl), pending.issuer, pending.resource);
  let link: URL;
  try {
    link = new URL(pending.verificationUrl);
  } catch {
    throw loginError();
  }
  if (
    pending.version !== 1 ||
    typeof pending.clientId !== 'string' ||
    !/^[A-Za-z0-9._~-]{20,200}$/.test(pending.deviceCode) ||
    // Both are printed, so neither may carry anything but itself.
    !/^[A-Z0-9]{2,10}(?:-[A-Z0-9]{2,10})?$/.test(pending.userCode) ||
    link.origin !== issuer ||
    link.href !== pending.verificationUrl ||
    link.href.length > 300 ||
    !Number.isFinite(Date.parse(pending.expiresAt)) ||
    !Number.isInteger(pending.intervalSeconds) ||
    pending.intervalSeconds < 1 ||
    pending.intervalSeconds > 60
  )
    throw loginError();
  return pending;
}
async function readPending(options: DeviceLoginOptions): Promise<PendingLogin | undefined> {
  const saved = (await readPrivateJson(pendingPath(options.profilePath))) as
    PendingLogin | undefined;
  if (!saved) return undefined;
  verified(saved);
  return saved.baseUrl === baseOrigin(options.baseUrl) ? saved : undefined;
}

/** Removes the saved sign-in, unless another one has replaced it. */
async function forget(pending: PendingLogin, options: DeviceLoginOptions) {
  const path = pendingPath(options.profilePath);
  const saved = await readPrivateJson(path).catch(() => undefined);
  if ((saved as PendingLogin | undefined)?.deviceCode === pending.deviceCode)
    await unlink(path).catch(() => {});
}

async function start(options: DeviceLoginOptions): Promise<PendingLogin> {
  const request = options.request ?? fetch,
    baseUrl = baseOrigin(options.baseUrl);
  const authority = await discoverAuthority(request, baseUrl, options.signal);
  if (!authority.deviceSignIn)
    throw new DeviceLoginUnavailableError(keysForScripts(authority.issuer));
  // The gateway accepts sign-in from another device only from a tool registered like this one. The
  // address is never opened: the answer comes to this process, not to a browser.
  const clientId = await registerClient(
    request,
    authority,
    'http://127.0.0.1/callback',
    options.signal,
  );
  const started = await post(
    request,
    `${authority.issuer}/oauth/device_authorization`,
    { client_id: clientId, scope: 'read generate', resource: authority.resource },
    true,
    options.signal,
  );
  const seconds = Number(started.expires_in);
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600) throw loginError();
  const pending = verified({
    version: 1,
    baseUrl,
    issuer: authority.issuer,
    resource: authority.resource,
    clientId,
    deviceCode: String(started.device_code),
    userCode: String(started.user_code),
    verificationUrl: String(started.verification_uri_complete),
    expiresAt: new Date((options.now ?? Date.now)() + seconds * 1000).toISOString(),
    intervalSeconds: Number(started.interval ?? 5),
  });
  await savePrivateJson(pendingPath(options.profilePath), pending);
  return pending;
}

type Answer =
  | { tokens: Record<string, unknown> }
  | 'waiting'
  | 'slow-down'
  | 'limited'
  | 'unreachable'
  | 'used';
/** How long a reply that is on its way may still take after Ctrl-C. */
const lastReplyMs = 2000;
async function ask(pending: PendingLogin, options: DeviceLoginOptions): Promise<Answer> {
  if (options.signal?.aborted) throw new LoginCancelledError();
  // The gateway gives a login once. If Ctrl-C cut off the reply that carries it, it would be lost.
  const late = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const interrupted = () => void (timer = setTimeout(() => late.abort(), lastReplyMs));
  options.signal?.addEventListener('abort', interrupted, { once: true });
  try {
    return await poll(
      pending,
      options.request ?? fetch,
      AbortSignal.any([late.signal, AbortSignal.timeout(15000)]),
    );
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', interrupted);
  }
}
async function poll(
  pending: PendingLogin,
  request: typeof fetch,
  signal: AbortSignal,
): Promise<Answer> {
  let response: Response;
  try {
    response = await request(`${pending.issuer}/oauth/token`, {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: deviceGrantType,
        client_id: pending.clientId,
        device_code: pending.deviceCode,
        resource: pending.resource,
      }).toString(),
    });
  } catch {
    return 'unreachable';
  }
  if (response.status === 429) return 'limited';
  if (response.status >= 500) return 'unreachable';
  let data: Record<string, unknown>;
  try {
    data = await boundedJson(response, { refusal: true });
  } catch (cause) {
    if (cause instanceof ConnectionLostError) return 'unreachable';
    throw cause;
  }
  if (response.ok) return { tokens: data };
  const { error } = data;
  if (error === 'authorization_pending') return 'waiting';
  if (error === 'slow_down') return 'slow-down';
  if (error === 'invalid_grant') return 'used';
  if (error === 'expired_token') throw timedOut(pending);
  if (error === 'access_denied')
    throw new Error(
      'You refused this sign-in, so nothing is connected. Run opengen login to try again.',
    );
  throw loginError();
}
/** Asks until the person answers. Returns the last answer if the time to wait ends before the code. */
async function finish(pending: PendingLogin, options: DeviceLoginOptions) {
  const now = options.now ?? Date.now,
    path = pendingPath(options.profilePath),
    profilePath = options.profilePath ?? defaultLoginProfile(),
    ends = Date.parse(pending.expiresAt),
    until = Math.min(ends, now() + (options.timeoutMs ?? Infinity));
  let interval = pending.intervalSeconds * 1000,
    failures = 0;
  const lastLogin = () =>
    stat(profilePath).then(
      ({ mtimeMs }) => mtimeMs,
      () => undefined,
    );
  const loginBefore = await lastLogin();
  /** A command that uses the code removes it from the file and saves the login. */
  const usedElsewhere = async () => {
    const saved = (await readPrivateJson(path)) as PendingLogin | undefined;
    if (saved?.deviceCode === pending.deviceCode) return false;
    // A newer sign-in may be in the file. That alone does not end this one.
    return !saved || (await lastLogin()) !== loginBefore;
  };
  const once = async () => {
    // Asking with a code that another command already used would revoke the login it just saved.
    if (await usedElsewhere())
      throw new Error(
        'This sign-in has ended in another opengen command. Run opengen status to see whether you are signed in.',
      );
    const reply = await ask(pending, options);
    if (typeof reply !== 'object') {
      if (options.signal?.aborted) throw new LoginCancelledError();
      return reply;
    }
    // The code is used now. Another command must see that before it may ask.
    await forget(pending, options);
    return storeLogin(
      profilePath,
      profileFromResponse(reply.tokens, pending.baseUrl, pending.clientId, pending),
    );
  };
  try {
    while (true) {
      // The gateway revokes a login whose code is used twice, so only one command here may ask at a
      // time. The lock covers one request, not the wait for the person.
      const answer = await withLock(`${path}.lock`, once, options.signal);
      if (typeof answer === 'object') return answer;
      // The gateway gives a login once. If the last reply never came, that one carried the login.
      if (answer === 'used')
        throw new Error(
          failures
            ? 'You approved this sign-in, but the reply with the login was lost on the way. The code works only once. Run opengen login again.'
            : 'This sign-in has ended, or its login was already collected. Run opengen login again.',
        );
      // The last look comes when the time is up, so an approval in the last second still counts.
      const left = until - now();
      if (left <= 0) {
        if (now() >= ends) throw timedOut(pending);
        return answer;
      }
      if (answer === 'slow-down') interval += 5000;
      failures = answer === 'unreachable' ? failures + 1 : 0;
      // The gateway counts by the clock hour, so a refused address may be served again before the hour
      // that it is told to wait. Once a minute is rare enough to find out.
      const pause =
        answer === 'limited' ? 60_000 : Math.min(60_000, interval * 2 ** Math.min(failures, 6));
      await (options.sleep ?? sleep)(Math.min(pause, left), options.signal);
    }
  } catch (error) {
    // Ctrl-C ends only this command. The link still works, so another command may finish.
    if (error instanceof LoginCancelledError)
      throw new Error(
        'OpenGen stopped waiting, and nobody is signed in yet. The link works until the code ends. To finish, approve the sign-in and run opengen login --resume.',
      );
    await forget(pending, options);
    throw error;
  }
}

const describe = (pending: PendingLogin, status: string, message: string) => ({
  connected: false,
  status,
  message,
  verificationUrl: pending.verificationUrl,
  userCode: pending.userCode,
  expiresAt: pending.expiresAt,
  nextCommand: 'opengen login --resume',
});
/** Shows the link and the code, then waits. */
export async function deviceLogin(options: DeviceLoginOptions) {
  const pending = await start(options);
  const minutes = Math.round(
    (Date.parse(pending.expiresAt) - (options.now ?? Date.now)()) / 60_000,
  );
  options.onNotice?.(
    [
      'To sign in, open this link on any device:',
      `  ${pending.verificationUrl}`,
      `Check that the page shows this code: ${pending.userCode}`,
      `Waiting for your approval. The code works for ${minutes} minutes.`,
    ].join('\n'),
  );
  const result = await finish(pending, options);
  if (typeof result === 'object') return result;
  await forget(pending, options);
  throw timedOut(pending);
}
/** Starts a sign-in for an agent, which shows the link itself and finishes with another command. */
export async function beginDeviceLogin(options: DeviceLoginOptions) {
  const pending = await start(options);
  return describe(
    pending,
    'approval_required',
    `Ask the person to open verificationUrl on any device and to check that the page shows userCode. Then run nextCommand. For scripts, ${keysForScripts(pending.issuer)} instead.`,
  );
}
/** Finishes a sign-in that `beginDeviceLogin` started, or that a stopped process left behind. */
export async function resumeDeviceLogin(options: DeviceLoginOptions) {
  const pending = await readPending(options);
  if (!pending) throw new Error('No sign-in is waiting. Run opengen login to start one.');
  const result = await finish(pending, options);
  if (typeof result === 'object') return result;
  return describe(
    pending,
    'waiting',
    result === 'unreachable' || result === 'limited'
      ? 'The OpenGen server could not be asked whether the person has approved. Wait a moment, then run nextCommand again.'
      : 'The person has not answered yet. Ask them to open verificationUrl, then run nextCommand again.',
  );
}
