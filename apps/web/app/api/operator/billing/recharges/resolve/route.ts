import { webEdition } from '@opengen/web-edition';
import { forward } from '../../../../../proxy';

const notFound = () =>
  Response.json(
    { error: { code: 'not_found', message: 'Not found.' } },
    { status: 404, headers: { 'Cache-Control': 'no-store' } },
  );

export async function POST(request: Request) {
  if (!webEdition.features.operatorBilling) return notFound();
  return forward(request, '/v1/operator/billing/recharges/resolve');
}
