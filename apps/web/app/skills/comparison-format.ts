import type { SkillShowcaseExample } from '../edition-contract';
const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export function platformLabel(platform: SkillShowcaseExample['source']['platform']): string {
  switch (platform) {
    case 'tiktok':
      return 'TikTok';
    case 'youtube':
      return 'YouTube';
    case 'instagram':
      return 'Instagram';
    case 'x':
      return 'X';
    case 'linkedin':
      return 'LinkedIn';
    default:
      return 'Source';
  }
}

export function formatPublishedDate(raw: string, includeYear = false): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw.trim());
  if (!match) return raw;
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  const month = MONTH_SHORT[monthIdx];
  if (!month || !Number.isFinite(day)) return raw;
  return includeYear ? `${month} ${day}, ${year}` : `${month} ${day}`;
}

export function formatHandle(handle: string): string {
  const clean = handle.trim();
  if (!clean) return 'creator';
  return clean.startsWith('@') ? clean : `@${clean}`;
}

export function sharedExampleDuration(example: SkillShowcaseExample): number {
  const sourceDur =
    Number.isFinite(example.source.durationSeconds) && example.source.durationSeconds > 0
      ? example.source.durationSeconds
      : 0;
  const replicaDur =
    typeof example.media.replicaDurationSeconds === 'number' &&
    Number.isFinite(example.media.replicaDurationSeconds) &&
    example.media.replicaDurationSeconds > 0
      ? example.media.replicaDurationSeconds
      : 0;
  return Math.max(sourceDur, replicaDur);
}

/**
 * Showcase tiles and modal panes display strictly at `9:16` or `1:1` matching the original video.
 */
export function normalizeDisplayAspect(
  aspect: SkillShowcaseExample['source']['aspectRatio'],
): '9:16' | '1:1' {
  return aspect === '9:16' ? '9:16' : '1:1';
}
