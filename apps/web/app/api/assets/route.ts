import { forward } from '../../proxy';
export const maxDuration = 60;
export async function GET(request: Request) {
  const url = new URL(request.url);
  return forward(request, `/v1/assets${url.search}`);
}
export async function POST(request: Request) {
  return forward(request, '/v1/assets');
}
export async function DELETE(request: Request) {
  const url = new URL(request.url);
  return forward(request, `/v1/assets${url.search}`);
}
