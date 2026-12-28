import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

const SESSION_ID = '5f0c1d52-3a51-4d0e-9a36-0a4f7a1f4d11';
/** The sessions that the stand-in server creates, in order. */
const NEW_SESSION_IDS = [
  '0c7a1f7e-2f0b-4c57-8a53-6d1f5b1f9e22',
  '7be1d1c4-90a5-4f5e-b0a6-2c1f0f6b7d33',
];
const START = 'Connect & Start World Session';
const UNCLAIMED = 'Loaded unclaimed session';

type Attempt = 'hang' | 'fail' | 'open';
type RelaySocket = { protocols: string[]; closed: boolean };
type RelayPage = {
  __relaySockets: RelaySocket[];
  __dropRelay: () => void;
  __sayRelay: (event: unknown) => void;
};

const FAL_SESSION = {
  modelId: 'robbyant/lingbot-world-2',
  routeId: 'fal-undisclosed/robbyant-lingbot-world-2',
  deploymentId: 'fal-undisclosed',
  protocol: 'fal-wma-webrtc-proxy',
};

function sessionView(overrides: Record<string, unknown> = {}) {
  const now = Date.now();
  return {
    id: SESSION_ID,
    workspaceId: 'world-fixture',
    modelId: 'google/genie-4',
    operation: 'world-session',
    routeId: 'google-undisclosed/google-genie-4',
    deploymentId: 'google-undisclosed',
    status: 'creating',
    protocol: 'google-interactions-ws',
    maxDurationSeconds: 30,
    minBillableSeconds: 1,
    heartbeatTimeoutSeconds: 30,
    creatingExpiresAt: new Date(now + 300_000).toISOString(),
    activatedAt: null,
    deadlineAt: null,
    lastHeartbeatAt: null,
    endedAt: null,
    closedAt: null,
    settledAt: null,
    endReason: null,
    reservedMicros: 3_382_088,
    settledMicros: null,
    input: { prompt: 'A quiet forest path', maxDurationSeconds: 30 },
    error: null,
    createdAt: new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString(),
    ...overrides,
  };
}

type Options = {
  /** How the server answers the activation; without it the session starts. */
  signal?: { status: number; json: unknown };
  /** What the server knows about the session after that answer. */
  afterSignal?: Record<string, unknown>;
  /** Holds back the answer to one request until this resolves. */
  signalGate?: Promise<void>;
  createGate?: Promise<void>;
  iceGate?: Promise<void>;
  lookupGate?: Promise<void>;
  /** The server creates the session, but its answer never arrives. */
  createAnswerLost?: boolean;
  endOffline?: boolean;
  /** Opens the Playground without a prepared session. */
  unprepared?: boolean;
  /** Differences of the prepared session, for another world model. */
  session?: Record<string, unknown>;
};

/**
 * Opens a prepared Genie 4 session whose relay connections behave as listed, in order. The stand-in
 * server keeps the session's state like the real one: an end during the activation changes nothing.
 */
