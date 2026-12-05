import { forward } from '../../proxy';

export const dynamic = 'force-dynamic';

async function handle(
  request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token } = await context.params;
  // Strip any caller-appended query parameters (such as ?utm_source=chatgpt.com) before forwarding.
  return forward(request, `/media/${encodeURIComponent(token)}`);
}

export const GET = handle;
export const HEAD = handle;
