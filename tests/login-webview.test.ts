import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildAndroidChromeIntentUrl,
  detectInAppBrowser,
  enhanceLoginHtmlForWebView,
} from '../apps/web/app/auth/login/webview';

const mockForward = vi.fn();

vi.mock('../apps/web/app/proxy', () => ({
  forward: (...args: unknown[]) => mockForward(...args),
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe('in-app browser / WebView login detection and enhancement', () => {
  it('detects Android X / social WebViews while ignoring standard Chrome Mobile', () => {
    expect(
      detectInAppBrowser(
        'Mozilla/5.0 (Linux; Android 15; Pixel 9 Build/AP4A.250205.002; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/133.0.6943.137 Mobile Safari/537.36',
      ),
    ).toBe('android-webview');
    expect(
      detectInAppBrowser(
        'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.6943.137 Mobile Safari/537.36',
      ),
    ).toBeNull();
  });

  it('detects iOS X / social in-app browsers while ignoring Mobile Safari and Chrome iOS', () => {
    expect(
      detectInAppBrowser(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22C152 Twitter for iPhone',
      ),
    ).toBe('ios-webview');
    expect(
      detectInAppBrowser(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22C152',
      ),
    ).toBe('ios-webview');
    expect(
      detectInAppBrowser(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
      ),
    ).toBeNull();
    expect(
      detectInAppBrowser(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/133.0.6943.84 Mobile/15E148 Safari/604.1',
      ),
    ).toBeNull();
  });

  it('builds a safe Android Chrome intent URL only for HTTPS /auth/login URLs', () => {
    const intent = buildAndroidChromeIntentUrl(
      new URL('https://opengen.dev/auth/login?returnTo=%2Fplayground#frag'),
    );
    expect(intent).toBe(
      'intent://opengen.dev/auth/login?returnTo=%2Fplayground#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=https%3A%2F%2Fopengen.dev%2Fauth%2Flogin%3FreturnTo%3D%252Fplayground;end',
    );
    expect(buildAndroidChromeIntentUrl(new URL('http://localhost:3000/auth/login'))).toBeNull();
    expect(buildAndroidChromeIntentUrl(new URL('https://opengen.dev/other'))).toBeNull();
  });

  it('injects Android WebView recovery banner and recomputes the strict style-src SHA-256 CSP hash', () => {
    const baseCss = 'body{background:#061c15}';
    const baseHash = createHash('sha256').update(baseCss).digest('base64');
    const html = `<!doctype html><html><head><style>${baseCss}</style></head><body><div class="card"><div class="providers"><a class="btn-oauth" href="/auth/start/google?t=abc" rel="nofollow"><svg></svg><span>Continue with Google</span></a></div></div></body></html>`;
    const csp = `default-src 'none'; style-src 'sha256-${baseHash}'; form-action 'self'`;

    const enhanced = enhanceLoginHtmlForWebView({
      html,
      csp,
      kind: 'android-webview',
      pageUrl: new URL('https://opengen.dev/auth/login?returnTo=%2Fplayground'),
    });

    expect(enhanced.html).toContain('data-testid="webview-auth-banner"');
    expect(enhanced.html).toContain('Open in Chrome for 1-tap Google');
    expect(enhanced.html).toContain(
      'intent://opengen.dev/auth/login?returnTo=%2Fplayground#Intent;',
    );
    expect(enhanced.html).toContain('wv-google-dim');

    const styleMatch = enhanced.html.match(/<style>([\s\S]*?)<\/style>/);
    expect(styleMatch).toBeTruthy();
    const expectedHash = createHash('sha256').update(styleMatch![1]!).digest('base64');
    expect(enhanced.csp).toContain(`style-src 'sha256-${expectedHash}'`);
    expect(enhanced.csp).not.toContain(`style-src 'sha256-${baseHash}'`);
  });

  it('injects iOS in-app browser banner without mutating an unrecognized non-hash style-src CSP', () => {
    const baseCss = 'body{background:#061c15}';
    const baseHash = createHash('sha256').update(baseCss).digest('base64');
    const html = `<!doctype html><html><head><style>${baseCss}</style></head><body><div class="card"><div class="providers"><a class="btn-oauth" href="/auth/start/google?t=abc"><span>Continue with Google</span></a></div></div></body></html>`;

    const iosEnhanced = enhanceLoginHtmlForWebView({
      html,
      csp: `default-src 'none'; style-src 'sha256-${baseHash}';`,
      kind: 'ios-webview',
      pageUrl: new URL('https://opengen.dev/auth/login'),
    });
    expect(iosEnhanced.html).toContain('wv-ios-otp-promote');
    expect(iosEnhanced.html).toContain('Open in Safari');

    const strictNonceCsp = `default-src 'none'; style-src 'nonce-abc123';`;
    const untouched = enhanceLoginHtmlForWebView({
      html,
      csp: strictNonceCsp,
      kind: 'android-webview',
      pageUrl: new URL('https://opengen.dev/auth/login'),
    });
    expect(untouched.html).toBe(html);
    expect(untouched.csp).toBe(strictNonceCsp);

    const defaultSrcHashCsp = `default-src 'sha256-${baseHash}';`;
    const untouchedFallback = enhanceLoginHtmlForWebView({
      html,
      csp: defaultSrcHashCsp,
      kind: 'android-webview',
      pageUrl: new URL('https://opengen.dev/auth/login'),
    });
    expect(untouchedFallback.html).toBe(html);
    expect(untouchedFallback.csp).toBe(defaultSrcHashCsp);
  });

  it('GET /auth/login preserves Set-Cookie, uses canonical siteOrigin(), and passes through desktop requests unchanged', async () => {
    vi.stubEnv('OPENGEN_PUBLIC_URL', 'https://opengen.dev');
    const { GET } = await import('../apps/web/app/auth/login/route');
    const baseCss = 'body{background:#061c15}';
    const baseHash = createHash('sha256').update(baseCss).digest('base64');
    const loginHtml = `<!doctype html><html><head><style>${baseCss}</style></head><body><div class="card"><div class="providers"><a class="btn-oauth" href="/auth/start/google?t=tok" rel="nofollow"><svg></svg><span>Continue with Google</span></a></div></div></body></html>`;

    const makeBackendResponse = () => {
      const headers = new Headers({
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': `default-src 'none'; style-src 'sha256-${baseHash}'; form-action 'self'`,
      });
      headers.append('set-cookie', 'og_login_intent=signed1; Path=/; HttpOnly; Secure');
      return new Response(loginHtml, { status: 200, headers });
    };

    mockForward.mockResolvedValueOnce(makeBackendResponse());
    const androidRes = await GET(
      new Request('https://evil.example/auth/login?returnTo=%2Fplayground', {
        headers: {
          'user-agent':
            'Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/133.0.6943.137 Mobile Safari/537.36',
          'x-forwarded-host': 'spoofed.example',
        },
      }),
    );
    const androidBody = await androidRes.text();
    expect(androidRes.headers.getSetCookie()).toEqual([
      'og_login_intent=signed1; Path=/; HttpOnly; Secure',
    ]);
    expect(androidRes.headers.get('vary')).toContain('User-Agent');
    // Must use canonical siteOrigin() (opengen.dev), never request Host or x-forwarded-host.
    expect(androidBody).toContain('intent://opengen.dev/auth/login?returnTo=%2Fplayground#Intent;');
    expect(androidBody).not.toContain('spoofed.example');
    expect(androidBody).not.toContain('evil.example');

    mockForward.mockResolvedValueOnce(makeBackendResponse());
    const desktopRes = await GET(
      new Request('https://opengen.dev/auth/login', {
        headers: {
          'user-agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
        },
      }),
    );
    expect(await desktopRes.text()).toBe(loginHtml);
  });
});