async function openPreparedSession(page: Page, attempts: Attempt[], options: Options = {}) {
  const calls = { lookup: 0, create: 0, ice: 0, signal: 0, heartbeat: 0, end: 0 };
  const ended: string[] = [];
  await page.clock.install();
  await page.addInitScript((plan: Attempt[]) => {
    const Native = window.WebSocket;
    const sockets: { protocols: string[]; closed: boolean }[] = [];
    const remote = new EventTarget();
    Object.assign(window, {
      __relaySockets: sockets,
      __dropRelay: () => remote.dispatchEvent(new Event('drop')),
      __sayRelay: (event: unknown) =>
        remote.dispatchEvent(new MessageEvent('say', { data: JSON.stringify(event) })),
    });
    class RelaySocketStandIn extends EventTarget {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSING = 2;
      static CLOSED = 3;
      readyState = 0;
      private record!: { protocols: string[]; closed: boolean };
      constructor(url: string | URL, protocols?: string | string[]) {
        super();
        if (!String(url).includes('/relay')) {
          return new Native(url, protocols) as unknown as RelaySocketStandIn;
        }
        this.record = { protocols: [protocols ?? []].flat(), closed: false };
        const attempt = plan[sockets.length] ?? 'hang';
        sockets.push(this.record);
        remote.addEventListener('drop', () => {
          this.readyState = 3;
          this.dispatchEvent(new Event('close'));
        });
        remote.addEventListener('say', (event) =>
          this.dispatchEvent(
            new MessageEvent('message', { data: (event as MessageEvent<string>).data }),
          ),
        );
        if (attempt === 'hang') return;
        queueMicrotask(() => {
          if (this.record.closed) return;
          this.readyState = attempt === 'open' ? 1 : 3;
          if (attempt === 'fail') this.dispatchEvent(new Event('error'));
          this.dispatchEvent(new Event(attempt === 'open' ? 'open' : 'close'));
        });
      }
      send() {}
      close() {
        this.record.closed = true;
        this.readyState = 3;
      }
    }
    window.WebSocket = RelaySocketStandIn as unknown as typeof WebSocket;
  }, attempts);

  await page.route('**/api/session', (route) =>
    route.fulfill({
      json: {
        authenticated: true,
        workspaceId: 'world-fixture',
        recoveryScope: 'world-reader',
        scopes: ['read', 'generate'],
        oidcEnabled: false,
        byokDeploymentIds: [],
      },
    }),
  );
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { availableMicros: 50_000_000, reservedMicros: 0 } }),
  );
  await page.route('**/v1/generations**', (route) => route.abort());
  const sessions = new Map<string, Record<string, unknown>>([
    [SESSION_ID, sessionView(options.session)],
  ]);
  const idByKey = new Map<string, string>();
  const idOf = (route: Route) =>
    route
      .request()
      .url()
      .match(/[0-9a-f-]{36}/)![0];
  let activating = false;
  await page.route('**/v1/world-sessions/lookup**', async (route) => {
    calls.lookup += 1;
    await options.lookupGate;
    const key = new URL(route.request().url()).searchParams.get('idempotencyKey')!;
    const found = sessions.get(idByKey.get(key) ?? '');
    return found
      ? route.fulfill({ json: { data: found } })
      : route.fulfill({ status: 404, json: { error: { message: 'Not found.' } } });
  });
  await page.route('**/v1/world-sessions', async (route) => {
    calls.create += 1;
    const key = route.request().headers()['idempotency-key']!;
    await options.createGate;
    const id = idByKey.get(key) ?? NEW_SESSION_IDS[idByKey.size]!;
    idByKey.set(key, id);
    if (!sessions.has(id)) sessions.set(id, sessionView({ ...options.session, id }));
    if (options.createAnswerLost) return route.abort();
    return route.fulfill({ status: 201, json: { data: sessions.get(id) } });
  });
  await page.route(/\/v1\/world-sessions\/[0-9a-f-]{36}$/, (route) =>
    route.fulfill({ json: { data: sessions.get(idOf(route)) } }),
  );
  await page.route('**/v1/world-sessions/*/signal', async (route) => {
    if (route.request().postDataJSON().action === 'ice') {
      calls.ice += 1;
      await options.iceGate;
      return route.fulfill({
        json: { data: { protocol: 'fal-wma-webrtc-proxy', action: 'ice', iceServers: [] } },
      });
    }
    calls.signal += 1;
    activating = true;
    await options.signalGate;
    activating = false;
    const id = idOf(route);
    const view = sessions.get(id)!;
    if (options.signal) {
      sessions.set(id, { ...view, ...options.afterSignal });
      return route.fulfill(options.signal);
    }
    const now = await page.evaluate(() => Date.now());
    const activatedAt = new Date(now).toISOString();
    const deadlineAt = new Date(now + Number(view.maxDurationSeconds) * 1000).toISOString();
    sessions.set(id, { ...view, status: 'active' });
    return route.fulfill({
      json: {
        data: {
          protocol: 'google-interactions-ws',
          action: 'activate',
          relayMode: 'server-metered',
          relayPath: `/v1/world-sessions/${id}/relay`,
          relayUrl: `wss://relay.test/v1/world-sessions/${id}/relay`,
          relayToken: 'a'.repeat(64),
          tokenExpiresAt: deadlineAt,
          activatedAt,
          deadlineAt,
          heartbeatIntervalSeconds: 5,
          steeringBudget: {
            maxSteeringMessageBytes: 2_000,
            maxSteeringInputTokens: 4_000,
            maxUserActions: 1_000,
          },
        },
      },
    });
  });
  await page.route('**/v1/world-sessions/*/heartbeat', (route) => {
    calls.heartbeat += 1;
    return route.abort();
  });
  await page.route('**/v1/world-sessions/*/end', (route) => {
    calls.end += 1;
    const id = idOf(route);
    ended.push(id);
    if (options.endOffline) return route.abort();
    let view = sessions.get(id)!;
    if (!activating && !view.error) {
      if (view.status === 'active')
        view = { ...view, status: 'closing', endReason: 'client_ended' };
      if (view.status === 'creating')
        view = { ...view, status: 'settled', settledMicros: 0, endReason: 'client_ended' };
      sessions.set(id, view);
    }
    const { status, endReason, endedAt, settledMicros } = view;
    return route.fulfill({ json: { data: { id, status, endReason, endedAt, settledMicros } } });
  });

  const player = page.getByTestId('world-session-player');
  const sockets = () => page.evaluate(() => (window as unknown as RelayPage).__relaySockets);
  if (options.unprepared) {
    await page.goto('/playground?model=google%2Fgenie-4&operation=world-session');
    // The saved draft is loaded with the workspace and would replace what is typed before that.
    await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
    await page.locator('textarea[name="prompt"]').fill('A quiet forest path');
    await page.getByRole('button', { name: 'Start World Session' }).first().click();
    return { player, calls, ended, sockets };
  }
  await page.goto(`/playground?worldSession=${SESSION_ID}`);
  await expect(player.getByText(UNCLAIMED)).toBeVisible();
  await page.getByRole('button', { name: START }).first().click();
  return { player, calls, ended, sockets };
}

