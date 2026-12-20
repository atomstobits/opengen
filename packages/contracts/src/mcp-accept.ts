export interface ParsedAcceptRange {
  mediaType: string;
  q: number;
}

const QVALUE_RE = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/;

export function parseAcceptMediaRanges(raw: string): ParsedAcceptRange[] {
  const ranges: ParsedAcceptRange[] = [];
  for (const part of raw.split(',')) {
    const segments = part.split(';').map((segment) => segment.trim());
    const mediaType = segments[0]?.toLowerCase();
    if (!mediaType) continue;
    let q = 1;
    let valid = true;
    for (const param of segments.slice(1)) {
      const eq = param.indexOf('=');
      if (eq < 0) continue;
      if (param.slice(0, eq).trim().toLowerCase() !== 'q') continue;
      const value = param.slice(eq + 1).trim();
      if (!QVALUE_RE.test(value)) {
        valid = false;
        break;
      }
      q = Number(value);
      break;
    }
    if (valid) ranges.push({ mediaType, q });
  }
  return ranges;
}

function rawAcceptString(acceptHeader: string | string[] | null | undefined): string {
  return (Array.isArray(acceptHeader) ? acceptHeader.join(', ') : (acceptHeader ?? '')).trim();
}

export function mcpAcceptsJson(acceptHeader: string | string[] | null | undefined): boolean {
  const raw = rawAcceptString(acceptHeader);
  if (!raw) return true;
  const ranges = parseAcceptMediaRanges(raw);
  const exactJson = ranges.filter((r) => r.mediaType === 'application/json');
  const appWildcard = ranges.filter((r) => r.mediaType === 'application/*');
  const anyWildcard = ranges.filter((r) => r.mediaType === '*/*');
  return exactJson.length > 0
    ? exactJson.some((r) => r.q > 0)
    : appWildcard.length > 0
      ? appWildcard.some((r) => r.q > 0)
      : anyWildcard.length > 0
        ? anyWildcard.some((r) => r.q > 0)
        : false;
}

export function mcpAcceptsEventStream(acceptHeader: string | string[] | null | undefined): boolean {
  const raw = rawAcceptString(acceptHeader);
  if (!raw) return false;
  return parseAcceptMediaRanges(raw).some(
    (range) => range.mediaType === 'text/event-stream' && range.q > 0,
  );
}

export function normalizeMcpAcceptHeader(
  acceptHeader: string | string[] | null | undefined,
): string {
  const raw = rawAcceptString(acceptHeader);
  if (!raw) return 'application/json, text/event-stream;q=0';
  if (!mcpAcceptsJson(raw)) return raw;
  if (raw.includes('application/json') && raw.includes('text/event-stream')) {
    return raw;
  }
  const explicitlyAcceptsSse = mcpAcceptsEventStream(raw);
  const additions: string[] = [];
  if (!raw.includes('application/json')) additions.push('application/json');
  if (!raw.includes('text/event-stream')) {
    additions.push(explicitlyAcceptsSse ? 'text/event-stream' : 'text/event-stream;q=0');
  }
  return `${raw}, ${additions.join(', ')}`;
}

export type McpRequestHeaders = Headers | Readonly<Record<string, string | string[] | undefined>>;

export const MCP_URL_RESCUE_VARY_HEADER =
  'Accept, Authorization, Mcp-Session-Id, Mcp-Protocol-Version';

function readRequestHeader(headers: McpRequestHeaders, name: string): string {
  if (typeof (headers as Headers).get === 'function') {
    return ((headers as Headers).get(name) ?? '').trim();
  }
  const record = headers as Readonly<Record<string, string | string[] | undefined>>;
  const lower = name.toLowerCase();
  const raw = record[lower] ?? record[name];
  if (Array.isArray(raw)) return raw.join(', ').trim();
  return (raw ?? '').trim();
}

function maxExplicitMediaTypeQ(
  acceptHeader: string | string[] | null | undefined,
  mediaType: string,
): number | undefined {
  const raw = rawAcceptString(acceptHeader);
  if (!raw) return undefined;
  const target = mediaType.toLowerCase();
  let best: number | undefined;
  for (const range of parseAcceptMediaRanges(raw)) {
    if (range.mediaType === target) {
      best = best === undefined ? range.q : Math.max(best, range.q);
    }
  }
  return best;
}

/**
 * Returns true when a GET/HEAD request carries MCP, SSE, JSON API, or auth headers
 * indicating an automated/MCP client rather than a human browser navigation.
 */
export function hasMcpClientRequestHeaders(headers: McpRequestHeaders): boolean {
  if (
    readRequestHeader(headers, 'authorization') ||
    readRequestHeader(headers, 'mcp-session-id') ||
    readRequestHeader(headers, 'mcp-protocol-version') ||
    readRequestHeader(headers, 'mcp-method') ||
    readRequestHeader(headers, 'mcp-name') ||
    readRequestHeader(headers, 'last-event-id')
  ) {
    return true;
  }
  const accept = readRequestHeader(headers, 'accept');
  if (!accept) return false;
  const sseQ = maxExplicitMediaTypeQ(accept, 'text/event-stream');
  if (sseQ !== undefined && sseQ > 0) return true;
  const jsonQ = maxExplicitMediaTypeQ(accept, 'application/json');
  if (jsonQ !== undefined && jsonQ > 0) return true;
  return false;
}

/**
 * Returns true only for standard browser HTML GET/HEAD requests (explicit `text/html`
 * with positive q-value, no MCP/auth/stream/JSON client headers, and not preferring Markdown).
 */
export function isBrowserHtmlNavigation(headers: McpRequestHeaders): boolean {
  if (hasMcpClientRequestHeaders(headers)) return false;
  const accept = readRequestHeader(headers, 'accept');
  const htmlQ = maxExplicitMediaTypeQ(accept, 'text/html');
  if (htmlQ === undefined || htmlQ <= 0) return false;
  const markdownQ = maxExplicitMediaTypeQ(accept, 'text/markdown');
  if (markdownQ !== undefined && markdownQ > htmlQ) return false;
  return true;
}

export interface LegacySseGonePayload {
  error: 'sse_transport_not_supported';
  message: string;
  transport: 'streamable-http';
  mcp_url: string;
  readonly_mcp_url: string;
  docs_url: string;
}

export function legacySseGonePayload(publicOrigin: string): LegacySseGonePayload {
  const origin = new URL(publicOrigin).origin;
  const mcpUrl = `${origin}/mcp`;
  const readonlyMcpUrl = `${origin}/mcp/readonly`;
  const docsUrl = `${origin}/docs/mcp`;
  return {
    error: 'sse_transport_not_supported',
    message: `OpenGen does not serve the legacy /sse MCP transport. Use Streamable HTTP at ${mcpUrl} (or zero-auth read-only discovery at ${readonlyMcpUrl}).`,
    transport: 'streamable-http',
    mcp_url: mcpUrl,
    readonly_mcp_url: readonlyMcpUrl,
    docs_url: docsUrl,
  };
}
