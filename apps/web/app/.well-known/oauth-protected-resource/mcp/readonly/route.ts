import { forward } from '../../../../proxy';
export const runtime = 'nodejs';
export const GET = (request: Request) =>
  forward(request, '/.well-known/oauth-protected-resource/mcp/readonly');
export const HEAD = (request: Request) =>
  forward(request, '/.well-known/oauth-protected-resource/mcp/readonly');
export const OPTIONS = (request: Request) =>
  forward(request, '/.well-known/oauth-protected-resource/mcp/readonly');
