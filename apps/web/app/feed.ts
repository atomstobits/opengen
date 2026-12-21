import {
  getModel,
  getModelProvider,
  getSeriesDetail,
  getSeriesForModel,
  modelSeries,
  previewModelSeries,
} from '@media-router/catalog';
import { operationLabel, type ModelSeries, type PreviewModelSeries } from '@media-router/contracts';
import { exampleSlug, getCuratedExamplesSync, type GalleryExample } from './example-library';
import {
  SITE_DESCRIPTION,
  SITE_NAME,
  canonicalUrl,
  latestCatalogReviewDate,
  seriesReviewDate,
} from './seo';

const FALLBACK_ATOM_TIMESTAMP = '1970-01-01T00:00:00Z';
const INVALID_XML_CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const RFC3339_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export interface AtomFeedEntry {
  /** Stable deterministic identifier used for tie-breaking (e.g. `bytedance/seedance-2.6`). */
  id: string;
  /** Canonical site-relative path (e.g. `/bytedance/seedance-2.6` or `/examples/my-slug`). */
  path: string;
  title: string;
  summary: string;
  /** ISO date (`YYYY-MM-DD`) or full RFC 3339 timestamp; normalized to UTC RFC 3339 on render. */
  updated: string;
  categories: readonly string[];
  authorName?: string;
}