/** Stops the page's clock, so that only `page.clock.runFor` moves it on. */
async function freeze(page: Page) {
  const pause = async () => page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  // On a slow machine that moment can be over already. The clock stands still by then.
  await pause().catch(pause);
}

const phase = (player: Locator, name: string) => player.locator(`[data-phase="${name}"]`);

test('a connection that hangs is tried once more with the same ticket', async ({ page }) => {
  const { player, calls, sockets } = await openPreparedSession(page, ['hang', 'open']);
  await expect.poll(async () => (await sockets()).length).toBe(1);
  await freeze(page);
  await page.clock.runFor(15_000);
  await expect(player.getByText('Trying once more')).toBeVisible();
  await page.clock.runFor(1_000);
  await expect(phase(player, 'live')).toBeVisible();
  const opened = await sockets();
  expect(opened).toHaveLength(2);
  expect(opened[0]!.closed).toBe(true);
  expect(opened[1]!.closed).toBe(false);
  expect(opened[1]!.protocols).toEqual(opened[0]!.protocols);
  // The server counts from the activation, so the first sign of life cannot wait.
  await expect.poll(() => calls.heartbeat).toBe(1);
  expect(calls).toMatchObject({ create: 0, signal: 1, heartbeat: 1, end: 0 });
  await expect(player.getByRole('alert')).toHaveCount(0);
});

test('after two failed connections the page says that the session has ended', async ({ page }) => {
  const { player, calls, sockets } = await openPreparedSession(page, ['hang', 'fail', 'open']);
  await expect.poll(async () => (await sockets()).length).toBe(1);
  await freeze(page);
  await page.clock.runFor(16_000);
  await expect(player.getByRole('alert')).toContainText('This session has ended');
  await expect(player.getByTestId('world-session-summary')).toContainText('$3.3821');
  await expect(phase(player, 'ended')).toBeVisible();
  await page.clock.runFor(60_000);
  await expect(player.getByText(UNCLAIMED)).toHaveCount(0);
  await expect(page.getByRole('button', { name: START })).toHaveCount(0);
  expect(await sockets()).toHaveLength(2);
  expect(calls).toMatchObject({ create: 0, signal: 1, end: 1 });
});

