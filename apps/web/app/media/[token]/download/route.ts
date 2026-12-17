import { forward } from '../../../proxy';

export const dynamic = 'force-dynamic';

async function handle(
  request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token } = await context.params;
  // Strip any caller-appended query parameters before forwarding to the attachment endpoint.
  return forward(request, `/media/${encodeURIComponent(token)}/download`);
}

export const GET = handle;
export const HEAD = handle;
