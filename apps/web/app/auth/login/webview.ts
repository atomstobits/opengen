import { createHash } from 'node:crypto';

export type InAppBrowserKind = 'android-webview' | 'ios-webview';

const ANDROID_WEBVIEW_RE =
  /(?:;\s*wv\)|\bVersion\/\d+\.\d+\s+Chrome\/|\bTwitterAndroid\b|\bFBAN\b|\bFBAV\b|\bInstagram\b|\bLinkedInApp\b|\bLine\/|\bMicroMessenger\b|\bBytedanceWebview\b|\bMusical_ly\b|\bSnapchat\b|\bReddit\b)/i;

const IOS_INAPP_TOKEN_RE =
  /\b(?:Twitter|FBAN|FBAV|FBIOS|Instagram|LinkedInApp|Line\/|MicroMessenger|Threads|TikTok|BytedanceWebview|Snapchat|Reddit)\b/i;

export function detectInAppBrowser(userAgent: string | null | undefined): InAppBrowserKind | null {
  if (!userAgent) return null;
  if (/\bAndroid\b/i.test(userAgent)) {
    return ANDROID_WEBVIEW_RE.test(userAgent) ? 'android-webview' : null;
  }
  if (/\b(?:iPhone|iPad|iPod)\b/i.test(userAgent)) {
    if (IOS_INAPP_TOKEN_RE.test(userAgent)) return 'ios-webview';
    // Embedded WKWebView on iOS omits the "Safari/" token while retaining AppleWebKit.
    if (
      /\bAppleWebKit\//i.test(userAgent) &&
      !/\bSafari\//i.test(userAgent) &&
      !/\bCriOS\//i.test(userAgent) &&
      !/\bFxiOS\//i.test(userAgent) &&
      !/\bEdgiOS\//i.test(userAgent)
    ) {
      return 'ios-webview';
    }
  }
  return null;
}

export function buildAndroidChromeIntentUrl(pageUrl: URL): string | null {
  if (
    pageUrl.protocol !== 'https:' ||
    !pageUrl.host ||
    pageUrl.username ||
    pageUrl.password ||
    pageUrl.pathname !== '/auth/login'
  ) {
    return null;
  }
  const cleanUrl = new URL(pageUrl.toString());
  cleanUrl.hash = '';
  const pathWithQuery = `${cleanUrl.pathname}${cleanUrl.search}`;
  const fallback = encodeURIComponent(cleanUrl.href);
  return `intent://${cleanUrl.host}${pathWithQuery}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${fallback};end`;
}

function escapeHtmlAttr(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!,
  );
}

const WEBVIEW_EXTRA_CSS = [
  '.wv-banner{background:linear-gradient(135deg,rgba(247,212,114,.14) 0%,rgba(20,55,43,.84) 100%);border:1px solid rgba(247,212,114,.48);border-left:3px solid #f7d472;border-radius:10px;padding:12px 13px;margin:0 0 14px;text-align:left}',
  '.wv-banner.is-ios{background:linear-gradient(135deg,rgba(142,229,234,.13) 0%,rgba(20,55,43,.84) 100%);border-color:rgba(142,229,234,.44);border-left-color:#8ee5ea}',
  '.wv-eyebrow{display:inline-block;padding:2px 6px;border-radius:4px;background:#f7d472;color:#071e16;font-family:ui-monospace,"SF Mono",SFMono-Regular,Menlo,monospace;font-size:10.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;margin-bottom:5px}',
  '.wv-banner.is-ios .wv-eyebrow{background:#8ee5ea}',
  '.wv-banner > strong{display:block;color:#faf8f2;font-size:13.5px;font-weight:700;line-height:1.3;margin:0 0 4px}',
  '.wv-banner p{margin:0;color:#d6e0da;font-size:12.5px;line-height:1.45}',
  '.wv-banner p strong{color:#faf8f2;font-weight:600}',
  '.wv-cta{display:inline-flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:42px;margin-top:10px;padding:9px 14px;border-radius:9px;background:#faf8f2;color:#071e16 !important;border:1px solid #faf8f2;font-size:14px;font-weight:700;text-decoration:none !important;box-shadow:0 2px 10px rgba(2,12,8,.38)}',
  '.wv-cta:hover{background:#ffffff;color:#071e16 !important}',
  '.wv-google-dim{opacity:.58;position:relative}',
  '.wv-google-tag{font-size:11.5px;font-weight:500;color:#4a5d54;margin-left:2px}',
  '.wv-ios-otp-promote .email-form button[type=submit]{background:#d81757;color:#ffffff;border-color:#d81757;box-shadow:0 2px 10px rgba(216,23,87,.32)}',
  '.wv-ios-otp-promote .email-form button[type=submit]:hover{background:#bf124b;border-color:#bf124b}',
].join('');

