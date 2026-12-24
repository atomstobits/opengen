import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { NextRequest } from 'next/server';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, describe, expect, it } from 'vitest';
import { readUserCode } from '@media-router/contracts';
import { GET as shortAddress } from '../apps/web/app/device/route';
import { returnAddress } from '../apps/web/app/oauth/consent/return-address';
import { openRequest } from '../apps/web/app/oauth/device/open-request';
import nextConfig from '../apps/web/next.config';
import { proxy } from '../apps/web/proxy';
import { renderedText } from './helpers/rendered-text';

const ossRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const requireFromTest = createRequire(import.meta.url);
const nodeModules = dirname(dirname(requireFromTest.resolve('react/package.json')));
const temporary = await mkdtemp(join(nodeModules, '.device-page-ui-'));
const bundle = join(temporary, 'device-page.cjs');
await build({
  stdin: {
    contents: `export { default as DevicePage, metadata } from './apps/web/app/oauth/device/page';
      export { DeviceCheck } from './apps/web/app/oauth/device/device-check';`,
    resolveDir: ossRoot,
    loader: 'tsx',
  },
  outfile: bundle,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  jsx: 'automatic',
  alias: {
    '@opengen/web-edition': resolve(ossRoot, 'apps/web/app/edition-oss.ts'),
    '@opengen/web-edition/client': resolve(ossRoot, 'apps/web/app/edition-client-oss.ts'),
  },
  external: ['react', 'react-dom', 'react/jsx-runtime', 'next/image', 'next/link'],
  loader: { '.css': 'empty' },
});
const { DevicePage, metadata, DeviceCheck } = requireFromTest(bundle) as {
  DevicePage: typeof import('../apps/web/app/oauth/device/page').default;
  metadata: typeof import('../apps/web/app/oauth/device/page').metadata;
  DeviceCheck: typeof import('../apps/web/app/oauth/device/device-check').DeviceCheck;
};
afterAll(() => rm(temporary, { recursive: true, force: true }));

const render = async (query: Record<string, string | string[]>) =>
  renderToStaticMarkup(await DevicePage({ searchParams: Promise.resolve(query) }));

describe('reading a sign-in code', () => {
  it('returns the code as the terminal shows it, or nothing', () => {
    for (const typed of ['WDJB-MJHT', 'wdjbmjht', ' wdjb mjht ', 'W D J B – M J H T'])
      expect(readUserCode(typed), typed).toBe('WDJB-MJHT');
    for (const wrong of [
      '',
      'WDJB',
      'WDJB-MJHTT',
      'WDJB-MJHA',
      'WDJB-MJH1',
      '<script>',
      'WDJB-MJHT1',
    ])
      expect(readUserCode(wrong), wrong).toBeNull();
  });
});