test('stopping while it connects neither tries again nor shows an error later', async ({
  page,
}) => {
  const { player, calls, sockets } = await openPreparedSession(page, ['hang', 'open']);
  await expect.poll(async () => (await sockets()).length).toBe(1);
  await player.getByTestId('stop-world-session-btn').click();
  await expect(phase(player, 'ended')).toBeVisible();
  await freeze(page);
  await page.clock.runFor(60_000);
  await expect(phase(player, 'ended')).toBeVisible();
  await expect(player.getByRole('alert')).toHaveCount(0);
  expect(await sockets()).toHaveLength(1);
  expect(calls.end).toBe(1);
});

test('stopping during the activation ends the session once it has started', async ({ page }) => {
  let answer!: () => void;
  const { player, calls, sockets } = await openPreparedSession(page, ['open'], {
    signalGate: new Promise((resolve) => (answer = resolve)),
  });
  await expect.poll(() => calls.signal).toBe(1);
  await player.getByTestId('stop-world-session-btn').click();
  // The server cannot end a session while it is being started.
  await expect.poll(() => calls.end).toBe(1);
  await expect(phase(player, 'stopping')).toBeVisible();
  answer();
  await expect.poll(() => calls.end).toBe(2);
  await expect(phase(player, 'ended')).toBeVisible();
  await expect(player.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('button', { name: START })).toHaveCount(0);
  expect(await sockets()).toHaveLength(0);
});

test('a page that stays after a cancelled departure shows the ended session', async ({ page }) => {
  const { player, calls, sockets } = await openPreparedSession(page, ['hang', 'open']);
  await expect.poll(async () => (await sockets()).length).toBe(1);
  await page.evaluate(() => window.dispatchEvent(new Event('beforeunload')));
  await expect.poll(() => calls.end).toBe(1);
  await freeze(page);
  await page.clock.runFor(16_000);
  await expect(phase(player, 'ended')).toBeVisible();
  expect(await sockets()).toHaveLength(1);
});

test('a fal world that is stopped before its offer is never started', async ({ page }) => {
  let answer!: () => void;
  const { player, calls } = await openPreparedSession(page, [], {
    session: FAL_SESSION,
    iceGate: new Promise((resolve) => (answer = resolve)),
  });
  await expect.poll(() => calls.ice).toBe(1);
  await player.getByTestId('stop-world-session-btn').click();
  await expect(phase(player, 'settled')).toBeVisible();
  answer();
  await freeze(page);
  await page.clock.runFor(30_000);
  await expect(phase(player, 'settled')).toBeVisible();
  await expect(player.getByRole('alert')).toHaveCount(0);
  expect(calls).toMatchObject({ signal: 0, end: 1 });
});

test('Stop during a new reservation is about the new session', async ({ page }) => {
  let answer!: () => void;
  const { player, calls, ended } = await openPreparedSession(page, ['fail', 'fail'], {
    createGate: new Promise((resolve) => (answer = resolve)),
  });
  await expect(phase(player, 'ended')).toBeVisible();
  await page.locator('textarea[name="prompt"]').fill('A quiet forest path');
  await page.getByRole('button', { name: 'Start World Session' }).first().click();
  await expect.poll(() => calls.create).toBe(1);
  await player.getByTestId('stop-world-session-btn').click();
  await expect(phase(player, 'idle')).toBeVisible();
  answer();
  await expect.poll(() => ended).toEqual([SESSION_ID, NEW_SESSION_IDS[0]]);
  await expect(phase(player, 'idle')).toBeVisible();
  await expect(player.getByText(UNCLAIMED)).toHaveCount(0);
  expect(calls.signal).toBe(1);
});

test('Start again right after Stop keeps the session that both share', async ({ page }) => {
  let answer!: () => void;
  const { player, calls } = await openPreparedSession(page, ['open'], {
    unprepared: true,
    createGate: new Promise((resolve) => (answer = resolve)),
  });
  await expect.poll(() => calls.create).toBe(1);
  await player.getByTestId('stop-world-session-btn').click();
  await expect(phase(player, 'idle')).toBeVisible();
  await page.getByRole('button', { name: 'Start World Session' }).first().click();
  await expect.poll(() => calls.create).toBe(2);
  answer();
  await expect(phase(player, 'live')).toBeVisible();
  expect(calls).toMatchObject({ signal: 1, end: 0 });
});

