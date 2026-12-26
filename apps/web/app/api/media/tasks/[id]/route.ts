import { forward } from '../../../../proxy';

export const maxDuration = 60;

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const url = new URL(request.url);
  return forward(request, `/v1/media/tasks/${encodeURIComponent(id)}${url.search}`);
}