describe('/device', () => {
  const follow = (address: string) => shortAddress(new Request(`https://opengen.dev${address}`));

  it('leads to the code page and keeps the code', () => {
    const response = follow('/device?user_code=wdjbmjht');
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('/oauth/device?user_code=WDJB-MJHT');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('carries nothing else on, wherever a link tries to lead', () => {
    for (const address of [
      '/device',
      '/device?user_code=',
      '/device?user_code=https://attacker.example',
      '/device?user_code=%0d%0aLocation:%20https://attacker.example',
      '/device?returnTo=https://attacker.example&result=approved',
    ])
      expect(follow(address).headers.get('location'), address).toBe('/oauth/device');
  });

  it('is not taken for a model provider', () => {
    for (const accept of ['text/html', 'text/markdown', '*/*'])
      expect(
        proxy(
          new NextRequest('https://opengen.dev/device?user_code=WDJB-MJHT', {
            headers: { accept },
          }),
        ).headers.get('x-middleware-next'),
        accept,
      ).toBe('1');
  });
});

describe('/oauth/device', () => {
  const warning =
    'If someone sent you this link or code, close this page. Approving it lets them spend your credit.';

  it('asks for the code', async () => {
    const html = await render({});
    expect(html).toContain('Connect a device');
    expect(html).toContain('Enter the code shown in your terminal.');
    expect(html).toContain(warning);
    expect(html).toContain('Continue only if you just ran');
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*>Continue/);
  });

  it('shows a code from the link to compare, behind the same button and warning', async () => {
    const html = await render({ user_code: 'wdjbmjht' });
    expect(html).toContain('value="WDJB-MJHT"');
    expect(html).toContain('Check that your terminal shows this code.');
    expect(html).toContain(warning);
    expect(html).toContain('data-og-private="true"');
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*>Continue/);
    // The link alone leads nowhere: no address that a page could follow by itself.
    expect(html).not.toContain('/oauth/consent');
    expect(html).not.toContain('http-equiv');
  });

  it('never repeats what a link made up', async () => {
    for (const made of ['"><img src=x onerror=alert(1)>', 'Free credit, press Continue'])
      expect(await render({ user_code: made })).toBe(await render({}));
    expect(await render({ user_code: ['WDJB-MJHT', 'BCDF-GHJK'] })).toBe(await render({}));
    expect(await render({ result: 'anything' })).toBe(await render({}));
  });

  it('says what happens after the answer', async () => {
    const approved = await render({ result: 'approved' });
    expect(approved).toContain('Connected');
    expect(approved).toContain(
      'Go back to your terminal or agent. If it is waiting, it continues by itself in a few seconds.',
    );
    const denied = await render({ result: 'denied' });
    expect(denied).toContain('Not connected');
    for (const html of [approved, denied]) {
      expect(html).not.toContain('<form');
      expect(html).not.toContain('127.0.0.1');
    }
  });

  it('stays out of search, frames, caches and other sites’ scripts', async () => {
    expect(metadata.robots).toMatchObject({ index: false });
    const rules = (await nextConfig.headers!()).filter((rule) => rule.source === '/oauth/device');
    expect(rules).toHaveLength(1);
    const headers = new Map(rules[0]!.headers.map(({ key, value }) => [key, value]));
    expect(headers.get('X-Frame-Options')).toBe('DENY');
    expect(headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(headers.get('Cache-Control')).toBe('no-store');
    const policy = headers.get('Content-Security-Policy')!;
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("form-action 'self'");
    expect(policy).not.toMatch(/https:\/\/|https:[;\s]/);
  });
});

describe('sending the code', () => {
  const answer = (status: number, body: unknown) => async () => Response.json(body, { status });

  it('opens the approval page of the request the code belongs to', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const requestId = `og_req_${'a'.repeat(43)}`;
    const opened = await openRequest(' wdjb mjht', async (url, init) => {
      calls.push({ url: String(url), init });
      return Response.json({ requestId });
    });
    expect(opened).toEqual({ location: `/oauth/consent?request=${requestId}` });
    // The code travels in the body, never in an address.
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/api/oauth/device');
    expect(calls[0]!.init).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ userCode: 'WDJB-MJHT' }),
    });
  });

  it('explains every other outcome and what to do next', async () => {
    const wrong = 'That code is wrong or has expired. Run opengen login again to get a new one.';
    expect(
      await openRequest('WDJB', async () => {
        throw new Error('A code that cannot be right is not sent.');
      }),
    ).toEqual({ problem: wrong });
    expect(await openRequest('WDJB-MJHT', answer(400, { error: 'invalid_user_code' }))).toEqual({
      problem: wrong,
    });
    expect(await openRequest('WDJB-MJHT', answer(429, { error: 'slow_down' }))).toEqual({
      problem: 'Too many codes were tried from this network. Wait an hour, then try again.',
    });
    for (const reply of [
      answer(503, { error: 'temporarily_unavailable' }),
      answer(200, { requestId: 'https://attacker.example' }),
      answer(200, {}),
      async () => new Response('<html>', { status: 200 }),
      async () => {
        throw new TypeError('Failed to fetch');
      },
    ])
      expect(await openRequest('WDJB-MJHT', reply)).toEqual({
        problem: 'Sign-in is not available right now. Wait a minute, then press Continue again.',
      });
  });
});

describe('the approval page for a terminal on another device', () => {
  // A link can lead straight here, so everything the code page says must be here too.
  it('shows the code and the same warning as the code page', async () => {
    const html = renderToStaticMarkup(createElement(DeviceCheck, { userCode: 'WDJB-MJHT' }));
    expect(html).toContain('Check that your terminal shows this code.');
    expect(html).toContain('WDJB-MJHT');
    const [warning] = /<p[^>]*>Continue only if.*?<\/p>/.exec(html)!;
    expect(renderedText(warning)).toBe(
      'Continue only if you just ran opengen login yourself. If someone sent you this link or code, close this page. Approving it lets them spend your credit.',
    );
    expect(renderedText(await render({}))).toContain(renderedText(warning));
  });
});

describe('leaving the approval page', () => {
  const page = 'https://gateway.example';
  const refused = 'The client redirect changed. Start again from your agent.';

  it('follows an ordinary sign-in only to the origin that the page showed', () => {
    const shown = { redirectOrigin: 'http://127.0.0.1:4100' };
    expect(returnAddress('http://127.0.0.1:4100/callback?code=1', shown, page).href).toBe(
      'http://127.0.0.1:4100/callback?code=1',
    );
    for (const other of [
      'http://127.0.0.1:4101/callback',
      'https://attacker.example/callback',
      `${page}/oauth/device?result=approved`,
    ])
      expect(() => returnAddress(other, shown, page), other).toThrow(refused);
  });

  it('keeps a sign-in from another device on our own result page', () => {
    const shown = { redirectOrigin: 'http://127.0.0.1', otherDevice: true };
    for (const result of ['approved', 'denied'])
      expect(returnAddress(`${page}/oauth/device?result=${result}`, shown, page).href).toBe(
        `${page}/oauth/device?result=${result}`,
      );
    for (const other of [
      'http://127.0.0.1/callback?code=1',
      'https://attacker.example/oauth/device?result=approved',
      `${page}/billing`,
      `${page}/oauth/device/../../billing`,
    ])
      expect(() => returnAddress(other, shown, page), other).toThrow(refused);
  });
});
