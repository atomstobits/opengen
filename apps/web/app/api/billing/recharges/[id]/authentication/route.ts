import { webEdition } from '@opengen/web-edition';
import { forward } from '../../../../../proxy';

const notFound = () =>
  Response.json(
    { error: { code: 'not_found', message: 'Not found.' } },
    { status: 404, headers: { 'Cache-Control': 'no-store' } },
  );

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!webEdition.features.billing) return notFound();
  const { id } = await context.params;
  return forward(request, `/v1/billing/recharges/${encodeURIComponent(id)}/authentication`);
}
