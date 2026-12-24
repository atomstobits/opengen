import { describe, expect, it, vi } from 'vitest';
import { createForwarder } from '../apps/web/app/proxy';
import { visitorAddress } from '../apps/web/app/visitor-address';
import { verifyClientIpProof } from '../apps/server/src/client-ip';

const cloudflare = '172.70.38.12';

describe('the address of a visitor behind Cloudflare', () => {
  it('is the one Cloudflare names, when the request came from Cloudflare', () => {
    expect(visitorAddress(cloudflare, '203.0.113.5')).toBe('203.0.113.5');
    expect(visitorAddress('2606:4700:10::1', '203.0.113.5')).toBe('203.0.113.5');
  });

  it('is the caller itself when it only claims to come from Cloudflare', () => {
    for (const caller of ['198.51.100.42', '172.80.0.1', '2001:db8::1'])
      expect(visitorAddress(caller, '203.0.113.5'), caller).toBe(caller);
  });

  it('stays the address of the server when Cloudflare names nobody', () => {
    for (const named of [null, '', 'unknown', '203.0.113.5, 203.0.113.6'])
      expect(visitorAddress(cloudflare, named), String(named)).toBe(cloudflare);
  });

  it('counts one IPv6 network as one visitor, who can use any address in it', () => {
    expect(visitorAddress(cloudflare, '2001:db8:12:34:aaaa:bbbb:cccc:dddd')).toBe(
      '2001:db8:12:34::',
    );
    expect(visitorAddress(cloudflare, '2001:db8:12:34::9')).toBe('2001:db8:12:34::');
    expect(visitorAddress(cloudflare, '2001:db8:12:35::9')).toBe('2001:db8:12:35::');
    expect(visitorAddress(cloudflare, '2001:db8::1')).toBe('2001:db8::');
    expect(visitorAddress(cloudflare, '::ffff:203.0.113.5')).toBe('203.0.113.5');
  });

  it('reaches the API in the signed header, so limits count people', async () => {
    const secret = 's'.repeat(40);
    const now = 1_800_000_000_000;
    const request = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    const forward = createForwarder({
      env: {
        NODE_ENV: 'test',
        MEDIA_ROUTER_API_URL: 'http://127.0.0.1:4100',
        VERCEL: '1',
        OPENGEN_PROXY_CLIENT_SECRET: secret,
      },
      request,
      now: () => now,
    });
    const seen = async (headers: Record<string, string>) => {
      request.mockClear();
      await forward(
        new Request('https://gateway.example/oauth/token', { method: 'POST', headers, body: '' }),
        '/oauth/token',
      );
      const sent = new Headers(request.mock.calls[0]?.[1]?.headers);
      expect(sent.has('cf-connecting-ip')).toBe(false);
      return verifyClientIpProof({
        proof: sent.get('x-opengen-client-ip-proof'),
        secret,
        method: 'POST',
        pathname: '/oauth/token',
        nowMs: now,
      });
    };
    expect(
      await seen({ 'x-vercel-forwarded-for': cloudflare, 'cf-connecting-ip': '203.0.113.5' }),
    ).toBe('203.0.113.5');
    expect(
      await seen({ 'x-vercel-forwarded-for': '198.51.100.42', 'cf-connecting-ip': '203.0.113.5' }),
    ).toBe('198.51.100.42');
  });
});
