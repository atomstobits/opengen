import { webEdition } from '@opengen/web-edition';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function notFoundResponse(): Response {
  return Response.json(
    { error: { code: 'not_found', message: 'Not found.' } },
    { status: 404, headers: { 'Cache-Control': 'no-store' } },
  );
}

async function handle(
  request: Request,
  context: { params: Promise<{ path?: string[] }> },
): Promise<Response> {
  if (!webEdition.handleAnalyticsProxy) return notFoundResponse();
  const { path = [] } = await context.params;
  return webEdition.handleAnalyticsProxy(request, path);
}

export async function GET(
  request: Request,
  context: { params: Promise<{ path?: string[] }> },
): Promise<Response> {
  return handle(request, context);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ path?: string[] }> },
): Promise<Response> {
  return handle(request, context);
}
