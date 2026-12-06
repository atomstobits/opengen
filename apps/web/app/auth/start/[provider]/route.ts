import { forward } from '../../../proxy';

export async function GET(request: Request) {
  const url = new URL(request.url);
  return forward(request, `${url.pathname}${url.search}`);
}
