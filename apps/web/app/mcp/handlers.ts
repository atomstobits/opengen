import { MCP_URL_RESCUE_VARY_HEADER, legacySseGonePayload } from '@media-router/contracts';
import { siteOrigin } from '../origin';
import {
  PUBLIC_CORS_ALLOW_HEADERS,
  PUBLIC_CORS_EXPOSE_HEADERS,
  publicCorsHeaders,
} from '../registered-http';

export function mcpMethodNotAllowedResponse(options: { head?: boolean; vary?: boolean } = {}) {
  const headers: Record<string, string> = {
    Allow: 'POST, OPTIONS',
    'Cache-Control': 'no-store',
    ...(options.vary ? { Vary: MCP_URL_RESCUE_VARY_HEADER } : {}),
    ...(publicCorsHeaders('/mcp') ?? {}),
  };
  if (options.head) {
    return new Response(null, {
      status: 405,
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
    });
  }
  return Response.json(
    { error: 'Use Streamable HTTP POST /mcp.' },
    {
      status: 405,
      headers,
    },
  );
}

/**
 * A person who opens the connection address wants to connect, so show them how. Temporary and
 * never stored, because assistants use the same address and must keep their 405.
 */
export function connectPageRedirect() {
  return new Response(null, {
    status: 307,
    headers: {
      Location: '/docs/clients',
      'Cache-Control': 'no-store',
      Vary: MCP_URL_RESCUE_VARY_HEADER,
    },
  });
}

export function mcpDocsPermanentRedirect() {
  return new Response(null, {
    status: 308,
    headers: {
      Location: '/docs/mcp',
      'Cache-Control': 'no-store',
      Vary: MCP_URL_RESCUE_VARY_HEADER,
    },
  });
}

function sseCorsHeaders(options: { preflight?: boolean } = {}): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': PUBLIC_CORS_ALLOW_HEADERS,
    'Access-Control-Expose-Headers': PUBLIC_CORS_EXPOSE_HEADERS,
    ...(options.preflight ? { 'Access-Control-Max-Age': '600' } : {}),
  };
}

export function legacySseGoneResponse(options: { head?: boolean } = {}) {
  const payload = legacySseGonePayload(siteOrigin());
  const headers: Record<string, string> = {
    'Cache-Control': 'no-store',
    Vary: MCP_URL_RESCUE_VARY_HEADER,
    Link: `<${payload.mcp_url}>; rel="alternate", <${payload.docs_url}>; rel="help"`,
    ...sseCorsHeaders(),
  };
  if (options.head) {
    return new Response(null, {
      status: 410,
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
    });
  }
  return Response.json(payload, {
    status: 410,
    headers,
  });
}

export function legacySseOptionsResponse() {
  return new Response(null, {
    status: 204,
    headers: {
      Allow: 'GET, POST, DELETE, OPTIONS',
      'Cache-Control': 'no-store',
      ...sseCorsHeaders({ preflight: true }),
    },
  });
}
