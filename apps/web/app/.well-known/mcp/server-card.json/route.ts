import {
  buildMcpServerCard,
  wellKnownJsonResponse,
  wellKnownOptionsResponse,
} from '../../discovery';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET() {
  return wellKnownJsonResponse(buildMcpServerCard(), 'GET');
}

export function HEAD() {
  return wellKnownJsonResponse(buildMcpServerCard(), 'HEAD');
}

export function OPTIONS() {
  return wellKnownOptionsResponse();
}
