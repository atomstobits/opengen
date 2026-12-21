import {
  buildMcpPointerDocument,
  wellKnownJsonResponse,
  wellKnownOptionsResponse,
} from '../discovery';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET() {
  return wellKnownJsonResponse(buildMcpPointerDocument(), 'GET');
}

export function HEAD() {
  return wellKnownJsonResponse(buildMcpPointerDocument(), 'HEAD');
}

export function OPTIONS() {
  return wellKnownOptionsResponse();
}
