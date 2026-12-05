import { webEdition } from '@opengen/web-edition';
import { forward } from '../../../proxy';

const notFound = () =>
  Response.json(
    { error: { code: 'not_found', message: 'Not found.' } },
    { status: 404, headers: { 'Cache-Control': 'no-store' } },
  );

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!webEdition.features.teams) return notFound();
  const { id } = await context.params;
  return forward(request, `/v1/members/${encodeURIComponent(id)}`);
}
export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!webEdition.features.teams) return notFound();
  const { id } = await context.params;
  return forward(request, `/v1/members/${encodeURIComponent(id)}`);
}
