import { forward } from '../../../../proxy';

export const maxDuration = 60;

export async function GET(request: Request) {
  const url = new URL(request.url);
  return forward(request, `/v1/media/tasks/lookup${url.search}`);
}
