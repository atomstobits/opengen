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
