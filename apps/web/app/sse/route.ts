import { isBrowserHtmlNavigation } from '@media-router/contracts';
import {
  legacySseGoneResponse,
  legacySseOptionsResponse,
  mcpDocsPermanentRedirect,
} from '../mcp/handlers';

export const runtime = 'nodejs';

export const GET = (request: Request) =>
  isBrowserHtmlNavigation(request.headers) ? mcpDocsPermanentRedirect() : legacySseGoneResponse();

export const HEAD = (request: Request) =>
  isBrowserHtmlNavigation(request.headers)
    ? mcpDocsPermanentRedirect()
    : legacySseGoneResponse({ head: true });

export const POST = () => legacySseGoneResponse();
export const DELETE = () => legacySseGoneResponse();
export const OPTIONS = () => legacySseOptionsResponse();
