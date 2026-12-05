import { applyPublicEdgeHeaders, forward } from '../proxy';
export const runtime = 'nodejs';
export const GET = async (request: Request) =>
  applyPublicEdgeHeaders(request, await forward(request, '/openapi.json'));
export const HEAD = async (request: Request) =>
  applyPublicEdgeHeaders(request, await forward(request, '/openapi.json'));
export const OPTIONS = (request: Request) => forward(request, '/openapi.json');