export function escapeXml(value: string): string {
  return value
    .replace(INVALID_XML_CONTROL_RE, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function toRfc3339Timestamp(
  raw: string | undefined,
  fallback = FALLBACK_ATOM_TIMESTAMP,
): string {
  const trimmed = raw?.trim();
  if (!trimmed) return fallback;
  if (ISO_DATE_RE.test(trimmed)) {
    const parsed = new Date(`${trimmed}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(trimmed)) {
      return `${trimmed}T00:00:00Z`;
    }
    return fallback;
  }
  if (RFC3339_RE.test(trimmed)) {
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString().replace(/\.\d{3}Z$/, 'Z');
    }
  }
  return fallback;
}

/**
 * Builds Atom feed entries for all live model series and pre-launch preview series.
 * Dates come strictly from verified catalog source-check dates (`seriesReviewDate` / `source.checkedAt`).
 */
export function buildModelFeedEntries(options?: {
  series?: readonly ModelSeries[];
  previews?: readonly PreviewModelSeries[];
}): AtomFeedEntry[] {
  const seriesList = options?.series ?? modelSeries;
  const previewList = options?.previews ?? previewModelSeries;

  const entries: AtomFeedEntry[] = [];

  for (const series of seriesList) {
    const detail = getSeriesDetail(series.id);
    const modality = detail?.models[0]?.modality;
    const providerName = detail?.modelProvider.name ?? getModelProvider(series.providerId)?.name;
    entries.push({
      id: series.id,
      path: `/${series.id}`,
      title: series.name,
      summary: series.description,
      updated: toRfc3339Timestamp(detail ? seriesReviewDate(series) : undefined),
      categories: modality ? [modality] : [],
      ...(providerName ? { authorName: providerName } : {}),
    });
  }

  for (const preview of previewList) {
    const providerName = getModelProvider(preview.providerId)?.name;
    entries.push({
      id: preview.id,
      path: `/${preview.id}`,
      title: `${preview.name} (Preview)`,
      summary: preview.description || preview.tagline,
      updated: toRfc3339Timestamp(preview.source.checkedAt),
      categories: [preview.modality, 'preview'],
      ...(providerName ? { authorName: providerName } : {}),
    });
  }

  return entries;
}

function compactExampleSummary(example: GalleryExample, modelName: string): string {
  const opLabel = operationLabel(example.operation).toLowerCase();
  const titleText = example.title.replace(/\s+/g, ' ').trim();
  const settingsText = example.settings.replace(/\s+/g, ' ').trim();
  const settingsClause = settingsText ? ` (${settingsText})` : '';
  const context = `${modelName} ${opLabel} example${settingsClause}.`;
  const base = titleText ? `${titleText} — ${context}` : context;
  const prompt = example.prompt?.replace(/\s+/g, ' ').trim();
  if (!prompt) return base;
  const maxPrompt = 240;
  const excerpt =
    prompt.length <= maxPrompt ? prompt : `${prompt.slice(0, maxPrompt - 1).trimEnd()}…`;
  return `${base} ${excerpt}`;
}

/**
 * Builds Atom feed entries for curated first-party showcase examples.
 * Timestamps use only verified catalog review dates for the example's series (never fabricated dates).
 */
export function buildExampleFeedEntries(
  examples: readonly GalleryExample[] = getCuratedExamplesSync(),
): AtomFeedEntry[] {
  const fallbackDate = latestCatalogReviewDate();
  return examples.map((example) => {
    const slug = exampleSlug(example);
    const model = getModel(example.modelId);
    const series = getSeriesForModel(example.modelId);
    const provider = series ? getModelProvider(series.providerId) : undefined;
    const modelName = model?.name ?? example.modelId;
    const reviewed = (series ? seriesReviewDate(series) : undefined) ?? fallbackDate;
    return {
      id: `examples/${slug}`,
      path: `/examples/${slug}`,
      title: `${example.title} — ${modelName} Example`,
      summary: compactExampleSummary(example, modelName),
      updated: toRfc3339Timestamp(reviewed),
      categories: [example.kind, 'example'],
      ...(provider?.name ? { authorName: provider.name } : {}),
    };
  });
}

/**
 * Combines model catalog entries with any additional feed items (such as curated examples),
 * deduplicates by canonical path, and sorts descending by RFC 3339 updated timestamp with a
 * deterministic `id` tie-breaker.
 */
export function buildFeedEntries(extraEntries: readonly AtomFeedEntry[] = []): AtomFeedEntry[] {
  const normalized: AtomFeedEntry[] = [];
  const seenPaths = new Set<string>();

  for (const entry of [...buildModelFeedEntries(), ...extraEntries]) {
    const cleanPath = entry.path.startsWith('/') ? entry.path : `/${entry.path}`;
    if (seenPaths.has(cleanPath)) continue;
    seenPaths.add(cleanPath);
    normalized.push({
      ...entry,
      path: cleanPath,
      updated: toRfc3339Timestamp(entry.updated),
    });
  }

  return normalized.sort((a, b) => b.updated.localeCompare(a.updated) || a.id.localeCompare(b.id));
}

/**
 * Serializes Atom feed entries into valid RFC 4287 Atom 1.0 XML.
 */
export function renderAtomFeedXml(entries: readonly AtomFeedEntry[]): string {
  const feedUrl = canonicalUrl('/feed.xml');
  const homeUrl = canonicalUrl('/');
  const normalizedEntries = entries.map((entry) => ({
    ...entry,
    url: canonicalUrl(entry.path),
    updated: toRfc3339Timestamp(entry.updated),
  }));
  const feedUpdated =
    normalizedEntries.reduce<string | undefined>(
      (latest, entry) => (!latest || entry.updated > latest ? entry.updated : latest),
      undefined,
    ) ?? FALLBACK_ATOM_TIMESTAMP;

  const entryBlocks = normalizedEntries.map((entry) => {
    const categoryLines = entry.categories
      .map((term) => term.trim())
      .filter(Boolean)
      .map((term) => `    <category term="${escapeXml(term)}"/>`);
    const authorLines = entry.authorName?.trim()
      ? [
          '    <author>',
          `      <name>${escapeXml(entry.authorName.trim())}</name>`,
          '    </author>',
        ]
      : [];
    return [
      '  <entry>',
      `    <id>${escapeXml(entry.url)}</id>`,
      `    <title>${escapeXml(entry.title)}</title>`,
      `    <link rel="alternate" type="text/html" href="${escapeXml(entry.url)}"/>`,
      `    <updated>${escapeXml(entry.updated)}</updated>`,
      `    <summary>${escapeXml(entry.summary)}</summary>`,
      ...categoryLines,
      ...authorLines,
      '  </entry>',
    ].join('\n');
  });

  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    `  <id>${escapeXml(feedUrl)}</id>`,
    `  <title>${escapeXml(`${SITE_NAME} — AI Video, Image & Audio Model Catalog`)}</title>`,
    `  <subtitle>${escapeXml(SITE_DESCRIPTION)}</subtitle>`,
    `  <link rel="self" type="application/atom+xml" href="${escapeXml(feedUrl)}"/>`,
    `  <link rel="alternate" type="text/html" href="${escapeXml(homeUrl)}"/>`,
    `  <updated>${escapeXml(feedUpdated)}</updated>`,
    '  <author>',
    `    <name>${escapeXml(SITE_NAME)}</name>`,
    `    <uri>${escapeXml(homeUrl)}</uri>`,
    '  </author>',
    ...entryBlocks,
    '</feed>',
    '',
  ].join('\n');
}