test('Stop, then a start with another prompt, releases the first reservation', async ({ page }) => {
  let answer!: () => void;
  const { player, calls, ended } = await openPreparedSession(page, ['open'], {
    unprepared: true,
    createGate: new Promise((resolve) => (answer = resolve)),
  });
  await expect.poll(() => calls.create).toBe(1);
  await player.getByTestId('stop-world-session-btn').click();
  await page.locator('textarea[name="prompt"]').fill('A stormy sea');
  await page.getByRole('button', { name: 'Start World Session' }).first().click();
  await expect.poll(() => calls.create).toBe(2);
  answer();
  await expect(phase(player, 'live')).toBeVisible();
  await expect.poll(() => ended).toHaveLength(1);
  await expect(player.getByRole('alert')).toHaveCount(0);
  expect(calls.signal).toBe(1);
});

test('a reservation that could not be released after Stop is found again', async ({ page }) => {
  let answer!: () => void;
  const { player, calls } = await openPreparedSession(page, ['open'], {
    unprepared: true,
    endOffline: true,
    createGate: new Promise((resolve) => (answer = resolve)),
  });
  await expect.poll(() => calls.create).toBe(1);
  await player.getByTestId('stop-world-session-btn').click();
  answer();
  await expect(player.getByRole('alert')).toContainText('could not confirm');
  await page.getByRole('button', { name: 'Start World Session' }).first().click();
  await expect(phase(player, 'live')).toBeVisible();
  expect(calls).toMatchObject({ create: 1, signal: 1 });
});

test('Stop while a lost reservation is looked up releases it', async ({ page }) => {
  let answer!: () => void;
  const { player, calls, ended } = await openPreparedSession(page, ['open'], {
    unprepared: true,
    createAnswerLost: true,
    lookupGate: new Promise((resolve) => (answer = resolve)),
  });
  await expect(phase(player, 'error')).toBeVisible();
  await page.getByRole('button', { name: 'Start World Session' }).first().click();
  await expect.poll(() => calls.lookup).toBe(1);
  await player.getByTestId('stop-world-session-btn').click();
  answer();
  await expect.poll(() => ended).toEqual([NEW_SESSION_IDS[0]]);
  await expect(phase(player, 'idle')).toBeVisible();
  expect(calls).toMatchObject({ create: 1, signal: 0 });
});

test('leaving while the session is being created starts nothing', async ({ page }) => {
  let answer!: () => void;
  const { player, calls } = await openPreparedSession(page, ['open'], {
    unprepared: true,
    createGate: new Promise((resolve) => (answer = resolve)),
  });
  await expect.poll(() => calls.create).toBe(1);
  await page.locator('a[href="/models"]').first().click();
  await expect(player).toHaveCount(0);
  answer();
  await expect.poll(() => calls.end).toBe(1);
  expect(calls.signal).toBe(0);
});

test('a running session that loses its connection says why it ended', async ({ page }) => {
  const { player, calls, sockets } = await openPreparedSession(page, ['open', 'open']);
  await expect(phase(player, 'live')).toBeVisible();
  await page.evaluate(() => (window as unknown as RelayPage).__dropRelay());
  await expect(player.getByRole('alert')).toContainText(
    'Google Genie 4 realtime connection closed. This session has ended.',
  );
  await expect(player.getByTestId('world-session-summary')).toBeVisible();
  await freeze(page);
  await page.clock.runFor(30_000);
  expect(await sockets()).toHaveLength(1);
  expect(calls.end).toBe(1);
});

test('a session that reaches its time limit is not shown as a failure', async ({ page }) => {
  const { player } = await openPreparedSession(page, ['open']);
  await expect(phase(player, 'live')).toBeVisible();
  await page.evaluate(() =>
    (window as unknown as RelayPage).__sayRelay({
      event_type: 'error',
      error: {
        code: 'deadline_reached',
        message: 'World session reached its reserved duration limit.',
      },
    }),
  );
  await expect(phase(player, 'ended')).toBeVisible();
  await expect(player.getByRole('alert')).toHaveCount(0);
});

