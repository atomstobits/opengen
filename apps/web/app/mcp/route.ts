import { isBrowserHtmlNavigation } from '@media-router/contracts';
import { forward } from '../proxy';
import { connectPageRedirect, mcpMethodNotAllowedResponse } from './handlers';
export const runtime = 'nodejs';
export const maxDuration = 60;
export const POST = (request: Request) => forward(request, '/mcp');
export const OPTIONS = (request: Request) => forward(request, '/mcp');
export const GET = (request: Request) =>
  isBrowserHtmlNavigation(request.headers) ? connectPageRedirect() : mcpMethodNotAllowedResponse();
export const DELETE = () => mcpMethodNotAllowedResponse();
