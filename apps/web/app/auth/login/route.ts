import { siteOrigin } from '../../origin';
import { forward } from '../../proxy';
import { detectInAppBrowser, enhanceLoginHtmlForWebView } from './webview';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const kind = detectInAppBrowser(request.headers.get('user-agent'));
  const response = await forward(request, '/auth/login' + url.search);
  if (!kind || response.status !== 200) return response;

  const contentType = response.headers.get('content-type') ?? '';
  if (!/^text\/html\b/i.test(contentType)) return response;

  const html = await response.text();
  // Always construct the external Chrome handoff URL from canonical configured siteOrigin(),
  // never from untrusted request host headers.
  const pageUrl = new URL(`/auth/login${url.search}`, siteOrigin());
  const enhanced = enhanceLoginHtmlForWebView({
    html,
    csp: response.headers.get('content-security-policy'),
    kind,
    pageUrl,
  });

  const headers = new Headers(response.headers);
  headers.delete('content-length');
  if (enhanced.csp) {
    headers.set('content-security-policy', enhanced.csp);
  }
  const existingVary = headers.get('vary');
  if (!existingVary) {
    headers.set('vary', 'User-Agent');
  } else if (!/\buser-agent\b/i.test(existingVary)) {
    headers.set('vary', `${existingVary}, User-Agent`);
  }
  return new Response(enhanced.html, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export async function POST(request: Request) {
  return forward(request, '/auth/login' + new URL(request.url).search);
}
