import { forward } from '../../../proxy';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token } = await context.params;
  // Strip caller-appended tracking query parameters (such as ?utm_source=chatgpt.com) before forwarding.
  return forward(request, `/billing/pay/${encodeURIComponent(token)}`);
}

// Explicitly reject HEAD so Next.js does not auto-invoke GET on link-preview HEAD probes.
export function HEAD(): Response {
  return new Response(null, {
    status: 405,
    headers: {
      Allow: 'GET',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}