const STYLE_SHA256_RE = /style-src\s+'sha256-[A-Za-z0-9+/=]+'/;

function renderWebViewBannerHtml(kind: InAppBrowserKind, pageUrl: URL): string {
  if (kind === 'android-webview') {
    const intentHref = buildAndroidChromeIntentUrl(pageUrl);
    const chromeButton = intentHref
      ? `<a class="wv-cta" href="${escapeHtmlAttr(intentHref)}" rel="nofollow">Open in Chrome for 1-tap Google ↗</a>`
      : '';
    return `<aside class="wv-banner is-android" role="note" data-testid="webview-auth-banner"><span class="wv-eyebrow">IN-APP BROWSER DETECTED</span><strong>Google sign-in is blocked inside this app browser</strong><p>Open this page in Chrome for 1-tap Google sign-in, or continue with GitHub or an email code below.</p>${chromeButton}</aside>`;
  }
  return `<aside class="wv-banner is-ios" role="note" data-testid="webview-auth-banner"><span class="wv-eyebrow">IN-APP BROWSER DETECTED</span><strong>Opened inside an in-app browser</strong><p>In-app browsers do not share your Safari session. Tap <strong>••• → Open in Safari</strong> for 1-tap Google sign-in, or use GitHub or an email code below.</p></aside>`;
}

export function enhanceLoginHtmlForWebView(params: {
  html: string;
  csp: string | null;
  kind: InAppBrowserKind;
  pageUrl: URL;
}): { html: string; csp: string | null } {
  const { html, csp, kind, pageUrl } = params;
  const providersMarker = '<div class="providers">';
  if (!html.includes(providersMarker)) {
    return { html, csp };
  }

  const styleMatch = html.match(/<style>([\s\S]*?)<\/style>/);
  if (!styleMatch) {
    return { html, csp };
  }

  // Only mutate the inline stylesheet if CSP is absent, explicitly allows style-src unsafe-inline,
  // or declares a style-src SHA-256 hash that we can deterministically recompute. Policies relying
  // on default-src fallback without style-src are left untouched.
  const hasHashStyleCsp = Boolean(csp && STYLE_SHA256_RE.test(csp));
  const hasUnsafeInlineStyleCsp = Boolean(csp && /style-src[^;]*'unsafe-inline'/.test(csp));
  if (csp && !hasHashStyleCsp && !hasUnsafeInlineStyleCsp) {
    return { html, csp };
  }

  const updatedCss = `${styleMatch[1]}${WEBVIEW_EXTRA_CSS}`;
  let nextHtml = html.replace(styleMatch[0], `<style>${updatedCss}</style>`);
  let nextCsp = csp;
  if (nextCsp && hasHashStyleCsp) {
    const updatedHash = createHash('sha256').update(updatedCss).digest('base64');
    nextCsp = nextCsp.replace(STYLE_SHA256_RE, `style-src 'sha256-${updatedHash}'`);
  }

  const bannerHtml = renderWebViewBannerHtml(kind, pageUrl);
  const providersReplacement =
    kind === 'ios-webview'
      ? `${bannerHtml}<div class="providers wv-ios-otp-promote">`
      : `${bannerHtml}${providersMarker}`;
  nextHtml = nextHtml.replace(providersMarker, providersReplacement);

  if (kind === 'android-webview') {
    nextHtml = nextHtml.replace(
      /(<a class="btn-oauth" href="\/auth\/start\/google\?[^"]*"[^>]*>[\s\S]*?<span>)(Continue with Google)(<\/span><\/a>)/,
      (_match, before: string, label: string, after: string) =>
        `${before.replace('class="btn-oauth"', 'class="btn-oauth wv-google-dim"')}${label} <span class="wv-google-tag">(Chrome required)</span>${after}`,
    );
  }

  return { html: nextHtml, csp: nextCsp };
}
