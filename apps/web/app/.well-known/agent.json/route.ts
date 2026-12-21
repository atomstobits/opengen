import { agentLegacyRedirectResponse, wellKnownOptionsResponse } from '../discovery';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET() {
  return agentLegacyRedirectResponse();
}

export function HEAD() {
  return agentLegacyRedirectResponse();
}

export function OPTIONS() {
  return wellKnownOptionsResponse();
}
