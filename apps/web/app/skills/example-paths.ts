import type { SkillShowcaseExample as Example } from '../edition-contract';

export const galleryPath = '/skills/reverse-video/examples';
export const watchPath = (id: string) => galleryPath + '/' + encodeURIComponent(id);
export type SkillsPath = '/skills' | '/skills/reverse-video';
export const composerPath = (id?: string, pagePath: SkillsPath = '/skills') =>
  pagePath + (id ? '?example=' + encodeURIComponent(id) : '') + '#composer';
export const lengthLabel = (e: Example) =>
  (e.media.replicaDurationSeconds ?? e.source.durationSeconds).toFixed(1) + 's';
const shortCount = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 1,
});
const exactCount = new Intl.NumberFormat('en-US');
const dateLabel = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});
export function sourceMetric(e: Example) {
  const m = e.source.metric;
  if (
    !m ||
    !Number.isSafeInteger(m.count) ||
    m.count < 0 ||
    !m.via.trim() ||
    !/^\d{4}-\d{2}-\d{2}$/.test(m.observedOn) ||
    !Number.isFinite(Date.parse(m.observedOn)) ||
    new Date(m.observedOn).toISOString().slice(0, 10) !== m.observedOn
  )
    return null;
  const label = m.count === 1 ? m.kind.slice(0, -1) : m.kind;
  const short =
    m.count >= 100000 && m.count < 1000000
      ? Math.round(m.count / 1000) + 'K'
      : shortCount.format(m.count);
  const exact = exactCount.format(m.count) + ' ' + label;
  const date = dateLabel.format(new Date(m.observedOn));
  return {
    short: short + ' ' + label,
    exact,
    date,
    source: m.via,
    description: 'Original post · ' + exact + ' · ' + date + ' · ' + m.via,
  };
}
export const platform = (e: Example) =>
  ({
    tiktok: 'TikTok',
    instagram: 'Instagram',
    x: 'X',
    youtube: 'YouTube',
    direct: 'Video',
    linkedin: 'LinkedIn',
  })[e.source.platform];
export const modeLabel = (e: Example) => (e.mode === 'remix' ? 'Remix' : 'Replica');

export function validUrl(input: string) {
  try {
    const u = new URL(input);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch {
    return false;
  }
}

// Keep the original model ID for unfamiliar variants.
const labels = new Map([
  ['openai/gpt-image-2.6-sunburst', 'GPT Image 2.6 Sunburst'],
  ['alibaba/happy-wan', 'HappyWan'],
  ['openai/gpt-image-2', 'GPT Image 2'],
  ['bytedance/seedance-2.5', 'Seedance 2.5'],
  ['bytedance/seedance-2.6', 'Seedance 2.6'],
  ['google/nano-banana-3', 'Nano Banana 3'],
  ['bytedance/seed-audio-1.5', 'Seed Audio 1.5'],
  ['elevenlabs/eleven-v4-turbo', 'Eleven v4 Turbo'],
]);
export const exampleModelName = (id: string) => labels.get(id) ?? id;
