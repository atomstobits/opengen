import { buildGlamaDocument, wellKnownJsonResponse, wellKnownOptionsResponse } from '../discovery';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET() {
  return wellKnownJsonResponse(buildGlamaDocument(), 'GET');
}

export function HEAD() {
  return wellKnownJsonResponse(buildGlamaDocument(), 'HEAD');
}

export function OPTIONS() {
  return wellKnownOptionsResponse();
}
