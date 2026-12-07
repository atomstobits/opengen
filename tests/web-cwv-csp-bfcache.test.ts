import { afterEach, describe, expect, it, vi } from 'vitest';
import { subscribeBroadcastChannel } from '../apps/web/app/session-broadcast';

describe('bfcache-safe BroadcastChannel subscription', () => {
  const originalWindow = globalThis.window;
  const originalBroadcastChannel = globalThis.BroadcastChannel;

  afterEach(() => {
    Object.defineProperty(globalThis, 'window', {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'BroadcastChannel', {
      value: originalBroadcastChannel,
      configurable: true,
      writable: true,
    });
    vi.restoreAllMocks();
  });

  it('closes BroadcastChannel on pagehide, reopens on pageshow, and calls onRestore only when persisted', () => {
    const listeners = new Map<string, Set<(event: unknown) => void>>();
    const fakeWindow = {
      addEventListener(type: string, fn: (event: unknown) => void) {
        const set = listeners.get(type) ?? new Set();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener(type: string, fn: (event: unknown) => void) {
        listeners.get(type)?.delete(fn);
      },
    };
    const emit = (type: string, event: unknown) => {
      for (const fn of listeners.get(type) ?? []) fn(event);
    };

    const instances: Array<{
      name: string;
      closed: boolean;
      onmessage: ((event: MessageEvent) => void) | null;
      close: () => void;
    }> = [];

    class FakeBroadcastChannel {
      name: string;
      closed = false;
      onmessage: ((event: MessageEvent) => void) | null = null;
      constructor(name: string) {
        this.name = name;
        instances.push(this);
      }
      close() {
        this.closed = true;
      }
    }

    Object.defineProperty(globalThis, 'window', {
      value: fakeWindow,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'BroadcastChannel', {
      value: FakeBroadcastChannel,
      configurable: true,
      writable: true,
    });

    const onMessage = vi.fn();
    const onHide = vi.fn();
    const onRestore = vi.fn();
    const unsubscribe = subscribeBroadcastChannel('opengen-session', onMessage, {
      onHide,
      onRestore,
    });

    expect(instances).toHaveLength(1);
    expect(instances[0]!.name).toBe('opengen-session');
    expect(instances[0]!.closed).toBe(false);

    // Receiving a message works while open.
    instances[0]!.onmessage?.({ data: { type: 'changed' } } as MessageEvent);
    expect(onMessage).toHaveBeenCalledTimes(1);

    // Leaving the page (bfcache freeze) must close the channel immediately and notify onHide.
    emit('pagehide', { persisted: true });
    expect(instances[0]!.closed).toBe(true);
    expect(instances[0]!.onmessage).toBeNull();
    expect(onHide).toHaveBeenCalledTimes(1);
    expect(onHide).toHaveBeenLastCalledWith({ persisted: true });

    // Non-persisted pageshow reopens the channel without triggering onRestore.
    emit('pageshow', { persisted: false });
    expect(instances).toHaveLength(2);
    expect(instances[1]!.closed).toBe(false);
    expect(onRestore).not.toHaveBeenCalled();

    // Closing on pagehide and restoring from bfcache reopens and runs onRestore.
    emit('pagehide', { persisted: true });
    expect(instances[1]!.closed).toBe(true);
    expect(onHide).toHaveBeenCalledTimes(2);
    emit('pageshow', { persisted: true });
    expect(instances).toHaveLength(3);
    expect(instances[2]!.closed).toBe(false);
    expect(onRestore).toHaveBeenCalledTimes(1);

    // Unsubscribing closes the active channel and detaches lifecycle listeners.
    unsubscribe();
    expect(instances[2]!.closed).toBe(true);
    expect(listeners.get('pagehide')?.size ?? 0).toBe(0);
    expect(listeners.get('pageshow')?.size ?? 0).toBe(0);
  });
});

describe('Next.js bundler-safe cssChunking config', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('omits Turbopack-only graph cssChunking when TURBOPACK is unset (e.g. next dev --webpack) and enables it under Turbopack', async () => {
    vi.resetModules();
    vi.stubEnv('TURBOPACK', '');
    const webpackConfig = (await import('../apps/web/next.config')).default;
    expect(webpackConfig.experimental?.cssChunking).toBeUndefined();

    vi.resetModules();
    vi.stubEnv('TURBOPACK', '1');
    const turbopackConfig = (await import('../apps/web/next.config')).default;
    expect(turbopackConfig.experimental?.cssChunking).toEqual({
      type: 'graph',
      requestCost: 8000,
      weightDistribution: 1,
    });
  });

  it('allows same-origin microphone access strictly on /playground while keeping microphone=() on all other HTML pages', async () => {
    vi.resetModules();
    const config = (await import('../apps/web/next.config')).default;
    const rules = (await config.headers?.()) ?? [];
    const defaultRule = rules.find((rule) =>
      rule.headers.some((h) => h.key === 'Content-Security-Policy'),
    );
    const playgroundRule = rules.find((rule) => rule.source === '/playground');

    expect(defaultRule?.headers.find((h) => h.key === 'Permissions-Policy')?.value).toBe(
      'camera=(), microphone=(), geolocation=()',
    );
    expect(playgroundRule?.headers.find((h) => h.key === 'Permissions-Policy')?.value).toBe(
      'camera=(), microphone=(self), geolocation=()',
    );
    expect(rules.indexOf(playgroundRule!)).toBeGreaterThan(rules.indexOf(defaultRule!));
  });
});

describe('Zod browser jitless CSP safety', () => {
  const originalWindow = globalThis.window;

  afterEach(async () => {
    Object.defineProperty(globalThis, 'window', {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
    vi.resetModules();
  });

  it('enables Zod jitless mode in browser environments so strict CSPs do not report eval violations', async () => {
    vi.resetModules();
    Object.defineProperty(globalThis, 'window', {
      value: {},
      configurable: true,
      writable: true,
    });
    const { z } = await import('../packages/contracts/src/zod-browser');
    expect(z.config().jitless).toBe(true);
    expect(z.object({ ok: z.boolean() }).parse({ ok: true })).toEqual({ ok: true });
    // Restore Node default so sibling tests keep normal config.
    z.config({ jitless: false });
  });
});
