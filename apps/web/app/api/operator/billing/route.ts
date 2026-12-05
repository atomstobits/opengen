import { webEdition } from '@opengen/web-edition';
import { forward } from '../../../proxy';

const notFound = () =>
  Response.json(
    { error: { code: 'not_found', message: 'Not found.' } },
    { status: 404, headers: { 'Cache-Control': 'no-store' } },
  );

export async function GET(request: Request) {
  if (!webEdition.features.operatorBilling) return notFound();
  const input = new URL(request.url).searchParams;
  if (
    [...input.keys()].some((key) => !['workspaceId'].includes(key)) ||
    input.getAll('workspaceId').length > 1
  )
    return Response.json(
      { error: 'Unsupported operator billing filter.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  return forward(request, `/v1/operator/billing${input.size ? `?${input.toString()}` : ''}`);
}
