import { webEdition } from '@opengen/web-edition';
import { forward } from '../../../proxy';

const notFound = () =>
  Response.json(
    { error: { code: 'not_found', message: 'Not found.' } },
    { status: 404, headers: { 'Cache-Control': 'no-store' } },
  );

export async function POST(request: Request) {
  if (!webEdition.features.billing) return notFound();
  const response = await forward(request, '/v1/billing/owner');
  const headers = new Headers(response.headers);
  headers.set('cache-control', 'private, no-store');
  return new Response(response.body, { status: response.status, headers });
}
