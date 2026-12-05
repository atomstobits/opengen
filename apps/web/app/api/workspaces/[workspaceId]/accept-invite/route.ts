import { webEdition } from '@opengen/web-edition';
import { forward } from '../../../../proxy';

const notFound = () =>
  Response.json(
    { error: { code: 'not_found', message: 'Not found.' } },
    { status: 404, headers: { 'Cache-Control': 'no-store' } },
  );

export async function POST(
  request: Request,
  context: { params: Promise<{ workspaceId: string }> },
) {
  if (!webEdition.features.teams) return notFound();
  const { workspaceId } = await context.params;
  return forward(request, `/v1/workspaces/${encodeURIComponent(workspaceId)}/accept-invite`);
}
