import { isBrowserHtmlNavigation } from '@media-router/contracts';
import { forward, publicCorsHeaders } from '../../proxy';
import { connectPageRedirect } from '../handlers';
export const runtime = 'nodejs';
export const maxDuration = 60;
export const POST = (request: Request) => forward(request, '/mcp/readonly');
export const OPTIONS = (request: Request) => forward(request, '/mcp/readonly');
const unavailable = () =>
  Response.json(
    { error: 'Use Streamable HTTP POST /mcp/readonly.' },
    {
      status: 405,
      headers: {
        Allow: 'POST, OPTIONS',
        'Cache-Control': 'no-store',
        ...(publicCorsHeaders('/mcp/readonly') ?? {}),
      },
    },
  );
export const GET = (request: Request) =>
  isBrowserHtmlNavigation(request.headers) ? connectPageRedirect() : unavailable();
export const DELETE = unavailable;