test('a session the server refused to start is not offered again', async ({ page }) => {
  const { player, calls, sockets } = await openPreparedSession(page, [], {
    signal: { status: 422, json: { error: { message: 'The seed image could not be read.' } } },
    afterSignal: { status: 'failed', settledMicros: 0, error: 'The seed image could not be read.' },
  });
  await expect(player.getByRole('alert')).toContainText('The seed image could not be read.');
  await expect(player.getByText(UNCLAIMED)).toHaveCount(0);
  await expect(page.getByRole('button', { name: START })).toHaveCount(0);
  expect(await sockets()).toHaveLength(0);
  expect(calls.end).toBe(0);
  await player.getByRole('button', { name: 'Prepare new session' }).click();
  await expect(player.getByText('Idle · No hold yet')).toBeVisible();
  await expect(player.getByRole('alert')).toHaveCount(0);
});

test('a session that runs in another tab is left alone', async ({ page }) => {
  const { player, calls } = await openPreparedSession(page, [], {
    signal: {
      status: 409,
      json: { error: { message: 'World session is no longer awaiting activation.' } },
    },
    afterSignal: { status: 'active' },
  });
  await expect(player.getByRole('alert')).toContainText('already running in another tab or app');
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await expect(player.getByText(UNCLAIMED)).toHaveCount(0);
  expect(calls.end).toBe(0);
});

test('a start that nobody can confirm is not called unstarted', async ({ page }) => {
  const { player, calls } = await openPreparedSession(page, [], {
    signal: {
      status: 502,
      json: { error: { message: 'Upstream interaction creation could not be confirmed.' } },
    },
    afterSignal: { error: 'Upstream interaction creation could not be confirmed.' },
  });
  await expect(player.getByRole('alert')).toContainText(
    'could not confirm whether this session started',
  );
  await expect(player.getByText(UNCLAIMED)).toHaveCount(0);
  await expect(page.getByRole('button', { name: START })).toHaveCount(0);
  expect(calls.end).toBe(1);
});

test('an unconfirmed start stays unconfirmed when its end fails too', async ({ page }) => {
  const { player } = await openPreparedSession(page, [], {
    signal: { status: 502, json: { error: { message: 'The start could not be confirmed.' } } },
    endOffline: true,
  });
  await expect(player.getByRole('alert')).toContainText('could not confirm that this session');
  await expect(player.getByText(UNCLAIMED)).toHaveCount(0);
  await expect(page.getByRole('button', { name: START })).toHaveCount(0);
});

for (const [name, attempts] of [
  ['after two failed connections', ['fail', 'fail']],
  ['after Stop', ['hang']],
] as const) {
  test(`an end that could not be confirmed ${name} is not reported as done`, async ({ page }) => {
    const { player, calls, sockets } = await openPreparedSession(page, [...attempts], {
      endOffline: true,
    });
    await expect.poll(async () => (await sockets()).length).toBeGreaterThan(0);
    if (attempts[0] === 'hang') await player.getByTestId('stop-world-session-btn').click();
    const alert = player.getByRole('alert');
    await expect(alert).toContainText('could not confirm that this session has ended');
    await expect(alert).not.toContainText('This session has ended');
    await expect(player.getByText(UNCLAIMED)).toHaveCount(0);
    expect(calls.end).toBe(1);
  });
}

test('Genie 4 names the connection speed it needs before the start', async ({ page }) => {
  await page.route('**/api/session', (route) =>
    route.fulfill({ json: { authenticated: false, oidcEnabled: true } }),
  );
  await page.goto('/playground?model=google%2Fgenie-4&operation=world-session');
  await expect(page.getByTestId('world-session-speed-note')).toContainText('120 Mbit/s');
  await page.goto('/playground?model=robbyant%2Flingbot-world-2&operation=world-session');
  await expect(page.getByTestId('world-session-disclosure')).toBeVisible();
  await expect(page.getByTestId('world-session-speed-note')).toHaveCount(0);
});

test('Start on a phone opens the world at its top', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const { player } = await openPreparedSession(page, ['open'], { unprepared: true });
  await expect(page.locator('#playground-result')).toBeFocused();
  await expect(player).toBeInViewport();
  const top = async () => (await page.locator('#playground-result').boundingBox())!.y;
  await expect.poll(top).toBeGreaterThanOrEqual(0);
  await expect.poll(top).toBeLessThan(200);
});
