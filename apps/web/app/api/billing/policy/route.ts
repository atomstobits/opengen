import { webEdition } from '@opengen/web-edition';
import { forward } from '../../../proxy';

const notFound = () =>
  Response.json(
    { error: { code: 'not_found', message: 'Not found.' } },
    { status: 404, headers: { 'Cache-Control': 'no-store' } },
  );

export async function GET(request: Request) {
  if (!webEdition.features.billing) return notFound();
  return forward(request, '/v1/billing/policy');
}
export async function PUT(request: Request) {
  if (!webEdition.features.billing) return notFound();
  return forward(request, '/v1/billing/policy');
}
