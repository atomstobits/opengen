import {
  buildAgentCardDocument,
  wellKnownJsonResponse,
  wellKnownOptionsResponse,
} from '../discovery';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET() {
  return wellKnownJsonResponse(buildAgentCardDocument(), 'GET');
}

export function HEAD() {
  return wellKnownJsonResponse(buildAgentCardDocument(), 'HEAD');
}

export function OPTIONS() {
  return wellKnownOptionsResponse();
}
