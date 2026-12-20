import { hasMcpClientRequestHeaders } from '@media-router/contracts';
import { forward } from '../proxy';
import { mcpDocsPermanentRedirect, mcpMethodNotAllowedResponse } from '../mcp/handlers';

export const runtime = 'nodejs';
export const maxDuration = 60;

export const POST = (request: Request) => forward(request, '/mcp');
export const OPTIONS = (request: Request) => forward(request, '/mcp');
export const DELETE = () => mcpMethodNotAllowedResponse();

export const GET = (request: Request) =>
  hasMcpClientRequestHeaders(request.headers)
    ? mcpMethodNotAllowedResponse({ vary: true })
    : mcpDocsPermanentRedirect();

export const HEAD = (request: Request) =>
  hasMcpClientRequestHeaders(request.headers)
    ? mcpMethodNotAllowedResponse({ head: true, vary: true })
    : mcpDocsPermanentRedirect();
