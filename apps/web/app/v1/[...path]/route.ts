import { nativeGateway, nativeRoute } from '../../native-gateway';
import {
  applyPublicEdgeHeaders,
  forward,
  publicCorsAllowMethods,
  publicCorsHeaders,
} from '../../proxy';
export const runtime = 'nodejs';
export const maxDuration = 60;
const handlePublicCapable = async (request: Request): Promise<Response> =>
  applyPublicEdgeHeaders(request, await nativeGateway(request));
export const GET = handlePublicCapable;
export const HEAD = handlePublicCapable;
export const POST = handlePublicCapable;
export const PUT = handlePublicCapable;
export const PATCH = handlePublicCapable;
export const DELETE = handlePublicCapable;
export async function OPTIONS(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const route = nativeRoute(url.pathname);
  if (!route) return applyPublicEdgeHeaders(request, await nativeGateway(request));
  const cors = publicCorsHeaders(route.path, { preflight: true });
  if (!cors) return applyPublicEdgeHeaders(request, await nativeGateway(request));
  if (process.env.MEDIA_ROUTER_API_URL) {
    return forward(request, route.path + url.search);
  }
  return new Response(null, {
    status: 204,
    headers: {
      Allow: publicCorsAllowMethods(route.path)!,
      'Cache-Control': 'no-store',
      ...cors,
    },
  });
}
