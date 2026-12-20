const ISO_DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME_WITH_TZ_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|([+-])(\d{2}):(\d{2}))$/;

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

/**
 * Parses a verified ISO calendar date (`YYYY-MM-DD`) or RFC-3339 date-time with explicit
 * timezone offset into UTC epoch milliseconds for exact instant-based ordering.
 * Returns `null` for invalid dates or timezone-less timestamps.
 */
export function parsePublishedInstantMs(raw: string | undefined): number | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;

  const dateOnly = ISO_DATE_ONLY_RE.exec(trimmed);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    if (!isValidCalendarDate(year, month, day)) return null;
    return Date.UTC(year, month - 1, day);
  }

  const dt = ISO_DATETIME_WITH_TZ_RE.exec(trimmed);
  if (!dt) return null;
  const year = Number(dt[1]);
  const month = Number(dt[2]);
  const day = Number(dt[3]);
  const hour = Number(dt[4]);
  const minute = Number(dt[5]);
  const second = Number(dt[6]);
  if (!isValidCalendarDate(year, month, day)) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  if (dt[7] !== 'Z') {
    const tzHour = Number(dt[9]);
    const tzMinute = Number(dt[10]);
    if (tzHour > 23 || tzMinute > 59) return null;
  }
  const ms = Date.parse(trimmed);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Sorts items newest-first by verified UTC instant (preserving relative order for ties),
 * correctly normalizing RFC-3339 timestamps across differing timezone offsets.
 */
export function sortByPublishedAtDesc<T extends { readonly publishedAt: string }>(
  items: readonly T[],
): T[] {
  return [...items].sort((a, b) => {
    const msA = parsePublishedInstantMs(a.publishedAt);
    const msB = parsePublishedInstantMs(b.publishedAt);
    if (msA !== null && msB !== null) return msB - msA;
    if (msB !== null) return 1;
    if (msA !== null) return -1;
    return b.publishedAt.localeCompare(a.publishedAt);
  });
}
