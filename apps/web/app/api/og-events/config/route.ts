import { webEdition } from '@opengen/web-edition';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function notFoundResponse(): Response {
  return Response.json(
    { error: { code: 'not_found', message: 'Not found.' } },
    { status: 404, headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function GET(request: Request): Promise<Response> {
  if (!webEdition.handleAnalyticsConfig) return notFoundResponse();
  return webEdition.handleAnalyticsConfig(request);
}
