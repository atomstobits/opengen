import { createHash } from 'node:crypto';
import {
  CODE_VIDEO_MIN_RENDER_SECONDS,
  routeResolutionsForOperation,
  type Catalog,
  type Operation,
  type Route,
} from '@media-router/contracts';
import { codeVideoWriters, GPU_HOUR_USD_MICROS } from '../code-video';
import { catalog as defaultCatalog } from '../data';
import { boundedManagedRouteQuote } from '../managed-pricing';
import { atlasCloudSeedanceTokenRateNano } from '../token-pricing';
import { atlasCloudStartingPrices } from './atlascloud-starting-prices';
import {
  compareListedPrices,
  extractFalModelPrices,
  falPriceForSize,
  type FalPricePage,
} from './fal-price-sentence';
import {
  guideGpuPrice,
  makerTokenPrices,
  replicateHunyuan3dRequests,
  runway3dRequests,
  type PricedRequest,
} from './option-prices';

/**
 * Strict allowlist of public, credential-free HTTPS provider pricing documentation hosts.
 * Live audit fetches refuse any URL (including redirects) outside this set.
 */
export const PRICING_AUDIT_ALLOWED_HOSTS = Object.freeze([
  'www.alibabacloud.com',
  'www.atlascloud.ai',
  'bfl.ai',
  'docs.bfl.ai',
  'docs.byteplus.com',
  'elevenlabs.io',
  'fal.ai',
  'aistudio.google.com',
  'kling.ai',
  'dev.meta.ai',
  'platform.claude.com',
  'platform.minimax.io',
  'developers.openai.com',
  'opengen.dev',
  'api.dev.pika.art',
  'dev.pika.art',
  'replicate.com',
  'docs.dev.runwayml.com',
  'docs.x.ai',
  'docs.grok.com',
] as const);

/** Since about 25 December 2026, Atlas Cloud's page rounds its prices to a tenth of a cent. */
const ATLAS_CLOUD_STARTING_PRICE_ROUNDING_MICROS = 500;

const ALLOWED_HOST_SET = new Set<string>(PRICING_AUDIT_ALLOWED_HOSTS);

export const PRICING_AUDIT_LIMITS = Object.freeze({
  maxResponseBytes: 4 * 1024 * 1024,
  timeoutMs: 25_000,
  defaultDeadlineMs: 10 * 60_000,
  maxRedirects: 5,
  concurrency: 6,
});

export interface FetchedPricingSource {
  providerId: string;
  url: string;
  finalUrl: string;
  httpStatus: number;
  contentType: string;
  sha256: string;
  bytes: number;
  error?: string;
}

export type AuditFindingKind =
  | 'rate-drift'
  | 'token-rate-drift'
  | 'removed'
  | 'removal-date'
  | 'deprecation-undocumented'
  | 'fetch-error'
  | 'parse-error';

export type AuditFindingSeverity = 'drift' | 'warning' | 'error';

export interface PricingAuditFinding {
  providerId: string;
  routeId: string;
  modelId: string;
  operation?: Operation;
  kind: AuditFindingKind;
  severity: AuditFindingSeverity;
  tier?: string;
  catalogValue?: string;
  liveValue?: string;
  sourceUrl: string;
  message: string;
}

export interface RouteAuditResult {
  routeId: string;
  modelId: string;
  providerId: string;
  deploymentId: string;
  /**
   * `unchanged`: the provider publishes a starting price only, and it has not changed since we
   * recorded it. Our full prices were last confirmed on `pricesConfirmedOn`.
   */
  status: 'verified' | 'unchanged' | 'drift' | 'warning' | 'error';
  pricesConfirmedOn?: string;
  checkedUrls: string[];
  checkedRates: number;
  findings: PricingAuditFinding[];
  notes: string[];
}

export interface PricingAuditReport {
  version: 1;
  checkedAt: string;
  summary: {
    totalRoutes: number;
    verifiedRoutes: number;
    unchangedRoutes: number;
    driftedRoutes: number;
    warningRoutes: number;
    errorRoutes: number;
    providersChecked: string[];
    urlsFetched: number;
    fetchErrors: number;
    driftCount: number;
    warningCount: number;
  };
  sources: FetchedPricingSource[];
  findings: PricingAuditFinding[];
  routes: RouteAuditResult[];
}

export interface PricingAuditOptions {
  providers?: readonly string[];
  catalog?: Catalog;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  concurrency?: number;
  deadlineMs?: number;
}

export interface DenominatedTokenRate {
  component: string;
  usdPerMillion: number;
  denominatorTokens: number;
  rawUsd: number;
}

export interface FalExtractedPricing {
  pricingInfoOverride: string | null;
  billingUnit: string | null;
  unitPriceUsd: number | null;
  deprecated: boolean;
  removed: boolean;
  status: string | null;
  resolutionRatesMicros: Record<string, number>;
  inputImageSurchargeMicros: number | null;
  inputVideoSecondSurchargeMicros: number | null;
  dollarNumbers: number[];
  denominatedTokenRates: DenominatedTokenRate[];
  tokenRatesPerMillionUsd: Record<string, number>;
}

export interface ReplicateExtractedTier {
  criteria: Record<string, string>;
  description: string;
  metric: string;
  priceUsd: number;
  priceMicros: number;
}

export interface ReplicateExtractedPricing {
  tiers: ReplicateExtractedTier[];
  flatPriceMicros: number | null;
  flatMetric: string | null;
  deprecated: boolean;
}

export type PikaNormalizedUnit = 'output-second' | 'image' | 'character-1k' | 'request';

export interface PikaExtractedModel {
  apiId: string;
  resolutionRatesMicros: Record<string, number>;
  resolutionUnits: Record<string, PikaNormalizedUnit>;
  qualityResolutionRatesMicros: Record<string, number>;
  qualityResolutionUnits: Record<string, PikaNormalizedUnit>;
  inputImageSurchargeMicros: number | null;
  inputVideoSurchargeMicros: number | null;
  tokenRatesPerMillionUsd: Record<string, number>;
  allMicroUsd: number[];
}

export type AtlasCloudNormalizedUnit =
  'output-second' | 'image' | 'megapixel' | 'character-1k' | 'request' | 'unsupported' | 'unknown';

export interface AtlasCloudExtractedModel {
  id: string;
  discount: number | null;
  resolutionRatesMicros: Record<string, number>;
  resolutionUnits: Record<string, AtlasCloudNormalizedUnit>;
  qualityResolutionRatesMicros: Record<string, number>;
  qualityResolutionUnits: Record<string, AtlasCloudNormalizedUnit>;
  withVideoTokenRatePerMillionUsd: number | null;
  textTokenRatePerMillionUsd: number | null;
  base0Micros: number | null;
  base0Unit: AtlasCloudNormalizedUnit | null;
  extraMpMicros: number | null;
  extraRefMicros: number | null;
  flatPriceMicros: number | null;
  flatPriceUnit: AtlasCloudNormalizedUnit | null;
  gptImageSampleRowsMicros: Record<string, number>;
  hasRuntimeOnlyRows: boolean;
  /**
   * Set when the page gives this model one rounded starting price, and no price per resolution or
   * token: that price, the list price and the discount, as text.
   */
  startingPrice: string | null;
}

export function assertAllowedPricingUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid pricing documentation URL: ${rawUrl}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Pricing audit requires HTTPS URLs: ${rawUrl}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`Pricing audit rejects credentialed URLs: ${rawUrl}`);
  }
  if (!ALLOWED_HOST_SET.has(parsed.hostname)) {
    throw new Error(`Host "${parsed.hostname}" is not in the pricing documentation allowlist.`);
  }
  return parsed;
}

export function usdToMicros(usd: number): number {
  return Math.round(usd * 1_000_000);
}

export function formatMicrosUsd(micros: number): string {
  const dollars = micros / 1_000_000;
  if (dollars >= 0.01) {
    const fixed = dollars.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
    const [, dec = ''] = fixed.split('.');
    return `$${dec.length < 2 ? dollars.toFixed(2) : fixed}`;
  }
  return `$${dollars.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')}`;
}

export function normalizeTierKey(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, '');
  if (cleaned === '768×768' || cleaned === '768x768' || cleaned === '768sq') return '768sq';
  if (cleaned === '512px' || cleaned === '0.5k') return '0.5k';
  if (cleaned === 'hd') return '720p';
  if (cleaned === 'fhd') return '1080p';
  if (cleaned === 'qhd' || cleaned === 'qhd(2k)' || cleaned === '2k(1440p)') return '1440p';
  if (cleaned === 'uhd' || cleaned === 'uhd(4k)' || cleaned === '4k(2160p)') return '2160p';
  return cleaned;
}

const HTML_ENTITY_MAP: Record<string, string> = {
  '&#36;': '$',
  '&#47;': '/',
  '&#x27;': "'",
  '&#39;': "'",
  '&quot;': '"',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&nbsp;': ' ',
};

function decodeHtmlEntities(text: string): string {
  return text
    .replace(
      /&#36;|&#47;|&#x27;|&#39;|&quot;|&amp;|&lt;|&gt;|&nbsp;/g,
      (entity) => HTML_ENTITY_MAP[entity] ?? entity,
    )
    .replace(/\\(\$)/g, '$1');
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function parseUsdNumbers(text: string): number[] {
  const results: number[] = [];
  const cleaned = decodeHtmlEntities(text).replace(/\*\*/g, '');
  for (const match of cleaned.matchAll(/\$\s*(\d+(?:,\d{3})*(?:\.\d+)?)/g)) {
    const raw = match[1]?.replace(/,/g, '');
    if (!raw) continue;
    const val = Number(raw);
    if (Number.isFinite(val)) results.push(val);
  }
  return results;
}

function approxEqualMicros(a: number, b: number, toleranceMicros = 2): boolean {
  return Math.abs(a - b) <= toleranceMicros;
}

function approxEqualUsd(a: number, b: number, relTolerance = 0.002): boolean {
  if (a === b) return true;
  const maxMag = Math.max(Math.abs(a), Math.abs(b), 0.0001);
  return Math.abs(a - b) <= Math.max(0.00005, maxMag * relTolerance);
}

function parseTokenDenominatorMultiplierToMillion(text: string): number | null {
  const m = text.match(
    /(?:per|\/)\s*(?:(\d+(?:,\d{3})*)\s*)?(million|m\b|thousand|k\b|1,?000,?000|10,?000,?000|100,?000|1,?000)\s*(?:video\s+|image\s+|text\s+|audio\s+|input\s+|output\s+)*tokens?/i,
  );
  if (!m) return null;
  const numPart = m[1] ? Number(m[1].replace(/,/g, '')) : 1;
  const unit = (m[2] ?? '').toLowerCase().replace(/,/g, '');
  let denominatorTokens: number;
  if (unit === 'million' || unit === 'm') denominatorTokens = numPart * 1_000_000;
  else if (unit === 'thousand' || unit === 'k') denominatorTokens = numPart * 1_000;
  else if (unit === '1000000') denominatorTokens = 1_000_000;
  else if (unit === '10000000') denominatorTokens = 10_000_000;
  else if (unit === '100000') denominatorTokens = 100_000;
  else if (unit === '1000') denominatorTokens = 1_000;
  else return null;
  if (!Number.isFinite(denominatorTokens) || denominatorTokens <= 0) return null;
  return denominatorTokens;
}

function classifyTokenComponentPhrase(phrase: string): string | null {
  const lower = phrase.toLowerCase();
  if (/\bcached\b/.test(lower)) {
    if (/\bimage\b/.test(lower)) return 'cached_image_input';
    if (/\btext\b/.test(lower)) return 'cached_text_input';
    return 'cached_input';
  }
  if (
    /\b(?:text\s+(?:and|or|\/)\s+image|image\s+(?:and|or|\/)\s+text|multimodal|prompt\s+(?:and|or|\/)\s+media)\s+input\b/.test(
      lower,
    ) ||
    /\binput\s+(?:text\s+(?:and|or|\/)\s+image|image\s+(?:and|or|\/)\s+text)\b/.test(lower) ||
    /\binput\s+tokens?\s*\(\s*(?:text|image|video|audio)/.test(lower)
  ) {
    return 'input';
  }
  if (/\btext\s+input\b|\binput\s+text\b|\bprompt\s+(?:text\s+)?input\b/.test(lower)) {
    return 'text_input';
  }
  if (/\bimage\s+input\b|\binput\s+image\b/.test(lower)) {
    return 'image_input';
  }
  if (
    /\btext(?:\/thinking|\/reasoning|\s+(?:and|or)\s+(?:thinking|reasoning))?\s+output\b|\boutput\s+text\b|\b(?:thinking|reasoning)\s+output\b/.test(
      lower,
    )
  ) {
    return 'text_output';
  }
  if (/\bimage\s+output\b|\boutput\s+image\b|\bgenerated\s+image\b/.test(lower)) {
    return 'image_output';
  }
  if (/\baudio\s+output\b|\boutput\s+audio\b/.test(lower)) {
    return 'audio_output';
  }
  if (/\bvideo\s+output\b|\boutput\s+video\b/.test(lower)) {
    return 'video_output';
  }
  if (/\binput\s+(?:video|audio|media|reference|prompt)?\s*tokens?\b|\binput\b/.test(lower)) {
    return 'input';
  }
  if (/\bvideo\s+tokens?\b/.test(lower)) {
    if (/\bwith\s+video\b/.test(lower)) return 'video_with_input';
    if (/\b4k\b/.test(lower)) return 'video_4k';
    if (/\b1080p\b/.test(lower)) return 'video_1080p';
    if (/\b720p\b|\b480p\b/.test(lower)) return 'video_standard';
    return 'video_token';
  }
  return null;
}

function inferTokenComponentFromContext(before: string, after: string): string {
  // Check the immediate segment AFTER the price first (e.g. "$3.80 per 1M image output tokens"),
  // then the immediate segment BEFORE the price (e.g. "Output text and reasoning tokens: $8.823"),
  // splitting on commas/semicolons (NOT bare `and`, which appears inside "Input text and image tokens").
  const afterSegment = after.split(/[,;]/)[0] ?? after;
  const beforeSegment = before.split(/[,;]/).at(-1) ?? before;

  const fromAfter = classifyTokenComponentPhrase(afterSegment);
  if (fromAfter) return fromAfter;

  const fromBefore = classifyTokenComponentPhrase(beforeSegment);
  if (fromBefore) return fromBefore;

  return 'token';
}

/**
 * Extracts explicit token prices with their documented denominator (e.g., per 1M, per 10M, per 1K tokens)
 * and inferred billed component. Never applies arbitrary scale factors not backed by the text.
 */
export function extractDenominatedTokenRates(text: string): DenominatedTokenRate[] {
  const cleaned = decodeHtmlEntities(text).replace(/\*\*/g, '').replace(/`/g, '');
  const results: DenominatedTokenRate[] = [];

  // 1. Handle structured fal token lines:
  //    "Text tokens (per 1M): $5.00 input, $1.25 cached, $10.00 output."
  //    "Text/thinking tokens (per 1M): $1.764 input, $8.823 output."
  //    "Image tokens (per 1M): $8.00 input, $2.00 cached, $30.00 output."
  const falBlockRe =
    /(Text(?:\/thinking)?|Image|Video|Audio)\s+tokens\s*\(\s*per\s+(\d+(?:,\d{3})*)?\s*(M|million|K|thousand|1,?000,?000|10,?000,?000|100,?000|1,?000)\s*\)\s*:\s*([^.\n]+(?:\.\d+[^.\n]*)*)/gi;
  for (const bm of cleaned.matchAll(falBlockRe)) {
    const modalityRaw = (bm[1] ?? '').toLowerCase();
    const numPart = bm[2] ? Number(bm[2].replace(/,/g, '')) : 1;
    const unitRaw = (bm[3] ?? '').toLowerCase().replace(/,/g, '');
    let denomTokens = 0;
    if (unitRaw === 'm' || unitRaw === 'million') denomTokens = numPart * 1_000_000;
    else if (unitRaw === 'k' || unitRaw === 'thousand') denomTokens = numPart * 1_000;
    else denomTokens = Number(unitRaw);
    if (!Number.isFinite(denomTokens) || denomTokens <= 0) continue;

    const modality = modalityRaw.startsWith('text') ? 'text' : modalityRaw;
    const body = bm[4] ?? '';
    for (const pm of body.matchAll(/\$\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*(input|cached|output)/gi)) {
      const rawUsd = Number(pm[1]!.replace(/,/g, ''));
      const role = pm[2]!.toLowerCase();
      if (!Number.isFinite(rawUsd) || rawUsd <= 0) continue;
      const usdPerMillion = (rawUsd * 1_000_000) / denomTokens;
      const component = role === 'cached' ? `cached_${modality}_input` : `${modality}_${role}`;
      results.push({ component, usdPerMillion, denominatorTokens: denomTokens, rawUsd });
      // Also expose shared `input` when text/image input share the same rate (e.g. Nano Banana 2.1 / 3)
      if (modality === 'text' && role === 'input') {
        results.push({ component: 'input', usdPerMillion, denominatorTokens: denomTokens, rawUsd });
      }
    }
  }
  if (results.length > 0) return results;

  const flat = cleaned.replace(/\s+/g, ' ');
  // Default global denominator if text declares a header like "Per 1M tokens: $1.50 input; $9 text output"
  const globalDenom = parseTokenDenominatorMultiplierToMillion(flat);

  // Split into clauses on semicolons, periods (not inside decimals), bullets, and newlines
  const clauses = flat.split(/(?:;\s*|\.(?:\s+|$)|\n+)/);
  for (const clause of clauses) {
    if (!clause.includes('$')) continue;
    // Skip worked examples / approximate per-image or per-second derived dollar values
    // (preserve leading resolution-tier token rate clauses like "At 4K, the corresponding rates are approximately $0.008 and $0.0048").
    const leadingTierMatch = clause.match(
      /^\s*at\s+((?:480p|720p|1080p|4k)(?:(?:\s*,\s*|\s+and\s+|\s*\/\s*)(?:480p|720p|1080p|4k))*)\b/i,
    );
    const leadingTiers = leadingTierMatch?.[1]
      ? [...leadingTierMatch[1].matchAll(/\b(480p|720p|1080p|4k)\b/gi)].map((tm) =>
          normalizeTierKey(tm[1]!),
        )
      : [];
    if (
      /\bfor example\b|\bequivalent to\b|\b≈/i.test(clause) ||
      (/\bapprox/i.test(clause) && leadingTiers.length === 0)
    ) {
      continue;
    }
    // Skip pure per-second / per-image clauses that never mention tokens
    if (
      /(?:per\s+(?:billable\s+|generated\s+|output\s+)?(?:second|image|minute)|\/\s*(?:sec(?:ond)?|s\b|img|image|min))/i.test(
        clause,
      ) &&
      !/\btokens?\b/i.test(clause)
    ) {
      continue;
    }

    const clauseDenom = parseTokenDenominatorMultiplierToMillion(clause) ?? globalDenom;
    if (!clauseDenom) continue;

    const priceMatches = [...clause.matchAll(/\$\s*(\d+(?:,\d{3})*(?:\.\d+)?)/g)];
    const leadingAtRe =
      /(?:^|,\s*(?:and\s+)?|\band\s+)at\s+((?:480p|720p|1080p|4k)(?:(?:\s*,\s*|\s+and\s+|\s*\/\s*)(?:480p|720p|1080p|4k))*)\b/gi;
    const nextLeadingAtBoundaryRe = /(?:,\s*(?:and\s+)?|\band\s+)at\s+(?:480p|720p|1080p|4k)\b/i;
    let activeLeadingTiers = leadingTiers;
    for (let i = 0; i < priceMatches.length; i++) {
      const m = priceMatches[i]!;
      const rawStr = m[1]?.replace(/,/g, '');
      if (!rawStr) continue;
      const rawUsd = Number(rawStr);
      if (!Number.isFinite(rawUsd) || rawUsd <= 0) continue;
      const startIdx = m.index ?? 0;
      const endIdx = startIdx + m[0].length;
      const prevEnd =
        i > 0 ? (priceMatches[i - 1]!.index ?? 0) + priceMatches[i - 1]![0].length : 0;
      const nextStart =
        i + 1 < priceMatches.length ? (priceMatches[i + 1]!.index ?? clause.length) : clause.length;
      const localBefore = clause.slice(prevEnd, startIdx);
      const localAfter = clause.slice(endIdx, nextStart);
      const beforeAtMatches = [...localBefore.matchAll(leadingAtRe)];
      const lastBeforeAt = beforeAtMatches.at(-1);
      if (lastBeforeAt?.[1]) {
        activeLeadingTiers = [...lastBeforeAt[1].matchAll(/\b(480p|720p|1080p|4k)\b/gi)].map((tm) =>
          normalizeTierKey(tm[1]!),
        );
      }
      const localBeforeScoped = lastBeforeAt
        ? localBefore.slice(lastBeforeAt.index ?? 0)
        : localBefore;
      const localAfterScoped = localAfter.split(nextLeadingAtBoundaryRe)[0] ?? localAfter;
      const localDenom =
        parseTokenDenominatorMultiplierToMillion(localAfterScoped) ??
        parseTokenDenominatorMultiplierToMillion(localBeforeScoped) ??
        clauseDenom;

      // Skip prices explicitly denominated per second, per image, per minute, or per request
      if (
        /^\s*(?:\/\s*|per\s+)(?:sec(?:ond)?|s\b|img|image|min(?:ute)?|request|video)/i.test(
          localAfterScoped,
        )
      ) {
        continue;
      }

      const component = inferTokenComponentFromContext(localBeforeScoped, localAfterScoped);
      const usdPerMillion = (rawUsd * 1_000_000) / localDenom;

      // Capture resolution-tagged video token tiers (e.g. "$0.014 per 1,000 tokens for 480p, 720p and 1080p",
      // or leading-tier clauses like "At 4K, the corresponding rates are approximately $0.008 and $0.0048")
      // so fal video-token endpoints can be compared strictly by component without an unordered numeric pool.
      const tierMatchesAfter = [...localAfterScoped.matchAll(/\b(480p|720p|1080p|4k)\b/gi)].map(
        (tm) => normalizeTierKey(tm[1]!),
      );
      const tierMatches = tierMatchesAfter.length > 0 ? tierMatchesAfter : activeLeadingTiers;
      if (tierMatchesAfter.length > 0) {
        activeLeadingTiers = [];
      }
      const hasWithVideoCtx =
        /\bwith\s+(?:a\s+)?(?:video|input\s+video|video\s+inputs?|video\s+references?)\b/i.test(
          `${localBeforeScoped} ${localAfterScoped}`,
        ) ||
        /^\s*with\s+(?:a\s+)?(?:video|input\s+video|video\s+inputs?|video\s+references?)\b/i.test(
          clause,
        ) ||
        (activeLeadingTiers.length > 0 &&
          /\bcorresponding\s+rates\b/i.test(clause) &&
          priceMatches.length === 2 &&
          i === 1);

      if (
        tierMatches.length > 0 &&
        (component === 'token' ||
          component.startsWith('video') ||
          activeLeadingTiers.length > 0 ||
          /\btokens?\b/i.test(`${localBeforeScoped} ${localAfterScoped}`))
      ) {
        const suffix = hasWithVideoCtx ? 'with-video' : 'no-video';
        for (const tier of new Set(tierMatches)) {
          results.push({
            component: `video:${tier}:${suffix}`,
            usdPerMillion,
            denominatorTokens: localDenom,
            rawUsd,
          });
        }
        if (hasWithVideoCtx) {
          results.push({
            component: 'video:with-video',
            usdPerMillion,
            denominatorTokens: localDenom,
            rawUsd,
          });
        }
      } else if (hasWithVideoCtx && (component === 'token' || component.startsWith('video'))) {
        results.push({
          component: 'video:with-video',
          usdPerMillion,
          denominatorTokens: localDenom,
          rawUsd,
        });
      } else {
        results.push({
          component,
          usdPerMillion,
          denominatorTokens: localDenom,
          rawUsd,
        });
      }
    }
  }
  return results;
}

/**
 * Parses expected component-keyed token rates (normalized to USD per 1M tokens)
 * from a catalog route's `publishedPricing.summary`.
 */
function parseCatalogTokenComponentRates(
  summary: string,
): Array<{ component: string; usdPerMillion: number; label: string }> {
  const cleaned = decodeHtmlEntities(summary).replace(/\*\*/g, '');
  const out: Array<{ component: string; usdPerMillion: number; label: string }> = [];

  // Check if summary states a shared denominator prefix ("Per 1M tokens:", "Standard USD per 1M tokens:", "Per 1M video output tokens:")
  // Ignore summaries whose main clauses are per-second/per-image rates with only a trailing "+ $1.50 / 1M input tokens" clause.
  const hasLeadingTokenHeader =
    /^(?:standard\s+usd\s+|us-hosted:\s*)?(?:per\s+1m|per\s+1,?000|\$\d+(?:\.\d+)?\s*(?:per|\/)\s*(?:1m|1,?000|million))/i.test(
      cleaned.trim(),
    );
  const globalDenom = hasLeadingTokenHeader
    ? parseTokenDenominatorMultiplierToMillion(cleaned)
    : null;

  // Strip non-tariff parentheticals (auto-routing notes, cached-token inline hints, and approximate per-image examples)
  const stripped = cleaned
    .replace(/\(auto-routed[^)]*\)/gi, '')
    .replace(/\(estimated[^)]*\)/gi, '')
    .replace(/\(\s*\$[\d.]+\s*cached\s*\)/gi, '')
    .replace(/\([^)]*image-output\s+component[^)]*\)/gi, '');

  // Extract "with video input: $4.30 / $4.70 / $2.40" whether standalone or after ";" inside parentheses
  const withVideoMatch = stripped.match(/with\s+video\s+(?:input|references?):\s*([^)]+)/i);
  const withoutVideoList = stripped
    .replace(/;?\s*with\s+video\s+(?:input|references?):[^)]+/gi, '')
    .replace(/\(\s*\)/g, '');

  // Unwrap remaining parenthetical clauses like "($4.70 at 4K)" into semicolon-separated clauses
  const flattened = withoutVideoList.replace(/\(([^)]+)\)/g, '; $1');

  const mainClauses = flattened.split(/;\s*|,\s*plus\s+/i);
  for (const clause of mainClauses) {
    if (!clause.includes('$')) continue;
    // Skip pure per-second or per-image rate clauses (e.g. "$0.0273 / second at 360p")
    if (
      /\/\s*second\b|per\s+second\b|\/\s*(?:output\s+)?image\b/i.test(clause) &&
      !/tokens?/i.test(clause)
    ) {
      continue;
    }
    const inlineWithVideo = clause.match(
      /\$(\d+(?:\.\d+)?)\s+with\s+video\s+(?:input|inputs|references?)/i,
    );
    const baseClause = clause.replace(
      /\$[\d.]+\s+with\s+video\s+(?:input|inputs|references?)/gi,
      '',
    );
    const clauseDenom = parseTokenDenominatorMultiplierToMillion(baseClause) ?? globalDenom;
    if (!clauseDenom) continue;

    // Seedance-style resolution-tagged token clauses: "$7.00 at 480p/720p", "$7.70 at 1080p", "$4.00 at 4K"
    const resPriceMatches = [
      ...baseClause.matchAll(
        /(?:≈\s*)?\$(\d+(?:\.\d+)?)(?:\s*(?:per|\/)\s*(?:1,?000|1k|1m|million)\s*(?:video\s+)?tokens?)?\s+at\s+([0-9a-z/\s.]+?)(?=$|,|\(|;|\.(?:\s|$))/gi,
      ),
    ];
    if (resPriceMatches.length > 0 && /video\s+(?:output\s+)?tokens/i.test(cleaned)) {
      for (const rm of resPriceMatches) {
        const usd = Number(rm[1]);
        const tierList = (rm[2] ?? '')
          .split(/\s*(?:\/|and|,)\s*/i)
          .map((t) => normalizeTierKey(t))
          .filter((t) => /^(480p|720p|1080p|4k)$/.test(t));
        const usdPerMillion = (usd * 1_000_000) / clauseDenom;
        for (const t of tierList) {
          out.push({
            component: `video:${t}:no-video`,
            usdPerMillion,
            label: `${t} (no video input)`,
          });
        }
      }
    } else if (baseClause.includes('$')) {
      const denomRates = extractDenominatedTokenRates(
        parseTokenDenominatorMultiplierToMillion(baseClause)
          ? baseClause
          : `Per ${clauseDenom} tokens: ${baseClause}`,
      );
      for (const dr of denomRates) {
        out.push({
          component: dr.component,
          usdPerMillion: dr.usdPerMillion,
          label: dr.component,
        });
      }
    }

    if (inlineWithVideo?.[1]) {
      const wvUsd = Number(inlineWithVideo[1]);
      out.push({
        component: 'video:with-video',
        usdPerMillion: (wvUsd * 1_000_000) / clauseDenom,
        label: 'with video input',
      });
    }
  }

  if (withVideoMatch?.[1] && globalDenom) {
    const nums = parseUsdNumbers(withVideoMatch[1]);
    const has480NoVideo = out.some((entry) => entry.component === 'video:480p:no-video');
    const tierGroups =
      nums.length === 3
        ? has480NoVideo
          ? [['480p', '720p'], ['1080p'], ['4k']]
          : [['720p'], ['1080p'], ['4k']]
        : nums.map((_, idx) => [`tier${idx}`]);
    for (let i = 0; i < nums.length; i++) {
      const usdPerMillion = (nums[i]! * 1_000_000) / globalDenom;
      for (const tier of tierGroups[i]!) {
        out.push({
          component: `video:${tier}:with-video`,
          usdPerMillion,
          label: `${tier} (with video input)`,
        });
      }
    }
  }

  return out;
}

function extractFalInputSurcharges(pricingInfoOverride: string | null): {
  inputImageSurchargeMicros: number | null;
  inputVideoSecondSurchargeMicros: number | null;
} {
  if (!pricingInfoOverride) {
    return { inputImageSurchargeMicros: null, inputVideoSecondSurchargeMicros: null };
  }
  const cleaned = decodeHtmlEntities(pricingInfoOverride)
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ');
  const baseText = cleaned.split(/\bfor example\b|\be\.g\./i)[0] ?? cleaned;

  let inputImageSurchargeMicros: number | null = null;
  const imgPatterns = [
    // Formula syntax: "$0.0675+ $(0.0045 x (number of input images - 1))"
    /\$\(\s*(\d+(?:\.\d+)?)\s*[×x*]\s*[^)]*(?:input|reference)\s+images?/i,
    // Direct phrasing: "+$0.012 per input image", "adds $0.003 per reference image", "$0.01 per additional input image"
    /(?:\+|\bplus\b|\badds?\b|\badditional\b|\bextra\b|\band\b|\bwith\b)?\s*\$(\d+(?:\.\d+)?)\s*(?:per|\/|for\s+each)\s+(?:additional\s+)?(?:(?:input|reference|source)\s+(?:or\s+(?:input|reference|source)\s+)?)?images?(?:\s+or\s+elements?)?/i,
    // Reverse phrasing: "each input image costs $0.01", "each additional image costs $0.08"
    /(?:each|every)\s+(?:(?:additional|extra)\s+)?(?:(?:input|reference)\s+)?image\s+(?:costs?|is|adds?|bills?\s+at)\s+\$(\d+(?:\.\d+)?)/i,
  ];
  for (const re of imgPatterns) {
    // Only consider matches where the phrase explicitly refers to input/reference/additional images (not output images)
    for (const m of baseText.matchAll(new RegExp(re.source, 'gi'))) {
      const full = m[0] ?? '';
      if (!/(?:input|reference|additional)/i.test(full)) continue;
      const usd = Number(m[1]);
      if (Number.isFinite(usd) && usd > 0) {
        inputImageSurchargeMicros = usdToMicros(usd);
        break;
      }
    }
    if (inputImageSurchargeMicros !== null) break;
  }

  let inputVideoSecondSurchargeMicros: number | null = null;
  const vidPatterns = [
    /\$(\d+(?:\.\d+)?)\s*(?:per|\/)\s*(?:second\s+of\s+(?:source\s+|reference\s+)?input\s+video|input[- ]video\s+second)/i,
    /(?:input|source)\s+video[^$.]{0,40}\$(\d+(?:\.\d+)?)\s*(?:per|\/)\s*s(?:ec(?:ond)?)?\b/i,
  ];
  for (const re of vidPatterns) {
    const m = baseText.match(re);
    if (m?.[1]) {
      const usd = Number(m[1]);
      if (Number.isFinite(usd) && usd > 0) {
        inputVideoSecondSurchargeMicros = usdToMicros(usd);
        break;
      }
    }
  }

  return { inputImageSurchargeMicros, inputVideoSecondSurchargeMicros };
}

function parseCatalogInputSurcharges(
  route: Route,
  operation: Operation | undefined,
  effectivePublished: Route['publishedPricing'],
): {
  inputImageMicros: number | null;
  inputVideoSecondMicros: number | null;
} {
  const texts = [effectivePublished?.summary ?? '', ...(effectivePublished?.conditions ?? [])];
  let inputImageMicros: number | null = null;
  let inputVideoSecondMicros: number | null = null;

  const isEditOp = operation === 'image-edit';
  const isImageVideoOp = operation === 'image-to-video' || operation === 'reference-to-video';
  const isVideoEditOp = operation === 'video-edit' || operation === 'video-extend';

  if (isEditOp || isImageVideoOp) {
    for (const rawText of texts) {
      for (const text of rawText.split(/;\s*/)) {
        if (
          /\btokens?\b/i.test(text) &&
          !/\b(?:per|\/)\s+(?:additional\s+)?(?:input|reference)\s+(?:or\s+(?:input|reference)\s+)?image/i.test(
            text,
          )
        ) {
          continue;
        }
        // Restrict edit-only surcharges to image-edit, and video-op surcharges to matching video ops
        const mentionsEdit = /\b(?:editing|image-to-image|on\s+edit|image\s+edits?)\b/i.test(text);
        const mentionsI2V = /\bimage-to-video\b/i.test(text);
        const mentionsR2V = /\breference-to-video\b/i.test(text);
        if (isEditOp && !mentionsEdit && (mentionsI2V || mentionsR2V)) continue;
        if (operation === 'image-to-video' && !mentionsI2V && (mentionsEdit || mentionsR2V))
          continue;
        if (operation === 'reference-to-video' && !mentionsR2V && (mentionsEdit || mentionsI2V))
          continue;

        const m = text.match(
          /(?:\+|\bplus\b|\badds?\b|\bincludes\b)?\s*\$(\d+(?:\.\d+)?)\s*(?:per|\/|each\b)\s*(?:additional\s+)?(?:(?:input|reference)\s+(?:or\s+(?:input|reference)\s+)?)?images?/i,
        );
        if (m?.[1] && /(?:input|reference|additional)/i.test(m[0])) {
          const usd = Number(m[1]);
          if (Number.isFinite(usd) && usd > 0) {
            inputImageMicros = usdToMicros(usd);
            break;
          }
        }
      }
      if (inputImageMicros !== null) break;
    }
  }

  if (isVideoEditOp) {
    for (const text of texts) {
      const m = text.match(
        /\$(\d+(?:\.\d+)?)\s*(?:per|\/)\s*(?:second\s+of\s+(?:source\s+|reference\s+)?input\s+video|input[- ]video\s+second)/i,
      );
      if (m?.[1]) {
        const usd = Number(m[1]);
        if (Number.isFinite(usd) && usd > 0) {
          inputVideoSecondMicros = usdToMicros(usd);
          break;
        }
      }
    }
  }

  return { inputImageMicros, inputVideoSecondMicros };
}

/** The decoded Next.js RSC stream chunks of a fal.ai model page. */
function falPageChunks(html: string): string[] {
  const chunks: string[] = [];
  const pushRe = /self\.__next_f\.push\(\[1,"((?:\\.|[^"\\])*)"\]\)/g;
  for (const match of html.matchAll(pushRe)) {
    const raw = match[1];
    if (!raw) continue;
    try {
      chunks.push(JSON.parse(`"${raw}"`) as string);
    } catch {
      chunks.push(raw);
    }
  }
  return chunks;
}

/**
 * The removal dates in the notices at the top of a fal.ai model page. A date is null when the
 * notice names none that this can read. The result is null when the page has no list of notices.
 */
export function extractFalRemovalDates(html: string): Array<string | null> | null {
  const list = falPageChunks(html)
    .join('')
    .match(/"endpointMessages":(\[(?:"(?:\\.|[^"\\])*"|[^"\]])*\])/)?.[1];
  if (!list) return null;
  let notices: unknown[];
  try {
    notices = JSON.parse(list) as unknown[];
  } catch {
    return [null];
  }
  return notices.flatMap((notice) => {
    if (typeof notice !== 'object' || notice === null) return [null];
    const { kind, message } = notice as { kind?: unknown; message?: unknown };
    // "will be removed on February 8, 2027", and "was removed on ..." after the day.
    const day = String(message).match(/\bremoved on ([A-Z][a-z]+ \d{1,2}, \d{4})\b/)?.[1];
    if (!day) return kind === 'deprecation' ? [null] : [];
    const time = Date.parse(`${day} UTC`);
    return [Number.isNaN(time) ? null : new Date(time).toISOString().slice(0, 10)];
  });
}

/**
 * Resolves Next.js RSC stream chunks from a fal.ai model page HTML document,
 * including `$<hex>` text pointers like `"pricingInfoOverride":"$140"`.
 */
export function extractFalModelPricing(html: string): FalExtractedPricing {
  const combined = falPageChunks(html).join('\n');

  // Build lookup map of RSC text chunks: `<hexId>:T<hexLen>,<payload>`
  // Note: Next.js RSC chunks can follow another T-payload directly without a newline.
  const rscTextMap = new Map<string, string>();
  const rscLineRe = /(?<![0-9a-fA-F])([0-9a-f]+):T([0-9a-f]+),/g;
  for (const match of combined.matchAll(rscLineRe)) {
    const id = match[1];
    const hexLen = match[2];
    const start = (match.index ?? 0) + match[0].length;
    if (!id || !hexLen) continue;
    const byteLen = Number.parseInt(hexLen, 16);
    if (!Number.isFinite(byteLen) || byteLen <= 0 || byteLen > 65_536) continue;
    // Slice cleanly by UTF-8 byte length (RSC T<hex> encodes UTF-8 byte length)
    const buf = Buffer.from(combined.slice(start, start + byteLen + 256), 'utf8');
    if (!rscTextMap.has(id)) {
      rscTextMap.set(id, buf.subarray(0, byteLen).toString('utf8'));
    }
  }

  let pricingInfoOverride: string | null = null;
  const overrideMatch = combined.match(/"pricingInfoOverride":("(?:\\.|[^"\\])*"|null)/);
  if (overrideMatch && overrideMatch[1] && overrideMatch[1] !== 'null') {
    try {
      const parsed = JSON.parse(overrideMatch[1]) as string;
      const refMatch = parsed.match(/^\$([0-9a-f]+)$/);
      if (refMatch && refMatch[1] && rscTextMap.has(refMatch[1])) {
        pricingInfoOverride = rscTextMap.get(refMatch[1]) ?? parsed;
      } else if (parsed !== '$undefined') {
        // React writes a value that is not there as "$undefined".
        pricingInfoOverride = parsed;
      }
    } catch {
      pricingInfoOverride = overrideMatch[1];
    }
  }

  let billingUnit: string | null = null;
  let unitPriceUsd: number | null = null;
  const billingMatch = combined.match(
    /"publicEndpointBilling":\{[^}]*"price":(\d+(?:\.\d+)?)[^}]*"billing_unit":"([^"]+)"/,
  );
  const billingMatchRev = combined.match(
    /"publicEndpointBilling":\{[^}]*"billing_unit":"([^"]+)"[^}]*"price":(\d+(?:\.\d+)?)/,
  );
  if (billingMatch && billingMatch[1] && billingMatch[2]) {
    unitPriceUsd = Number(billingMatch[1]);
    billingUnit = billingMatch[2];
  } else if (billingMatchRev && billingMatchRev[1] && billingMatchRev[2]) {
    billingUnit = billingMatchRev[1];
    unitPriceUsd = Number(billingMatchRev[2]);
  } else {
    const priceOnly = combined.match(/"unit_price":(\d+(?:\.\d+)?)/);
    if (priceOnly?.[1]) unitPriceUsd = Number(priceOnly[1]);
  }

  // Input fields carry a `deprecated` flag too, so read the first one after the model's price or
  // status: the model's own. `removed` is on the model alone.
  const recordStart = Math.max(
    0,
    combined.search(/"pricingInfoOverride":|"status":"(?:public|unlisted|private|archived)"/),
  );
  const deprecated = combined.slice(recordStart).match(/"deprecated":(true|false)/)?.[1] === 'true';
  const removed = /"removed":true\b/.test(combined);
  const statusMatch = combined.match(/"status":"(public|unlisted|private|archived|deprecated)"/);
  const status = statusMatch?.[1] ?? null;

  const resolutionRatesMicros = pricingInfoOverride
    ? extractResolutionRatesFromProse(pricingInfoOverride)
    : {};

  // Parse denominated token prices strictly using their documented denominator
  const denominatedTokenRates: DenominatedTokenRate[] = pricingInfoOverride
    ? extractDenominatedTokenRates(pricingInfoOverride)
    : [];
  const tokenRatesPerMillionUsd: Record<string, number> = {};
  for (const r of denominatedTokenRates) {
    if (tokenRatesPerMillionUsd[r.component] === undefined) {
      tokenRatesPerMillionUsd[r.component] = r.usdPerMillion;
    }
  }
  // When text_input is the sole input rate (or equals image_input), also expose shared `input`
  if (
    tokenRatesPerMillionUsd['input'] === undefined &&
    tokenRatesPerMillionUsd['text_input'] !== undefined &&
    (tokenRatesPerMillionUsd['image_input'] === undefined ||
      approxEqualUsd(tokenRatesPerMillionUsd['text_input'], tokenRatesPerMillionUsd['image_input']))
  ) {
    tokenRatesPerMillionUsd['input'] = tokenRatesPerMillionUsd['text_input'];
  }
  // If publicEndpointBilling itself uses a token unit (e.g. "1000 tokens", "1M tokens", "million tokens")
  if (unitPriceUsd !== null && Number.isFinite(unitPriceUsd) && unitPriceUsd > 0 && billingUnit) {
    const buLower = billingUnit.toLowerCase();
    let denomTokens: number | null = null;
    if (/1,?000\s*tokens?|1k\s*tokens?|thousand\s*tokens?/i.test(buLower)) denomTokens = 1_000;
    else if (/1,?000,?000\s*tokens?|1m\s*tokens?|million\s*tokens?/i.test(buLower))
      denomTokens = 1_000_000;
    else if (/10,?000,?000\s*tokens?|10m\s*tokens?/i.test(buLower)) denomTokens = 10_000_000;
    else if (/tokens?/i.test(buLower) && unitPriceUsd < 0.1) denomTokens = 1_000;
    if (denomTokens !== null) {
      const usdPerMillion = (unitPriceUsd * 1_000_000) / denomTokens;
      denominatedTokenRates.push({
        component: 'billing_unit_token',
        usdPerMillion,
        denominatorTokens: denomTokens,
        rawUsd: unitPriceUsd,
      });
      if (tokenRatesPerMillionUsd['billing_unit_token'] === undefined) {
        tokenRatesPerMillionUsd['billing_unit_token'] = usdPerMillion;
      }
    }
  }
  // Derive video-input token rate ONLY when prose explicitly states "multiplied by 0.6" / "0.614"
  const multMatch = pricingInfoOverride?.match(/multiplied\s+by\s+(0\.\d+)/i);
  if (multMatch?.[1]) {
    const factor = Number(multMatch[1]);
    if (Number.isFinite(factor) && factor > 0 && factor < 1) {
      const baseRates = [...denominatedTokenRates];
      for (const r of baseRates) {
        const derived = r.usdPerMillion * factor;
        denominatedTokenRates.push({
          component: 'video:with-video',
          usdPerMillion: derived,
          denominatorTokens: r.denominatorTokens,
          rawUsd: r.rawUsd * factor,
        });
        if (tokenRatesPerMillionUsd['video:with-video'] === undefined) {
          tokenRatesPerMillionUsd['video:with-video'] = derived;
        }
        if (tokenRatesPerMillionUsd['video_with_input'] === undefined) {
          tokenRatesPerMillionUsd['video_with_input'] = derived;
        }
      }
    }
  }

  // For flat video-token models (e.g. Seedance 2.0 Fast/Mini, 2.5 Flash, 1.0 Pro) that publish a single
  // unqualified per-token rate with no text/image/audio component labels, expose that flat rate on
  // `video_token` and standard video tiers when no resolution-specific video tier was parsed.
  const hasNamedNonVideoComponent = Object.keys(tokenRatesPerMillionUsd).some((k) =>
    /^(?:text|image|audio|input|cached_)/.test(k),
  );
  const hasExplicitVideoTier = Object.keys(tokenRatesPerMillionUsd).some((k) =>
    /^video:(?:480p|720p|1080p|4k):no-video$/.test(k),
  );
  const flatVideoTokenRate =
    tokenRatesPerMillionUsd['video_token'] ??
    tokenRatesPerMillionUsd['token'] ??
    tokenRatesPerMillionUsd['billing_unit_token'];
  if (!hasNamedNonVideoComponent && flatVideoTokenRate !== undefined) {
    if (tokenRatesPerMillionUsd['video_token'] === undefined) {
      tokenRatesPerMillionUsd['video_token'] = flatVideoTokenRate;
    }
    if (!hasExplicitVideoTier) {
      for (const tier of ['480p', '720p', '1080p', '4k'] as const) {
        tokenRatesPerMillionUsd[`video:${tier}:no-video`] = flatVideoTokenRate;
      }
    }
  }

  const dollarNumbers = pricingInfoOverride ? parseUsdNumbers(pricingInfoOverride) : [];
  if (unitPriceUsd !== null && Number.isFinite(unitPriceUsd) && unitPriceUsd > 0) {
    dollarNumbers.push(unitPriceUsd);
  }
  const { inputImageSurchargeMicros, inputVideoSecondSurchargeMicros } =
    extractFalInputSurcharges(pricingInfoOverride);

  return {
    pricingInfoOverride,
    billingUnit,
    unitPriceUsd: unitPriceUsd !== null && Number.isFinite(unitPriceUsd) ? unitPriceUsd : null,
    deprecated,
    removed,
    status,
    resolutionRatesMicros,
    inputImageSurchargeMicros,
    inputVideoSecondSurchargeMicros,
    dollarNumbers,
    denominatedTokenRates,
    tokenRatesPerMillionUsd,
  };
}

/**
 * Extracts explicit resolution-to-USD rate pairs from fal/provider pricing prose.
 * Strips worked multi-second/multi-image example sentences first so example totals
 * (e.g., "A 5-second 720p clip costs $0.50") never overwrite per-unit rates.
 */
export function extractResolutionRatesFromProse(prose: string): Record<string, number> {
  const cleaned = decodeHtmlEntities(prose)
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ');

  // Exclude worked example sentences and promo clauses when mapping base resolution rates.
  const sentences = cleaned.split(/(?<=[.!])\s+/).filter((s) => {
    if (
      /\bfor example\b|\ban?\s+\d+[-\s]?second\b|\beach\s+(?:\d+p|4k)\s+\d+\s+second\b|\b\d+ images at\b|\blimited-time offer\b|\bwith video references\b|\bwith video input|\bwith input video|\bwith video elements|\bhdr adds\b|\bcustom dimensions\b/i.test(
        s,
      )
    ) {
      return false;
    }
    // Strip multi-second worked-example totals (e.g. "8 seconds at 1080p costs ~$0.98")
    // that lack any per-second unit qualifier.
    if (
      /\b(?:[2-9]|\d{2,})(?:[-\s]?seconds?|s)\b/i.test(s) &&
      !/per\s+(?:billable\s+|generated\s+|output\s+)?second|\/\s*sec(?:ond)?|\/\s*s\b/i.test(s)
    ) {
      return false;
    }
    return true;
  });
  const baseText = sentences.join(' ');
  const rates: Record<string, number> = {};

  const tierToken =
    '(?:360p|480p|720p|768p|1080p|1440p|2160p|768\\s*[×x]\\s*768|768sq|0\\.5K|1\\.5K|1K|2K|3K|4K|8K)';

  // Pattern A: "$0.14/second at 720p", "$0.05 per second of 480p output video", "$0.066 per second of output at 480p", "$0.008 at 768 × 768", "$0.05 480p"
  const priceBeforeTier = new RegExp(
    `\\$(\\d+(?:\\.\\d+)?)(?:\\s*(?:\\/\\s*(?:sec(?:ond)?|s|img|image)|per\\s+(?:billable\\s+)?(?:generated\\s+)?(?:output\\s+)?(?:second|image)(?:\\s+of\\s+(?:generated\\s+|output\\s+)?(?:video|output))?))?\\s*(?:at|for|of)?\\s*(?:(?:2K\\s*\\()?(1440p)\\)?|(?:4K\\s*\\()?(2160p)\\)?|(${tierToken}))(?:\\s*(?:or|and|\\/)\\s*(${tierToken}))?`,
    'gi',
  );
  for (const m of baseText.matchAll(priceBeforeTier)) {
    const usd = Number(m[1]);
    if (!Number.isFinite(usd) || usd <= 0) continue;
    const micros = usdToMicros(usd);
    const t1 = m[2] ?? m[3] ?? m[4];
    const t2 = m[5];
    if (t1) {
      const k1 = normalizeTierKey(t1);
      if (rates[k1] === undefined) rates[k1] = micros;
    }
    if (t2) {
      const k2 = normalizeTierKey(t2);
      if (rates[k2] === undefined) rates[k2] = micros;
    }
  }

  // Pattern B: "For 720p, ... $0.14/second", "480p at $0.08/sec", "for 1080p video you will be charged $0.18/second"
  const tierBeforePrice = new RegExp(
    `(?:for\\s+every\\s+second\\s+of\\s+|for\\s+)?(${tierToken})(?:\\s+video)?(?:[^$.]{0,55}?)(?:at\\s+|charged\\s+(?:roughly\\s+)?|costs?\\s+(?:roughly\\s+)?|is\\s+|,\\s*)\\$(\\d+(?:\\.\\d+)?)`,
    'gi',
  );
  for (const m of baseText.matchAll(tierBeforePrice)) {
    const tier = m[1];
    const usd = Number(m[2]);
    if (!tier || !Number.isFinite(usd) || usd <= 0) continue;
    const key = normalizeTierKey(tier);
    if (rates[key] === undefined) rates[key] = usdToMicros(usd);
  }

  // Pattern C: Multiplier wording (e.g. Nano Banana 2 / Pro: "$0.08 per image ... 2K and 4K outputs will be charged at 1.5 times and 2 times")
  const baseImageMatch = baseText.match(/cost\s+\$(\d+(?:\.\d+)?)\s+per\s+image/i);
  if (baseImageMatch?.[1]) {
    const baseUsd = Number(baseImageMatch[1]);
    if (Number.isFinite(baseUsd) && baseUsd > 0) {
      const hasResMultipliers =
        /4k\s+outputs?\s+will\s+be\s+charged\s+at\s+double|2k\s+and\s+4k\s+outputs?\s+will\s+be\s+charged\s+at|0\.5k\s*\(512px\)\s+resolution\s+outputs?\s+will\s+be\s+charged/i.test(
          baseText,
        );
      if (hasResMultipliers) {
        if (rates['1k'] === undefined) rates['1k'] = usdToMicros(baseUsd);
        if (/4k\s+outputs?\s+will\s+be\s+charged\s+at\s+double/i.test(baseText)) {
          if (rates['2k'] === undefined) rates['2k'] = usdToMicros(baseUsd);
          if (rates['4k'] === undefined) rates['4k'] = usdToMicros(baseUsd * 2);
        }
        const multPair = baseText.match(
          /2k\s+and\s+4k\s+outputs?\s+will\s+be\s+charged\s+at\s+(\d+(?:\.\d+)?)\s+times\s+and\s+(\d+(?:\.\d+)?)\s+times/i,
        );
        if (multPair?.[1] && multPair[2]) {
          rates['2k'] = usdToMicros(baseUsd * Number(multPair[1]));
          rates['4k'] = usdToMicros(baseUsd * Number(multPair[2]));
        }
        const halfK = baseText.match(
          /0\.5k\s*\(512px\)\s+resolution\s+outputs?\s+will\s+be\s+charged\s+at\s+(\d+(?:\.\d+)?)\s+times/i,
        );
        if (halfK?.[1]) {
          rates['0.5k'] = usdToMicros(baseUsd * Number(halfK[1]));
        }
      } else if (Object.keys(rates).length === 0) {
        // Flat per-image pricing prose with no resolution tiers (e.g. Bria background remove)
        rates['*'] = usdToMicros(baseUsd);
      }
    }
  }

  // Pattern D: quality pairs like "$0.04 (low) or $0.06 (medium) per image for 1K"
  const qualityPairRe =
    /\$(\d+(?:\.\d+)?)\s*\(low\)\s+or\s+\$(\d+(?:\.\d+)?)\s*\(medium\)\s+per\s+image\s+for\s+(1K|1\.5K|2K|4K)/gi;
  for (const m of baseText.matchAll(qualityPairRe)) {
    const lowUsd = Number(m[1]);
    const medUsd = Number(m[2]);
    const tier = m[3]?.toLowerCase();
    if (!tier || !Number.isFinite(lowUsd) || !Number.isFinite(medUsd)) continue;
    rates[`${tier}/low`] = usdToMicros(lowUsd);
    rates[`${tier}/medium`] = usdToMicros(medUsd);
    rates[tier] = usdToMicros(lowUsd);
  }

  // Pattern E: pixel-area thresholds (e.g. fal Seedream 5.0 Pro:
  // "$0.0675 per output image for an area up to and including 1536 × 1536 pixels, or $0.135 per output image for an area above 1536 × 1536 and up to 2048 × 2048 pixels"
  // and edit: "$0.0675+ $(0.0045 x ...) per output image ... 1536 × 1536 ... $0.135 ... 2048 × 2048")
  const upTo1536 = baseText.match(
    /\$(\d+(?:\.\d+)?)(?:\s*\+[^$]*\$\([^)]+\))?\s*per\s+output\s+image[^.]*?(?:up\s+to\s+(?:and\s+including\s+)?)?1536\s*[×x]\s*1536/i,
  );
  if (upTo1536?.[1]) {
    const micros = usdToMicros(Number(upTo1536[1]));
    if (rates['1k'] === undefined) rates['1k'] = micros;
    if (rates['1.5k'] === undefined) rates['1.5k'] = micros;
  }
  const upTo2048 =
    baseText.match(
      /\$(\d+(?:\.\d+)?)(?:\s*\+[^$]*\$\([^)]+\))?\s*per\s+output\s+image[^.]*?(?:up\s+to\s+(?:and\s+including\s+)?|less\s+than\s+or\s+equal\s+to\s+)?2048\s*[×x]\s*2048/i,
    ) ?? baseText.match(/2048\s*[×x]\s*2048\s*pixels?[^.$]{0,120}?\$(\d+(?:\.\d+)?)/i);
  if (upTo2048?.[1]) {
    const micros = usdToMicros(Number(upTo2048[1]));
    if (rates['2k'] === undefined) rates['2k'] = micros;
  }

  return rates;
}

/**
 * Reads the price of a live world from its `/llms.txt`, the page fal writes for assistants: a
 * sentence, or a table with one price per billing unit. Some worlds bill more units per second at
 * higher resolutions, and list those factors further down.
 */
function extractFalWorldPricing(text: string): FalExtractedPricing {
  const section =
    text.match(/^## Pricing[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m)?.[1]?.trim() ?? '';
  const row = section.match(/^\|\s*([a-z][a-z ]*?)\s*\|\s*\$(\d+(?:\.\d+)?)\s*\|/im);
  const perSecond = [
    ...new Set(
      [...section.replace(/\*\*/g, '').matchAll(/\$(\d+(?:\.\d+)?) per second\b/gi)].map((m) =>
        Number(m[1]),
      ),
    ),
  ];
  const unitPriceUsd = row ? Number(row[2]) : perSecond.length === 1 ? perSecond[0]! : null;
  const factors = text.match(
    /`billable_units_per_playable_second`.*\n\s*- Default: `\{([^`]*)\}`/,
  )?.[1];
  const resolutionRatesMicros = row ? {} : extractResolutionRatesFromProse(section);
  if (factors && unitPriceUsd !== null) {
    for (const [, resolution, factor] of factors.matchAll(/"([^"]+)":(\d+(?:\.\d+)?)/g)) {
      resolutionRatesMicros[normalizeTierKey(resolution!)] = usdToMicros(
        unitPriceUsd * Number(factor),
      );
    }
  }
  return {
    pricingInfoOverride: row || !section ? null : section,
    billingUnit: row ? row[1]!.toLowerCase() : unitPriceUsd === null ? null : 'second',
    unitPriceUsd,
    deprecated: false,
    removed: false,
    status: null,
    resolutionRatesMicros,
    inputImageSurchargeMicros: null,
    inputVideoSecondSurchargeMicros: null,
    dollarNumbers: parseUsdNumbers(section),
    denominatedTokenRates: [],
    tokenRatesPerMillionUsd: {},
  };
}

/**
 * Extracts structured `billingConfig.current_tiers` from Replicate model page HTML.
 */
export function extractReplicateModelPricing(html: string): ReplicateExtractedPricing {
  const tiers: ReplicateExtractedTier[] = [];
  let flatPriceMicros: number | null = null;
  let flatMetric: string | null = null;
  let deprecated = false;

  const scriptRe = /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of html.matchAll(scriptRe)) {
    const raw = match[1];
    if (!raw || (!raw.includes('billingConfig') && !raw.includes('current_tiers'))) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    const stack: unknown[] = [parsed];
    while (stack.length > 0) {
      const node = stack.pop();
      if (!node || typeof node !== 'object') continue;
      if (Array.isArray(node)) {
        for (const item of node) stack.push(item);
        continue;
      }
      const rec = node as Record<string, unknown>;
      if (rec.deprecated === true) deprecated = true;
      const currentTiers = rec.current_tiers;
      if (Array.isArray(currentTiers)) {
        for (const tierObj of currentTiers) {
          if (!tierObj || typeof tierObj !== 'object') continue;
          const t = tierObj as Record<string, unknown>;
          const criteriaMap: Record<string, string> = {};
          if (Array.isArray(t.criteria)) {
            for (const c of t.criteria) {
              if (!c || typeof c !== 'object') continue;
              const cr = c as Record<string, unknown>;
              const k = String(cr.title ?? cr.name ?? '')
                .toLowerCase()
                .trim();
              const v = String(cr.value ?? '')
                .toLowerCase()
                .trim();
              if (k) criteriaMap[k] = v;
            }
          }
          if (Array.isArray(t.prices)) {
            for (const p of t.prices) {
              if (!p || typeof p !== 'object') continue;
              const pr = p as Record<string, unknown>;
              const metric = String(pr.metric ?? '');
              const priceStr = String(pr.price ?? '').replace(/[^0-9.]/g, '');
              const priceUsd = Number(priceStr);
              if (!Number.isFinite(priceUsd) || priceUsd <= 0) continue;
              const priceMicros = usdToMicros(priceUsd);
              tiers.push({
                criteria: criteriaMap,
                description: String(t.description ?? ''),
                metric,
                priceUsd,
                priceMicros,
              });
              const isInputMetric = Boolean(metric && /input/i.test(metric));
              if (
                Object.keys(criteriaMap).length === 0 &&
                !isInputMetric &&
                flatPriceMicros === null
              ) {
                flatPriceMicros = priceMicros;
                flatMetric = metric || null;
              }
            }
          }
        }
      }
      for (const val of Object.values(rec)) {
        if (val && typeof val === 'object') stack.push(val);
      }
    }
  }

  return { tiers, flatPriceMicros, flatMetric, deprecated };
}

/** For example `$0.125/s, list $0.167, 25% off`. */
function describeAtlasCloudStartingPrice(
  startingUsd: number | null,
  unit: string,
  listUsd: number | null,
  discount: number | null,
): string {
  const usd = (amount: number | null) => (amount === null ? 'unknown' : `$${amount}`);
  const percentOff = discount === null ? null : Math.round((1 - discount) * 10_000) / 100;
  const off =
    percentOff === null ? 'discount unknown' : percentOff ? `${percentOff}% off` : 'no discount';
  return `${usd(startingUsd)}${unit}, list ${usd(listUsd)}, ${off}`;
}

/**
 * Extracts per-endpoint pricing from Atlas Cloud's public `/pricing/models` HTML
 * (embedded Next.js RSC payload) or directly from a JSON array of model entries.
 */
export function extractAtlasCloudCatalogPricing(
  htmlOrJson: string,
): Map<string, AtlasCloudExtractedModel> {
  const result = new Map<string, AtlasCloudExtractedModel>();

  let rawModels: unknown[] = [];
  const trimmed = htmlOrJson.trim();
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) rawModels = parsed;
    } catch {
      rawModels = [];
    }
  } else {
    let combined = '';
    const rscPattern = /self\.__next_f\.push\(\[1,"((?:\\.|[^"\\])*)"\]\)/g;
    for (const match of htmlOrJson.matchAll(rscPattern)) {
      try {
        combined += JSON.parse(`"${match[1]}"`) as string;
      } catch {
        // Ignore malformed flight chunks
      }
    }
    const marker = '"models":[';
    const startIdx = combined.indexOf(marker);
    if (startIdx >= 0) {
      const arrStart = startIdx + marker.length - 1;
      let depth = 0;
      let inStr = false;
      let escaped = false;
      let endIdx = -1;
      for (let i = arrStart; i < combined.length; i++) {
        const ch = combined[i]!;
        if (inStr) {
          if (escaped) {
            escaped = false;
          } else if (ch === '\\') {
            escaped = true;
          } else if (ch === '"') {
            inStr = false;
          }
          continue;
        }
        if (ch === '"') {
          inStr = true;
        } else if (ch === '[') {
          depth += 1;
        } else if (ch === ']') {
          depth -= 1;
          if (depth === 0) {
            endIdx = i;
            break;
          }
        }
      }
      if (endIdx > arrStart) {
        try {
          const parsed = JSON.parse(combined.slice(arrStart, endIdx + 1));
          if (Array.isArray(parsed)) rawModels = parsed;
        } catch {
          rawModels = [];
        }
      }
    }
  }

  const normalizeAtlasTier = (raw: string): string | null => {
    const cleaned = raw.trim().toLowerCase();
    if (cleaned === '768sq') return '768sq';
    if (cleaned === '480p' || cleaned === '720p' || cleaned === '768p' || cleaned === '1080p') {
      return cleaned;
    }
    if (
      cleaned === '1k' ||
      cleaned === '1.5k' ||
      cleaned === '2k' ||
      cleaned === '3k' ||
      cleaned === '4k' ||
      cleaned === '8k'
    ) {
      return cleaned;
    }
    return null;
  };

  const parseFinitePrimitiveNumber = (value: unknown): number | null => {
    if (typeof value === 'number') {
      return Number.isFinite(value) ? value : null;
    }
    if (typeof value === 'string') {
      const s = value.trim();
      if (!s) return null;
      const n = Number(s);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  };

  const asString = (value: unknown): string => (typeof value === 'string' ? value : '');

  const normalizeAtlasCloudUnit = (
    rawUnit: string,
    omittedFallback: AtlasCloudNormalizedUnit = 'unknown',
  ): { unit: AtlasCloudNormalizedUnit; perMinute: boolean } => {
    const cleaned = rawUnit.trim().toLowerCase();
    if (!cleaned) return { unit: omittedFallback, perMinute: false };
    if (cleaned.includes('1k char') || cleaned.includes('1000 char')) {
      return { unit: 'character-1k', perMinute: false };
    }
    if (
      cleaned === '/minute' ||
      cleaned === 'minute' ||
      cleaned === '/min' ||
      cleaned.includes('per minute')
    ) {
      return { unit: 'output-second', perMinute: true };
    }
    if (
      cleaned === 'second' ||
      cleaned === '/s' ||
      cleaned === '/sec' ||
      cleaned === '/duration' ||
      cleaned.startsWith('/s ') ||
      cleaned.includes('per second') ||
      cleaned.includes('/second')
    ) {
      return { unit: 'output-second', perMinute: false };
    }
    if (cleaned === '/mp' || cleaned === 'mp' || cleaned.includes('megapixel')) {
      return { unit: 'megapixel', perMinute: false };
    }
    if (
      cleaned === '/pic' ||
      cleaned === '/image' ||
      cleaned === 'image' ||
      cleaned.includes('image') ||
      cleaned.includes('pic')
    ) {
      return { unit: 'image', perMinute: false };
    }
    if (cleaned === '/request' || cleaned === 'request' || cleaned === '/generation') {
      return { unit: 'request', perMinute: false };
    }
    // Explicit unrecognized label: keep distinct from omitted labels so handlers never infer
    // a compatible unit over an unsupported unit string (e.g. `/frame`).
    return { unit: 'unsupported', perMinute: false };
  };

  const toAtlasMicros = (usd: number, perMinute: boolean): number =>
    perMinute ? Math.round((usd * 1_000_000) / 60) : usdToMicros(usd);

  for (const item of rawModels) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = asString(rec.id);
    if (!id) continue;

    let discount: number | null = parseFinitePrimitiveNumber(rec.discount);
    const resolutionRatesMicros: Record<string, number> = {};
    const resolutionUnits: Record<string, AtlasCloudNormalizedUnit> = {};
    const qualityResolutionRatesMicros: Record<string, number> = {};
    const qualityResolutionUnits: Record<string, AtlasCloudNormalizedUnit> = {};
    const gptImageSampleRowsMicros: Record<string, number> = {};
    let withVideoTokenRatePerMillionUsd: number | null = null;
    let textTokenRatePerMillionUsd: number | null = null;
    let base0Micros: number | null = null;
    let base0Unit: AtlasCloudNormalizedUnit | null = null;
    let extraMpMicros: number | null = null;
    let extraRefMicros: number | null = null;
    let flatPriceMicros: number | null = null;
    let flatPriceUnit: AtlasCloudNormalizedUnit | null = null;

    const setResRate = (tier: string, micros: number, unit: AtlasCloudNormalizedUnit) => {
      resolutionRatesMicros[tier] = micros;
      resolutionUnits[tier] = unit;
    };
    const setQualityRate = (key: string, micros: number, unit: AtlasCloudNormalizedUnit) => {
      qualityResolutionRatesMicros[key] = micros;
      qualityResolutionUnits[key] = unit;
    };

    // 1. Parse pricing.resolutions first (authoritative per-second rates for MiniMax H3/Max/Dev and Gemini Omni)
    // Skip for Grok Imagine Image 2.0 where pricing.resolutions carries medium defaults rather than low-quality defaults.
    const pricingObj =
      rec.pricing && typeof rec.pricing === 'object'
        ? (rec.pricing as Record<string, unknown>)
        : null;
    const pricingRes = Array.isArray(pricingObj?.resolutions) ? pricingObj.resolutions : [];
    const defaultPricingUnit = asString(pricingObj?.unit);
    if (!id.startsWith('xai/grok-imagine-image-2.0')) {
      for (const rawEntry of pricingRes) {
        if (!rawEntry || typeof rawEntry !== 'object') continue;
        const r = rawEntry as Record<string, unknown>;
        const resRaw = asString(r.resolution).toLowerCase();
        const descRaw = asString(r.description).toLowerCase();
        if (resRaw.includes('-esr') || resRaw.includes('-sr') || /\b(?:esr|sr)\b/.test(descRaw)) {
          continue;
        }
        const tier = normalizeAtlasTier(resRaw);
        if (!tier) continue;
        const [rawVal, fallbackUnit]: [unknown, AtlasCloudNormalizedUnit] =
          r.video != null
            ? [r.video, 'output-second']
            : r.image != null
              ? [r.image, 'image']
              : [r.request, 'request'];
        const rawPrice = parseFinitePrimitiveNumber(rawVal);
        if (rawPrice !== null && rawPrice > 0) {
          const norm = normalizeAtlasCloudUnit(
            asString(r.unit) || defaultPricingUnit,
            fallbackUnit,
          );
          setResRate(tier, toAtlasMicros(rawPrice, norm.perMinute), norm.unit);
        }
      }
    }

    // 2. Parse price_rows (authoritative display & per-tier rates), rejecting non-object/null rows safely.
    const rawPriceRows = Array.isArray(rec.price_rows) ? rec.price_rows : [];
    const validPriceRows = rawPriceRows.filter((row): row is Record<string, unknown> =>
      Boolean(row && typeof row === 'object'),
    );
    const nonRuntimeRows = validPriceRows.filter((row) => asString(row.row_id) !== 'runtime');
    const hasRuntimeOnlyRows = validPriceRows.length > 0 && nonRuntimeRows.length === 0;

    for (const row of nonRuntimeRows) {
      const rowId = asString(row.row_id).toLowerCase();
      const label = asString(row.model_label);
      const unitRaw = asString(row.billing_unit).toLowerCase();
      const ourUsd = parseFinitePrimitiveNumber(row.our_price);
      const officialUsd = parseFinitePrimitiveNumber(row.official_price);
      if (ourUsd === null || ourUsd <= 0) continue;

      const norm = normalizeAtlasCloudUnit(unitRaw);
      const normUnit = norm.unit;

      if (
        id.startsWith('openai/gpt-image-') &&
        /^(low|medium|high)-(1024x1024|1024x1536|1536x1024)$/.test(rowId) &&
        normUnit === 'image'
      ) {
        gptImageSampleRowsMicros[rowId] = usdToMicros(ourUsd);
      }

      if (
        discount === null &&
        officialUsd !== null &&
        officialUsd > 0 &&
        normUnit === 'image' &&
        (rowId === 'low-1024x1024' || rowId === 'medium-1024x1024')
      ) {
        discount = Number((ourUsd / officialUsd).toFixed(4));
      }

      const unitTrimmed = unitRaw.trim();
      if (
        rowId === 'video-tokens-with-video' &&
        /^\/?\s*1m\s+(?:video\s+)?tokens?$/i.test(unitTrimmed)
      ) {
        withVideoTokenRatePerMillionUsd = ourUsd;
        continue;
      }
      if (
        id.startsWith('minimax/h3-image') &&
        rowId.startsWith('token-') &&
        /^\/?\s*1m\s+(?:text\s+(?:input\s+)?)?tokens?$/i.test(unitTrimmed) &&
        (label.trim()
          ? /\btext\s+input\b|\bprompt\b/i.test(label)
          : id.endsWith('/edit')
            ? rowId === 'token-3'
            : rowId === 'token-2')
      ) {
        textTokenRatePerMillionUsd = ourUsd;
        continue;
      }

      // Skip add-on and non-base rows before flat/tier rate extraction so an add-on row
      // (e.g. per-minute or per-1k-char add-on) can never overwrite base flat pricing.
      const role = asString(row.price_role).toLowerCase();
      if (role === 'addon') continue;
      if (rowId === 'prompt-expansion' || rowId === 'total-prompt_expansion') continue;
      if (
        rowId === 'base' &&
        (id.startsWith('minimax/h3') || id.startsWith('google/gemini-omni-'))
      ) {
        continue;
      }
      if (
        rowId.startsWith('total-reference_') ||
        rowId.includes('-enable_web_search') ||
        rowId.includes('-enable_image_search')
      ) {
        continue;
      }

      const rowMicros = toAtlasMicros(ourUsd, norm.perMinute);
      const effectiveUnit: AtlasCloudNormalizedUnit = norm.perMinute ? 'output-second' : normUnit;

      if (normUnit === 'character-1k') {
        setResRate('', rowMicros, 'character-1k');
        flatPriceMicros = rowMicros;
        flatPriceUnit = 'character-1k';
        continue;
      }

      const xaiTierMatch = rowId.match(/^tier-(low|medium)-(1k|2k)$/);
      if (xaiTierMatch) {
        const q = xaiTierMatch[1]!;
        const t = xaiTierMatch[2]!;
        const xaiUnit = normUnit === 'unknown' ? 'image' : normUnit;
        setQualityRate(`${t}/${q}`, rowMicros, xaiUnit);
        if (q === 'low') {
          setResRate(t, rowMicros, xaiUnit);
        }
        continue;
      }

      const nbUpscaleMatch = rowId.match(/^resolution-(2k|4k|8k)-reference_images-total$/);
      if (nbUpscaleMatch && id.endsWith('/upscale')) {
        setResRate(nbUpscaleMatch[1]!, rowMicros, normUnit === 'unknown' ? 'image' : normUnit);
        continue;
      }

      const nbBaseMatch = rowId.match(/^resolution-(1k|2k|4k|8k)-total$/);
      if (nbBaseMatch) {
        const qd =
          row.quote_defaults && typeof row.quote_defaults === 'object'
            ? (row.quote_defaults as Record<string, unknown>)
            : null;
        const qdRes = asString(qd?.resolution).toLowerCase();
        if (qdRes && qdRes !== nbBaseMatch[1]!) {
          continue;
        }
        setResRate(nbBaseMatch[1]!, rowMicros, normUnit === 'unknown' ? 'image' : normUnit);
        continue;
      }

      const tierMatch = rowId.match(/^tier-(768sq|1k|2k|4k|8k)$/);
      if (tierMatch) {
        setResRate(tierMatch[1]!, rowMicros, normUnit === 'unknown' ? 'image' : normUnit);
        continue;
      }

      if (rowId === '1-5k') {
        const u = normUnit === 'unknown' ? 'image' : normUnit;
        setResRate('1k', rowMicros, u);
        setResRate('1.5k', rowMicros, u);
        continue;
      }

      // Atlas Cloud GPT Image 2.5 Developer publishes fixed per-image pixel-bucket tiers
      // (`model_label: "Per image, 1K (total pixels <= 2 MP)"`) tagged with `billing_unit: "/MP"`.
      // Treat `/mp` as `image` ONLY for these explicit `"Per image, ..."` pixel-bucket rows,
      // keeping generic `/mp` rows distinct as `'megapixel'` everywhere else.
      const pixelBucketUnit: AtlasCloudNormalizedUnit =
        normUnit === 'unknown' || (normUnit === 'megapixel' && /^per\s+image\b/i.test(label.trim()))
          ? 'image'
          : normUnit;
      if (rowId === 'pixel-0' && /1k/i.test(label)) {
        setResRate('1k', rowMicros, pixelBucketUnit);
        continue;
      }
      if (rowId === 'pixel-1' && /2k/i.test(label)) {
        setResRate('2k', rowMicros, pixelBucketUnit);
        continue;
      }
      if (rowId === 'pixel-2' && /4k/i.test(label)) {
        setResRate('4k', rowMicros, pixelBucketUnit);
        continue;
      }

      const qwenMatch = label.match(/@(1k|2k)\b/i);
      if (rowId.startsWith('image-') && qwenMatch) {
        setResRate(
          qwenMatch[1]!.toLowerCase(),
          rowMicros,
          normUnit === 'unknown' ? 'image' : normUnit,
        );
        continue;
      }

      if (id.startsWith('minimax/h3-image')) {
        if (rowId === 'base-0') {
          if (normUnit !== 'image') continue;
          base0Micros = rowMicros;
          base0Unit = normUnit;
          setResRate('1k', rowMicros, normUnit);
          setResRate('2k', rowMicros, normUnit);
          continue;
        }
        if (rowId === 'base-1') {
          if (normUnit !== 'image' && normUnit !== 'megapixel') continue;
          extraMpMicros = rowMicros;
          continue;
        }
        if (rowId === 'base-2') {
          if (normUnit !== 'image') continue;
          extraRefMicros = rowMicros;
          continue;
        }
      }

      if (id === 'bria/rmbg-2.0/remove-background' && rowId === 'base-0') {
        const u = normUnit === 'unknown' ? 'image' : normUnit;
        setResRate('', rowMicros, u);
        flatPriceMicros = rowMicros;
        flatPriceUnit = u;
        continue;
      }

      if (rowId === 'total_input_second') {
        setResRate('720p', rowMicros, normUnit === 'unknown' ? 'output-second' : normUnit);
        continue;
      }
      if (rowId === 'sku_720p' && resolutionRatesMicros['720p'] === undefined) {
        setResRate('720p', rowMicros, normUnit === 'unknown' ? 'output-second' : normUnit);
        continue;
      }

      if (rowId === 'input-duration-0' && id === 'black-forest-labs/flux-3/edit-video') {
        const u = normUnit === 'unknown' ? 'output-second' : normUnit;
        setResRate('', rowMicros, u);
        flatPriceMicros = rowMicros;
        flatPriceUnit = u;
        continue;
      }

      if (rowId === 'standard') {
        flatPriceMicros = rowMicros;
        flatPriceUnit = effectiveUnit;
        setResRate('*', flatPriceMicros, effectiveUnit);
        continue;
      }

      const directTier = normalizeAtlasTier(rowId);
      if (directTier) {
        setResRate(directTier, rowMicros, effectiveUnit);
        continue;
      }

      if (rowId.startsWith('output-duration-')) {
        const qd =
          row.quote_defaults && typeof row.quote_defaults === 'object'
            ? (row.quote_defaults as Record<string, unknown>)
            : null;
        const fromQd = asString(qd?.resolution)
          ? normalizeAtlasTier(asString(qd?.resolution))
          : null;
        const fromLabel =
          label.match(/\b(480p|720p|768p|1080p|2k|4k)\b/i)?.[1]?.toLowerCase() ?? null;
        const inferred =
          fromQd ??
          fromLabel ??
          (id.startsWith('xai/grok-imagine-video')
            ? rowId === 'output-duration-0'
              ? '480p'
              : rowId === 'output-duration-1'
                ? '720p'
                : rowId === 'output-duration-2'
                  ? '1080p'
                  : null
            : null);
        if (inferred) {
          setResRate(
            inferred,
            rowMicros,
            effectiveUnit === 'unknown' ? 'output-second' : effectiveUnit,
          );
          continue;
        }
      }

      if (norm.perMinute) {
        setResRate('', rowMicros, 'output-second');
        flatPriceMicros = rowMicros;
        flatPriceUnit = 'output-second';
        continue;
      }
    }

    if (id.startsWith('minimax/h3-image') && base0Micros !== null && extraMpMicros !== null) {
      setResRate('4k', base0Micros + Math.round(12.582912 * extraMpMicros), base0Unit ?? 'image');
    }

    if (
      id.startsWith('google/nano-banana-pro/') &&
      !id.endsWith('-ultra') &&
      resolutionRatesMicros['1k'] !== undefined &&
      resolutionRatesMicros['2k'] === undefined
    ) {
      setResRate('2k', resolutionRatesMicros['1k'], resolutionUnits['1k'] ?? 'image');
    }

    result.set(id, {
      id,
      discount,
      resolutionRatesMicros,
      resolutionUnits,
      qualityResolutionRatesMicros,
      qualityResolutionUnits,
      withVideoTokenRatePerMillionUsd,
      textTokenRatePerMillionUsd,
      base0Micros,
      base0Unit,
      extraMpMicros,
      extraRefMicros,
      flatPriceMicros,
      flatPriceUnit,
      gptImageSampleRowsMicros,
      hasRuntimeOnlyRows,
      startingPrice:
        validPriceRows.length === 1 && validPriceRows[0]!.row_id === 'base'
          ? describeAtlasCloudStartingPrice(
              parseFinitePrimitiveNumber(validPriceRows[0]!.our_price),
              asString(validPriceRows[0]!.billing_unit),
              parseFinitePrimitiveNumber(validPriceRows[0]!.official_price),
              discount,
            )
          : null,
    });
  }

  return result;
}

/**
 * Extracts per-endpoint pricing tiers from Pika's public `/catalog/apis` JSON response.
 */
export function extractPikaCatalogPricing(payload: unknown): Map<string, PikaExtractedModel> {
  const result = new Map<string, PikaExtractedModel>();
  const list = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as { apis?: unknown }).apis)
      ? ((payload as { apis: unknown[] }).apis ?? [])
      : [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const apiId = typeof rec.api_id === 'string' ? rec.api_id : '';
    if (!apiId) continue;

    const resolutionRatesMicros: Record<string, number> = {};
    const resolutionUnits: Record<string, PikaNormalizedUnit> = {};
    const qualityResolutionRatesMicros: Record<string, number> = {};
    const qualityResolutionUnits: Record<string, PikaNormalizedUnit> = {};
    let inputImageSurchargeMicros: number | null = null;
    let inputVideoSurchargeMicros: number | null = null;
    const tokenRatesPerMillionUsd: Record<string, number> = {};
    const allMicroUsd: number[] = [];

    const displayPricing = rec.display_pricing as
      { components?: Array<Record<string, unknown>> } | undefined;
    for (const comp of displayPricing?.components ?? []) {
      const role = String(comp.role ?? '').toLowerCase();
      const name = String(comp.name ?? '').toLowerCase();
      const unitObj = (comp.unit ?? {}) as Record<string, unknown>;
      const unitType = String(unitObj.type ?? '').toLowerCase();
      const unitQty = Number(unitObj.quantity ?? 1);
      const priceTiers = Array.isArray(comp.price_tiers) ? comp.price_tiers : [];

      for (const pt of priceTiers) {
        if (!pt || typeof pt !== 'object') continue;
        const t = pt as Record<string, unknown>;
        const microUsd = Number(t.micro_usd);
        if (!Number.isFinite(microUsd) || microUsd <= 0) continue;
        allMicroUsd.push(microUsd);
        const spec = (t.spec ?? {}) as Record<string, unknown>;
        const res = spec.resolution ? normalizeTierKey(String(spec.resolution)) : '';
        const quality = spec.quality ? String(spec.quality).toLowerCase() : '';
        const variant = spec.variant ? String(spec.variant).toLowerCase() : '';

        if (unitType.includes('token') && unitQty > 0) {
          const usdPerM = (microUsd / 1_000_000) * (1_000_000 / unitQty);
          const rawKey = [role, unitType, res, variant].filter(Boolean).join('|');
          tokenRatesPerMillionUsd[rawKey] = usdPerM;

          // Also populate semantic component keys for strict component-matched checks
          if (unitType === 'video_output_token' || name === 'video_output') {
            if (res) {
              const vKey = variant.includes('with-video')
                ? `video:${res}:with-video`
                : `video:${res}:no-video`;
              tokenRatesPerMillionUsd[vKey] = usdPerM;
              if (
                variant.includes('with-video') &&
                tokenRatesPerMillionUsd['video:with-video'] === undefined
              ) {
                tokenRatesPerMillionUsd['video:with-video'] = usdPerM;
              }
            } else {
              tokenRatesPerMillionUsd['video_output'] = usdPerM;
            }
          } else if (unitType === 'image_output_token' || name === 'image_output') {
            tokenRatesPerMillionUsd['image_output'] = usdPerM;
          } else if (unitType === 'image_input_token' || name === 'image_input') {
            tokenRatesPerMillionUsd['image_input'] = usdPerM;
          } else if (unitType === 'text_input_token' || name === 'text_input') {
            tokenRatesPerMillionUsd['text_input'] = usdPerM;
          } else if (unitType === 'text_output_token' || name === 'text_output') {
            tokenRatesPerMillionUsd['text_output'] = usdPerM;
          } else if (role === 'input' && unitType === 'input_token') {
            tokenRatesPerMillionUsd['input'] = usdPerM;
            if (tokenRatesPerMillionUsd['text_input'] === undefined) {
              tokenRatesPerMillionUsd['text_input'] = usdPerM;
            }
          } else if (role === 'output' && unitType === 'output_token') {
            tokenRatesPerMillionUsd['text_output'] = usdPerM;
          }
        } else if (role === 'input' && unitType === 'input_image') {
          if (Number.isFinite(unitQty) && unitQty > 0 && inputImageSurchargeMicros === null) {
            inputImageSurchargeMicros = unitQty === 1 ? microUsd : Math.round(microUsd / unitQty);
          }
        } else if (
          role === 'input' &&
          (unitType === 'video_input_second' || unitType === 'input_video_second')
        ) {
          if (Number.isFinite(unitQty) && unitQty > 0 && inputVideoSurchargeMicros === null) {
            inputVideoSurchargeMicros = unitQty === 1 ? microUsd : Math.round(microUsd / unitQty);
          }
        } else if (unitType === 'character' && unitQty > 0) {
          // Flat character-billed TTS routes normalized to per 1,000 characters
          const per1kMicros = Math.round((microUsd * 1_000) / unitQty);
          if (resolutionRatesMicros[''] === undefined) {
            resolutionRatesMicros[''] = per1kMicros;
            resolutionUnits[''] = 'character-1k';
          }
        } else if (
          role === 'output' &&
          (!variant || variant === 'standard' || variant === 'default')
        ) {
          if (!Number.isFinite(unitQty) || unitQty <= 0) continue;
          let normalizedMicros: number | null = null;
          let normalizedUnit: PikaNormalizedUnit | null = null;
          if (
            unitType === 'output_second' ||
            unitType === 'second' ||
            unitType === 'output_audio_second' ||
            unitType === 'audio_second'
          ) {
            normalizedMicros = unitQty === 1 ? microUsd : Math.round(microUsd / unitQty);
            normalizedUnit = 'output-second';
          } else if (unitType === 'minute') {
            normalizedMicros = Math.round(microUsd / (unitQty * 60));
            normalizedUnit = 'output-second';
          } else if (unitType === 'image' || unitType === 'output_image') {
            normalizedMicros = unitQty === 1 ? microUsd : Math.round(microUsd / unitQty);
            normalizedUnit = 'image';
          } else if (unitType === 'request') {
            normalizedMicros = unitQty === 1 ? microUsd : Math.round(microUsd / unitQty);
            normalizedUnit = 'request';
          }
          if (
            normalizedMicros === null ||
            normalizedUnit === null ||
            !Number.isFinite(normalizedMicros) ||
            normalizedMicros <= 0
          ) {
            continue;
          }
          if (quality && res) {
            const qKey = `${res}/${quality}`;
            qualityResolutionRatesMicros[qKey] = normalizedMicros;
            qualityResolutionUnits[qKey] = normalizedUnit;
          } else if (res) {
            if (resolutionRatesMicros[res] === undefined) {
              resolutionRatesMicros[res] = normalizedMicros;
              resolutionUnits[res] = normalizedUnit;
            }
          } else {
            if (resolutionRatesMicros[''] === undefined) {
              resolutionRatesMicros[''] = normalizedMicros;
              resolutionUnits[''] = normalizedUnit;
            }
            if (resolutionRatesMicros['*'] === undefined) {
              resolutionRatesMicros['*'] = normalizedMicros;
              resolutionUnits['*'] = normalizedUnit;
            }
          }
        }
      }
    }

    result.set(apiId, {
      apiId,
      resolutionRatesMicros,
      resolutionUnits,
      qualityResolutionRatesMicros,
      qualityResolutionUnits,
      inputImageSurchargeMicros,
      inputVideoSurchargeMicros,
      tokenRatesPerMillionUsd,
      allMicroUsd,
    });
  }

  return result;
}

/**
 * Extracts official FLUX 3 Image, Klein, Video, and Video Edit rates from `https://bfl.ai/pricing` HTML.
 */
export function extractBflPricing(html: string): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {
    'bfl/flux-3-image': {},
    'bfl/flux-3-klein': {},
    'bfl/flux-3-video': {},
    'bfl/flux-3-video:video-extend': {},
    'bfl/flux-3-video:video-edit': {},
  };

  const blocks = [
    ...html.matchAll(/(<h[2-4][^>]*>[\s\S]*?<\/h[2-4]>|<dl[^>]*>[\s\S]*?<\/dl>)/gi),
  ].map((m) => ({ isHeading: /^<h/i.test(m[0]), text: stripTags(m[0]) }));

  let currentHeading = '';
  for (const block of blocks) {
    if (block.isHeading) {
      currentHeading = block.text;
      continue;
    }
    const text = block.text;
    if (/^FLUX 3 Image$/i.test(currentHeading)) {
      for (const m of text.matchAll(/(768\s*×\s*768|1\.5K|1K|2K|4K)\s+\$(\d+(?:\.\d+)?)/gi)) {
        const key = normalizeTierKey(m[1]!);
        out['bfl/flux-3-image']![key] = usdToMicros(Number(m[2]));
      }
    } else if (/^FLUX 3 Image Klein$/i.test(currentHeading)) {
      for (const m of text.matchAll(/(768\s*×\s*768|1\.5K|1K|2K|4K)\s+\$(\d+(?:\.\d+)?)/gi)) {
        const key = normalizeTierKey(m[1]!);
        out['bfl/flux-3-klein']![key] = usdToMicros(Number(m[2]));
      }
    } else if (/^FLUX 3 Video$/i.test(currentHeading)) {
      for (const m of text.matchAll(
        /Text\s*\/\s*Image\s*→\s*Video,\s*(HD|FHD|QHD\s*\(2K\)|UHD\s*\(4K\))\s+\$(\d+(?:\.\d+)?)/gi,
      )) {
        const key = normalizeTierKey(m[1]!);
        out['bfl/flux-3-video']![key] = usdToMicros(Number(m[2]));
      }
      for (const m of text.matchAll(
        /Video\s*→\s*Video,\s*(HD|FHD|QHD\s*\(2K\)|UHD\s*\(4K\))\s+\$(\d+(?:\.\d+)?)/gi,
      )) {
        const key = normalizeTierKey(m[1]!);
        out['bfl/flux-3-video:video-extend']![key] = usdToMicros(Number(m[2]));
      }
    } else if (/^FLUX Video Edit/i.test(currentHeading)) {
      const m = text.match(/\$(\d+(?:\.\d+)?)\s*\/s/i);
      if (m?.[1]) out['bfl/flux-3-video:video-edit']![''] = usdToMicros(Number(m[1]));
    }
  }
  return out;
}

/**
 * Extracts Model Studio International (Singapore) and Global (Virginia/Frankfurt/Tokyo/Hong Kong/Beijing)
 * prices from `https://www.alibabacloud.com/help/en/model-studio/model-pricing.md`.
 * Keeps each distinct endpoint ID (e.g. `happyhorse-1.1-t2v`, `happyhorse-1.1-i2v`, `happyhorse-1.1-r2v`)
 * separate so single-operation price changes are never masked.
 */
export function extractAlibabaPricing(
  markdown: string,
): Record<string, { international: Record<string, number>; global: Record<string, number> }> {
  const result: Record<
    string,
    { international: Record<string, number>; global: Record<string, number> }
  > = {};

  const ensure = (model: string) => {
    if (!result[model]) result[model] = { international: {}, global: {} };
    return result[model]!;
  };

  // Alibaba model-pricing.md embeds HTML <table> blocks for each regional tab.
  const tables = [...markdown.matchAll(/<table[\s\S]*?<\/table>/gi)].map((m) => m[0]);

  for (const table of tables) {
    const plain = stripTags(table);
    if (
      !/wan3\.0-video|happywan|happyhorse-1\.1|qwen-image-(2\.1|3\.0)|cosyvoice-v3-(?:flash|plus)|qwen3-tts-flash\b/i.test(
        plain,
      )
    ) {
      continue;
    }

    const rows = [...table.matchAll(/<tr[\s\S]*?<\/tr>/gi)].map((m) =>
      [...m[0].matchAll(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi)].map((c) => stripTags(c[0])),
    );
    if (rows.length < 2) continue;
    const header = rows[0]!.join(' ').toLowerCase();
    const isPer10kChars = /per\s+10,?000\s+characters/i.test(header);
    const isTableGlobalOnly = !header.includes('scope') && !plain.includes('International');

    let currentModel = '';
    let currentScope: 'international' | 'global' = isTableGlobalOnly ? 'global' : 'international';

    for (const cells of rows.slice(1)) {
      if (!cells.length) continue;
      const joined = cells.join(' ');
      const modelMatch = joined.match(
        /\b(wan3\.0-video-prime|wan3\.0-video|happywan-prime-us|happywan-prime|happywan|happyhorse-1\.1-(?:t2v|i2v|r2v)|qwen-image-3\.0-pro|qwen-image-2\.1-pro|qwen-image-2\.1-turbo|cosyvoice-v3-flash|cosyvoice-v3-plus|qwen3-tts-flash-realtime|qwen3-tts-flash)\b/i,
      );
      if (modelMatch?.[1]) {
        currentModel = modelMatch[1].toLowerCase();
      } else if (
        cells[0] &&
        /^[a-z][a-z0-9._-]+$/i.test(cells[0].trim()) &&
        !/^(480p|720p|1080p|1k|2k|international|global)$/i.test(cells[0].trim())
      ) {
        // Different unrecognized model row — clear active model so its rows never inherit prior model
        currentModel = '';
      }

      if (/\bInternational\b/i.test(joined)) currentScope = 'international';
      else if (/\bGlobal\b|\bChinese mainland\b/i.test(joined)) currentScope = 'global';
      else if (/\bUnited States\b/i.test(joined)) continue; // Separate US-residency SKU

      if (
        !currentModel ||
        currentModel === 'happywan-prime-us' ||
        currentModel === 'qwen3-tts-flash-realtime'
      ) {
        continue;
      }

      const bucket = ensure(currentModel)[currentScope];

      const resCell = cells.find((c) => /^(480p|720p|1080p|1k|2k)$/i.test(c.trim()));
      const priceCells = cells.filter((c) => /\$\s*\d/.test(c));
      if (!priceCells.length) continue;

      // For TTS tables ("per 10,000 characters"), input price is the first/only dollar cell;
      // for video/image tables with both Input and Output columns, Output unit price is the last dollar cell.
      const chosenCell = isPer10kChars ? priceCells[0]! : priceCells[priceCells.length - 1]!;
      const usdMatch = chosenCell.match(/\$\s*(\d+(?:\.\d+)?)/);
      if (!usdMatch?.[1]) continue;
      const usdVal = Number(usdMatch[1]);
      if (!Number.isFinite(usdVal) || usdVal <= 0) continue;

      if (isPer10kChars) {
        const per1kMicros = usdToMicros(usdVal / 10);
        if (bucket[''] === undefined) bucket[''] = per1kMicros;
      } else {
        const micros = usdToMicros(usdVal);
        if (resCell) {
          const resKey = normalizeTierKey(resCell);
          if (bucket[resKey] === undefined) bucket[resKey] = micros;
        } else if (
          currentModel === 'qwen-image-2.1-pro' ||
          currentModel === 'qwen-image-2.1-turbo'
        ) {
          if (bucket['1k'] === undefined) bucket['1k'] = micros;
          if (bucket['2k'] === undefined) bucket['2k'] = micros;
        }
      }
    }
  }

  return result;
}

export interface BytePlusExtractedPricing {
  videoTokenComponents: Record<string, Record<string, number>>;
  imageOutputRatesMicros: Record<string, Record<string, number>>;
  imageInputSurchargeMicros: Record<string, number>;
  audioPerMinuteUsd: Record<string, number>;
  /** Every price that the table of 3D models lists for a model. */
  modelPrices3d: Record<string, Array<{ usd: number; usdPer1kTokens: number | null }>>;
}

function parseBytePlusMarkdownCell(raw: string): string {
  return decodeHtmlEntities(raw)
    .replace(/\\u003[cC]/g, '<')
    .replace(/\\u003[eE]/g, '>')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\\([->*_`])/g, '$1')
    .replace(/`/g, '')
    .trim();
}

function splitBytePlusMarkdownRow(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|')) return [];
  const inner = trimmed.endsWith('|') ? trimmed.slice(1, -1) : trimmed.slice(1);
  return inner.split('|').map((c) => parseBytePlusMarkdownCell(c));
}

function parseFirstUsdFromCell(cell: string): number | null {
  const m = cell.match(/\$\s*(\d+(?:\.\d+)?)/);
  if (!m?.[1]) return null;
  const val = Number(m[1]);
  return Number.isFinite(val) && val > 0 ? val : null;
}

/**
 * Extracts column-labeled ModelArk video token, image tier/input-surcharge, and audio rates from
 * BytePlus ModelArk's embedded `MDContent` Markdown tables (or raw Markdown).
 * Preserves strict column and pixel-tier boundaries so neither adjacent rows nor sibling columns
 * in the same row can mask price drift.
 */
export function extractBytePlusPricing(htmlOrMarkdown: string): BytePlusExtractedPricing {
  const videoTokenComponents: Record<string, Record<string, number>> = {};
  const imageOutputRatesMicros: Record<string, Record<string, number>> = {};
  const imageInputSurchargeMicros: Record<string, number> = {};
  const audioPerMinuteUsd: Record<string, number> = {};
  const modelPrices3d: BytePlusExtractedPricing['modelPrices3d'] = {};

  let md = htmlOrMarkdown;
  const mdMatch = htmlOrMarkdown.match(/"MDContent":"((?:\\.|[^"\\])*)"/);
  if (mdMatch?.[1]) {
    try {
      md = JSON.parse(`"${mdMatch[1]}"`) as string;
    } catch {
      md = '';
    }
  }
  if (!md) {
    return {
      videoTokenComponents,
      imageOutputRatesMicros,
      imageInputSurchargeMicros,
      audioPerMinuteUsd,
      modelPrices3d,
    };
  }

  // 1. Video generation models -> **Input without video** and **Input with video** (stop before ### Billing examples)
  const videoSectionMatch = md.match(/##\s+Video generation models[\s\S]*?(?=\n##\s+(?!#)|$)/i);
  if (videoSectionMatch?.[0]) {
    const videoPricingBlock =
      videoSectionMatch[0].split(/\n###\s+Billing examples/i)[0] ?? videoSectionMatch[0];
    const parseModelColIdx = (cells: readonly string[]): number =>
      cells.findIndex((c) => {
        const normalized = c.replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
        return /^model(?:\s+(?:id|name|version))?$/i.test(normalized);
      });

    const parseVideoTierColumns = (
      headerCells: readonly string[],
      modelColIdx: number,
      excludedCols: ReadonlySet<number>,
    ): Map<number, string[]> => {
      const tierColumns = new Map<number, string[]>();
      headerCells.forEach((cell, idx) => {
        if (idx === modelColIdx || excludedCols.has(idx)) return;
        const normalized = cell.replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
        if (/\boffline\b/i.test(normalized)) return;
        const tiers = Array.from(
          new Set(
            [...normalized.matchAll(/(?<![a-z0-9])(480p|720p|1080p|4k)(?![a-z0-9])/gi)].map((m) =>
              normalizeTierKey(m[1]!),
            ),
          ),
        );
        if (tiers.length > 0) {
          tierColumns.set(idx, tiers);
        }
      });
      return tierColumns;
    };

    let mode: 'no-video' | 'with-video' | null = null;
    let modelColIdx = -1;
    let tierColumns: Map<number, string[]> | null = null;
    let excludedCols = new Set<number>();
    const resetTableState = () => {
      modelColIdx = -1;
      tierColumns = null;
      excludedCols = new Set<number>();
    };
    for (const line of videoPricingBlock.split('\n')) {
      const t = line.trim();
      if (/^\*\*Input without video\*\*/i.test(t)) {
        mode = 'no-video';
        resetTableState();
        continue;
      }
      if (/^\*\*Input with video\*\*/i.test(t)) {
        mode = 'with-video';
        resetTableState();
        continue;
      }
      if (!mode || !t.startsWith('|')) {
        resetTableState();
        continue;
      }
      const cells = splitBytePlusMarkdownRow(t);
      if (cells.length === 0) continue;
      if (cells.every((c) => /^:?-+:?$/.test(c))) continue;

      const detectedModelCol = parseModelColIdx(cells);
      if (detectedModelCol >= 0) {
        modelColIdx = detectedModelCol;
        excludedCols = new Set<number>();
        cells.forEach((cell, idx) => {
          if (idx !== modelColIdx && /\boffline\b/i.test(cell.replace(/[*_`]/g, ''))) {
            excludedCols.add(idx);
          }
        });
        const detectedTiers = parseVideoTierColumns(cells, modelColIdx, excludedCols);
        tierColumns = detectedTiers.size > 0 ? detectedTiers : null;
        continue;
      }

      if (modelColIdx >= 0 && tierColumns === null) {
        const candidateModel = (cells[modelColIdx] ?? '').replace(/\s+/g, '').toLowerCase();
        if (!/^(?:dreamina-)?seedance-[a-z0-9-]+$/.test(candidateModel)) {
          const detectedTiers = parseVideoTierColumns(cells, modelColIdx, excludedCols);
          if (detectedTiers.size > 0) {
            tierColumns = detectedTiers;
            continue;
          }
        }
      }

      if (modelColIdx < 0 || tierColumns === null) continue;
      const modelId = (cells[modelColIdx] ?? '').replace(/\s+/g, '').toLowerCase();
      if (!/^(?:dreamina-)?seedance-[a-z0-9-]+$/.test(modelId)) continue;
      if (!videoTokenComponents[modelId]) videoTokenComponents[modelId] = {};
      const bucket = videoTokenComponents[modelId]!;
      const modeSuffix = mode === 'no-video' ? 'no-video' : 'with-video';
      for (const [colIdx, tiers] of tierColumns.entries()) {
        const usd = parseFirstUsdFromCell(cells[colIdx] ?? '');
        if (usd === null) continue;
        for (const tier of tiers) {
          bucket[`video:${tier}:${modeSuffix}`] = usd;
        }
      }
      if (mode === 'no-video' && modelId.startsWith('seedance-1-0-')) {
        const seedance10Rates = (['480p', '720p', '1080p'] as const)
          .map((tier) => bucket[`video:${tier}:no-video`])
          .filter((rate): rate is number => rate !== undefined);
        if (
          seedance10Rates.length > 0 &&
          seedance10Rates.every((rate) => approxEqualUsd(rate, seedance10Rates[0]!))
        ) {
          bucket['video_token'] = seedance10Rates[0]!;
        }
      }
    }
  }

  // 2. Image generation models -> strict | Model ID | Input image | Output image | columns
  const imageSectionMatch = md.match(/##\s+Image generation models[\s\S]*?(?=\n##\s+(?!#)|$)/i);
  if (imageSectionMatch?.[0]) {
    const imagePricingBlock =
      imageSectionMatch[0].split(/\n###\s+Billing rules/i)[0] ?? imageSectionMatch[0];
    let modelColIdx = -1;
    let inputColIdx = -1;
    let outputColIdx = -1;
    for (const line of imagePricingBlock.split('\n')) {
      const t = line.trim();
      if (!t.startsWith('|')) continue;
      const cells = splitBytePlusMarkdownRow(t);
      if (cells.length < 3) continue;
      if (
        cells.some((c) => /^model\s+id$/i.test(c)) &&
        cells.some((c) => /^output\s+image$/i.test(c))
      ) {
        modelColIdx = cells.findIndex((c) => /^model\s+id$/i.test(c));
        inputColIdx = cells.findIndex((c) => /^input\s+image$/i.test(c));
        outputColIdx = cells.findIndex((c) => /^output\s+image$/i.test(c));
        continue;
      }
      if (modelColIdx < 0 || outputColIdx < 0) continue;
      const modelId = (cells[modelColIdx] ?? '').replace(/\s+/g, '').toLowerCase();
      if (!/^(?:dola-)?seed(?:ream|edit)-[a-z0-9-]+$/.test(modelId)) continue;

      if (inputColIdx >= 0) {
        const inputUsd = parseFirstUsdFromCell(cells[inputColIdx] ?? '');
        if (inputUsd !== null) {
          imageInputSurchargeMicros[modelId] = usdToMicros(inputUsd);
        }
      }

      const rawOutputCell = cells[outputColIdx] ?? '';
      // Exclude Layer decomposition sub-section from single-image generation output rates
      const singleImageCell = rawOutputCell.split(/layer\s+decomposition/i)[0] ?? rawOutputCell;
      const flatMatch = singleImageCell.trim().match(/^\$\s*(\d+(?:\.\d+)?)$/);
      if (flatMatch?.[1]) {
        const usd = Number(flatMatch[1]);
        if (Number.isFinite(usd) && usd > 0) {
          imageOutputRatesMicros[modelId] = { '*': usdToMicros(usd) };
        }
      } else {
        const tierMap: Record<string, number> = {};
        for (const item of singleImageCell.split(/\n+/)) {
          const entry = item.trim();
          if (!entry.includes('$')) continue;
          const usdMatch = entry.match(/:\s*\$\s*(\d+(?:\.\d+)?)/);
          if (!usdMatch?.[1]) continue;
          const usd = Number(usdMatch[1]);
          if (!Number.isFinite(usd) || usd <= 0) continue;
          const micros = usdToMicros(usd);
          if (/≤\s*1536²|\(1\.5k\s+or\s+lower\)/i.test(entry)) {
            tierMap['1k'] = micros;
            tierMap['1.5k'] = micros;
          } else if (/≤\s*2048²|\(higher\s+than\s+1\.5k\)/i.test(entry)) {
            tierMap['2k'] = micros;
          } else if (/≤\s*2880²/i.test(entry)) {
            tierMap['4k'] = micros;
          }
        }
        if (Object.keys(tierMap).length > 0) {
          imageOutputRatesMicros[modelId] = tierMap;
        }
      }
    }
  }

  // 3. Audio generation models -> strict | Model name | Task type | Output unit price (per minute) |
  const audioSectionMatch = md.match(/##\s+Audio generation models[\s\S]*?(?=\n##\s+(?!#)|$)/i);
  if (audioSectionMatch?.[0]) {
    const audioPricingBlock =
      audioSectionMatch[0].split(/\n###\s+Billing rules/i)[0] ?? audioSectionMatch[0];
    let currentModel = '';
    for (const line of audioPricingBlock.split('\n')) {
      const t = line.trim();
      if (!t.startsWith('|')) continue;
      const cells = splitBytePlusMarkdownRow(t);
      if (cells.length < 3) continue;
      const modelCell = cells[0]!;
      const taskCell = cells[1]!;
      const priceCell = cells[2]!;
      if (/^model\s+name$/i.test(modelCell)) continue;
      if (modelCell) currentModel = modelCell.toLowerCase();
      if (/dola-seed-audio-1\.5/i.test(currentModel) && /^text-to-audio$/i.test(taskCell)) {
        const usd = parseFirstUsdFromCell(priceCell);
        if (usd !== null) {
          audioPerMinuteUsd['dola-seed-audio-1-5-261128'] = usd;
        }
      }
    }
  }

  // 4. 3D generation models -> strict | Provider | Model ID | Generation mode | Price | Calculation formula |
  const section3d = md.match(/##\s+3D generation models[\s\S]*?(?=\n##\s+(?!#)|$)/i)?.[0] ?? '';
  let columns3d: { model: number; price: number; formula: number } | null = null;
  let model3d = '';
  for (const line of section3d.split('\n')) {
    const cells = splitBytePlusMarkdownRow(line);
    if (cells.includes('Model ID')) {
      columns3d = {
        model: cells.indexOf('Model ID'),
        price: cells.indexOf('Price'),
        formula: cells.indexOf('Calculation formula'),
      };
      continue;
    }
    if (!columns3d) continue;
    // A row without a model is another price of the model above it.
    model3d = cells[columns3d.model]?.toLowerCase() || model3d;
    const usd = parseFirstUsdFromCell(cells[columns3d.price] ?? '');
    if (usd === null) continue;
    (modelPrices3d[model3d] ??= []).push({
      usd,
      usdPer1kTokens: parseFirstUsdFromCell(cells[columns3d.formula] ?? ''),
    });
  }

  return {
    videoTokenComponents,
    imageOutputRatesMicros,
    imageInputSurchargeMicros,
    audioPerMinuteUsd,
    modelPrices3d,
  };
}

/**
 * Extracts BytePlus Voice TTS 3.0 Pay-as-you-go rate ($/1M characters -> micro-USD per 1K characters)
 * from `https://docs.byteplus.com/en/docs/byteplusvoice/TTS_Billing`.
 */
export function extractBytePlusVoicePricing(html: string): {
  tts3Per1kCharsMicros: number | null;
} {
  const tokens: string[] = [];
  const re = /\\"insert\\":\\"((?:\\\\.|[^"\\])*)\\"/g;
  for (const m of html.matchAll(re)) {
    const raw = m[1];
    if (!raw) continue;
    const cleaned = raw.replace(/\\+n/g, ' ').replace(/\s+/g, ' ').trim();
    if (cleaned && cleaned !== '*') tokens.push(cleaned);
  }
  const joined = tokens.join(' | ');
  if (!/TTS\s+3\.0/i.test(joined)) {
    return { tts3Per1kCharsMicros: null };
  }
  // TTS 3.0 is pay-as-you-go only ($20 / 1M characters); TTS 2.0 pay-as-you-go is $30 / 1M.
  // In the serialized SSR table cells, the TTS 3.0 pay-as-you-go row appears right before "Fee (USD) | Payment | Unit"
  // or after "200M characters | $20 | Pay-as-you-go".
  const paygMatches = [...joined.matchAll(/\$(\d+(?:\.\d+)?)\s*\|\s*Pay-as-you-go/gi)].map((m) =>
    Number(m[1]),
  );
  if (paygMatches.length >= 2) {
    // Second pay-as-you-go row in the document is TTS 3.0 ($20/1M); first is TTS 2.0 ($30/1M)
    const perM = paygMatches[paygMatches.length - 1]!;
    if (Number.isFinite(perM) && perM > 0) {
      return { tts3Per1kCharsMicros: usdToMicros(perM / 1_000) };
    }
  } else if (paygMatches.length === 1) {
    const perM = paygMatches[0]!;
    if (Number.isFinite(perM) && perM > 0) {
      return { tts3Per1kCharsMicros: usdToMicros(perM / 1_000) };
    }
  }
  return { tts3Per1kCharsMicros: null };
}

export function extractMetaPricing(
  markdown: string,
): Record<string, { outputRatesMicros: Record<string, number>; inputVideoSecondMicros?: number }> {
  const result: Record<
    string,
    { outputRatesMicros: Record<string, number>; inputVideoSecondMicros?: number }
  > = {};
  const videoSection = markdown.match(/###\s+Muse Video\b([\s\S]*?)(?:\n###\s+|\n##\s+|$)/i)?.[1];
  if (!videoSection) return result;
  const modelMatch = videoSection.match(/Model:\s*`([a-z0-9._-]+)`/i);
  const modelId = modelMatch?.[1]?.trim().toLowerCase();
  if (!modelId) return result;

  let generatedMicros: number | null = null;
  let inputVideoMicros: number | null = null;
  for (const rawLine of videoSection.split('\n')) {
    const line = rawLine.trim();
    if (!line.startsWith('|')) continue;
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim());
    if (cells.length < 2) continue;
    const label = cells[0]!.toLowerCase();
    const priceCell = cells[1]!;
    if (/^:?-+:?$/.test(label)) continue;
    const nums = parseUsdNumbers(priceCell);
    const usd = nums[0];
    if (
      usd === undefined ||
      usd <= 0 ||
      !/\bper\s+second\b|\/\s*s(?:ec(?:ond)?)?\b/i.test(priceCell)
    )
      continue;
    if (label.includes('generated video')) {
      generatedMicros = usdToMicros(usd);
    } else if (label.includes('input video')) {
      inputVideoMicros = usdToMicros(usd);
    }
  }

  if (generatedMicros !== null) {
    result[modelId] = {
      outputRatesMicros: { '720p': generatedMicros },
      ...(inputVideoMicros !== null ? { inputVideoSecondMicros: inputVideoMicros } : {}),
    };
  }
  return result;
}

/**
 * Extracts ElevenLabs API Text-to-Speech per-1,000-character rates from `https://elevenlabs.io/pricing/api`.
 */
export function extractElevenLabsPricing(html: string): Record<string, number> {
  const result: Record<string, number> = {};
  const decoded = decodeHtmlEntities(html)
    .replace(/\\+u003c/gi, '<')
    .replace(/\\+u003e/gi, '>')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

  // Official FAQ JSON-LD on https://elevenlabs.io/pricing/api:
  // "The Text to Speech API costs $0.08 per 1,000 characters on Eleven v4, v3, and Multilingual v2,
  //  and $0.04 on Eleven v4 Turbo, v3 Conversational, and Flash and Turbo models."
  const faqMatch = decoded.match(
    /Text to Speech API costs\s+\$(\d+(?:\.\d+)?)\s+per\s+1,?000\s+characters\s+on\s+Eleven\s+v4\s*,\s*v3\s*,\s*and\s+Multilingual\s+v2\s*,\s*and\s+\$(\d+(?:\.\d+)?)\s+on\s+Eleven\s+v4\s+Turbo[^.]*Flash\s+and\s+Turbo\s+models/i,
  );
  if (faqMatch?.[1] && faqMatch[2]) {
    const standardMicros = usdToMicros(Number(faqMatch[1]));
    const fastMicros = usdToMicros(Number(faqMatch[2]));
    result['eleven_v4'] = standardMicros;
    result['eleven_v3'] = standardMicros;
    result['eleven_multilingual_v2'] = standardMicros;
    result['eleven_v4_turbo'] = fastMicros;
    result['eleven_turbo_v2_5'] = fastMicros;
    result['eleven_flash_v2_5'] = fastMicros;
  }

  return result;
}

export interface GoogleExtractedModel {
  sectionText: string;
  dollarValues: number[];
  componentRates: Record<string, number>;
  autoRoutesTo?: string;
}

/**
 * Extracts Google Gemini Developer API Standard Paid Tier component-keyed prices per model anchor
 * from `https://aistudio.google.com/docs/pricing` Markdown (supporting both `{#id}` and `{% id="id" %}`).
 */
export function extractGooglePricing(markdown: string): Record<string, GoogleExtractedModel> {
  const result: Record<string, GoogleExtractedModel> = {};
  const headings = [
    ...markdown.matchAll(/^##\s+[^\n]*(?:\{%\s*id="([^"]+)"\s*%\}|\{#([^}]+)\})/gm),
  ];
  for (let i = 0; i < headings.length; i++) {
    const curr = headings[i]!;
    const id = (curr[1] ?? curr[2] ?? '').trim();
    if (!id) continue;
    const start = curr.index ?? 0;
    const end = headings[i + 1]?.index ?? markdown.length;
    const sectionText = markdown.slice(start, end);
    // Keep only Standard tab (before Batch tab/section) so batch 50% discounts don't pollute standard rates
    const standardOnly =
      sectionText.split(/(?:\{%\s*tab\s+title="Batch"|\nBatch\s*\n|###\s+Batch)/i)[0] ??
      sectionText;
    const autoRouteMatch = standardOnly.match(/automatically\s+route\s+to\s+\[`([^`]+)`\]/i);

    const componentRates: Record<string, number> = {};
    const extractGoogleOutputComponent = (
      cell: string,
      labelPattern: string,
      tableDenom: number | null,
    ): number | null => {
      const withoutEquiv = cell.split(/\bequivalent\s+to\b/i)[0] ?? cell;
      const re = new RegExp(
        `\\$\\s*(\\d+(?:\\.\\d+)?)([^$(]{0,40})\\([^)]*${labelPattern}[^)]*\\)([^$]{0,40})`,
        'i',
      );
      const m = withoutEquiv.match(re);
      if (!m?.[1]) return null;
      const raw = Number(m[1]);
      if (!Number.isFinite(raw) || raw <= 0) return null;
      const denom =
        parseTokenDenominatorMultiplierToMillion(m[2] ?? '') ??
        parseTokenDenominatorMultiplierToMillion(m[3] ?? '') ??
        tableDenom;
      if (!denom) return null;
      return (raw * 1_000_000) / denom;
    };

    const tables = [...standardOnly.matchAll(/<table[\s\S]*?<\/table>/gi)].map((m) => m[0]);
    for (const table of tables) {
      const trs = [...table.matchAll(/<tr[^>]*>[\s\S]*?<\/tr>/gi)];
      let tableDenomTokens: number | null = null;
      for (const tr of trs) {
        const rawRow = tr[0];
        const cells = [...rawRow.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) =>
          decodeHtmlEntities(c[1]!.replace(/<[^>]+>/g, ' '))
            .replace(/\s+/g, ' ')
            .trim(),
        );
        if (cells.length < 3) continue;
        const feature = cells[0]!.toLowerCase();
        const paidCell = cells[cells.length - 1]!;
        if (/^feature\b/.test(feature) || /paid\s+tier/i.test(paidCell)) {
          const headerDenom = parseTokenDenominatorMultiplierToMillion(paidCell);
          if (headerDenom) tableDenomTokens = headerDenom;
          continue;
        }
        if (/^input\s+price/.test(feature)) {
          const withoutEquiv = paidCell.split(/\bequivalent\s+to\b/i)[0] ?? paidCell;
          const m = withoutEquiv.match(/\$\s*(\d+(?:\.\d+)?)([^$]*)/);
          if (m?.[1]) {
            const raw = Number(m[1]);
            const denom = parseTokenDenominatorMultiplierToMillion(m[2] ?? '') ?? tableDenomTokens;
            if (Number.isFinite(raw) && raw > 0 && denom) {
              componentRates['input'] = (raw * 1_000_000) / denom;
            }
          }
        } else if (/^output\s+price/.test(feature)) {
          const textVal = extractGoogleOutputComponent(paidCell, 'text', tableDenomTokens);
          if (textVal !== null) componentRates['text_output'] = textVal;
          const imgVal = extractGoogleOutputComponent(paidCell, 'images?', tableDenomTokens);
          if (imgVal !== null) componentRates['image_output'] = imgVal;
          const vidVal = extractGoogleOutputComponent(paidCell, 'video', tableDenomTokens);
          if (vidVal !== null) componentRates['video_output'] = vidVal;
        }
      }
    }

    result[id] = {
      sectionText: standardOnly,
      dollarValues: parseUsdNumbers(standardOnly),
      componentRates,
      ...(autoRouteMatch?.[1] ? { autoRoutesTo: autoRouteMatch[1] } : {}),
    };
  }
  return result;
}

/**
 * Extracts Kling AI Balance USD rates from `https://kling.ai/document-api/pricing/base/video.md`
 * and optionally `https://kling.ai/document-api/pricing/base/image.md`.
 */
export function extractKlingPricing(
  videoMarkdown: string,
  imageMarkdown = '',
): Record<string, Record<string, number>> {
  const result: Record<string, Record<string, number>> = {
    'kling/kling-4.5-preview': {},
    'kling/kling-4.0': {},
    'kling/kling-4.0-flash': {},
    'kling/kling-image-4.0': {},
  };
  const parseUsdMicros = (cell: string | undefined): number | null => {
    if (!cell) return null;
    const cleaned = cell.replace(/~~[^~]*~~/g, '');
    const m = cleaned.match(/\$(\d+(?:\.\d+)?)/);
    return m?.[1] ? usdToMicros(Number(m[1])) : null;
  };
  const parseHeaderTierColumns = (headerCells: readonly string[]): Map<number, string> => {
    const cols = new Map<number, string>();
    headerCells.forEach((cell, idx) => {
      const m = cell.match(/\b(480p|720p|1080p|4k)\b/i);
      if (m?.[1]) cols.set(idx, normalizeTierKey(m[1]));
    });
    return cols;
  };
  let headerTierColumns: Map<number, string> | null = null;
  let previousTableCells: string[] | null = null;
  for (const line of videoMarkdown.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|')) {
      headerTierColumns = null;
      previousTableCells = null;
      continue;
    }
    const cells = trimmed
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.trim());
    if (cells.length === 0) continue;
    if (cells.every((c) => /^:?-+:?$/.test(c))) {
      if (headerTierColumns === null && previousTableCells) {
        headerTierColumns = parseHeaderTierColumns(previousTableCells);
      }
      previousTableCells = null;
      continue;
    }
    const modelCol = cells[0] ?? '';
    if (/^Model$/i.test(modelCol)) {
      headerTierColumns = parseHeaderTierColumns(cells);
      previousTableCells = cells;
      continue;
    }
    previousTableCells = cells;
    if (cells.length < 5) continue;
    const descCol = cells[1] ?? '';
    if (!/^No Input Video/i.test(descCol)) continue;
    const targetModelId = /^Kling 4\.5 Preview$/i.test(modelCol)
      ? 'kling/kling-4.5-preview'
      : /^Kling 4\.0$/i.test(modelCol)
        ? 'kling/kling-4.0'
        : /^Kling 4\.0 Flash$/i.test(modelCol)
          ? 'kling/kling-4.0-flash'
          : null;
    if (!targetModelId) continue;

    if (headerTierColumns !== null) {
      for (const [colIdx, tier] of headerTierColumns.entries()) {
        const micros = parseUsdMicros(cells[colIdx]);
        if (micros !== null) {
          result[targetModelId]![tier] = micros;
        }
      }
      continue;
    }

    if (cells.length !== 6) continue;
    const usdMatches = cells.slice(3).map((c) => parseUsdMicros(c));
    if (targetModelId === 'kling/kling-4.0') {
      if (usdMatches[0] !== null && usdMatches[0] !== undefined) {
        result['kling/kling-4.0']!['720p'] = usdMatches[0];
      }
      if (usdMatches[1] !== null && usdMatches[1] !== undefined) {
        result['kling/kling-4.0']!['1080p'] = usdMatches[1];
      }
      if (usdMatches[2] !== null && usdMatches[2] !== undefined) {
        result['kling/kling-4.0']!['4k'] = usdMatches[2];
      }
    } else if (
      targetModelId === 'kling/kling-4.0-flash' &&
      usdMatches[0] !== null &&
      usdMatches[0] !== undefined
    ) {
      result['kling/kling-4.0-flash']!['720p'] = usdMatches[0];
    }
  }

  for (const line of imageMarkdown.split('\n')) {
    if (!line.trim().startsWith('|')) continue;
    const cells = line
      .split('|')
      .map((c) => c.trim())
      .filter(Boolean);
    if (cells.length < 6) continue;
    const modelCol = cells[0]!;
    if (!/^Kling Image 4\.0$/i.test(modelCol)) continue;
    const resCell = cells[cells.length - 2] ?? '';
    const outPriceCell = cells[cells.length - 1] ?? '';
    const resMatch = resCell.match(/^(1K|2K|4K|8K)$/i);
    const priceMatch = outPriceCell.match(/\$(\d+(?:\.\d+)?)/);
    if (resMatch?.[1] && priceMatch?.[1]) {
      const tier = normalizeTierKey(resMatch[1]);
      if (result['kling/kling-image-4.0']![tier] === undefined) {
        result['kling/kling-image-4.0']![tier] = usdToMicros(Number(priceMatch[1]));
      }
    }
  }

  return result;
}

/**
 * Extracts MiniMax direct pricing from `https://platform.minimax.io/docs/pricing/overview.md`.
 * Clears the active video model whenever an excluded derivative block (e.g. `MiniMax-H3-Max-Turbo`)
 * starts so derivative rows can never be attributed to the preceding base model.
 */
export function extractMiniMaxPricing(markdown: string): {
  videoRates: Record<string, Record<string, number>>;
  imageTokenDollars: Record<string, number[]>;
  imageTokenComponents: Record<string, Record<string, number>>;
  speechPerMillionCharsUsd: number | null;
  speechPerMillionCharsByModel: Record<string, number>;
} {
  const videoRates: Record<string, Record<string, number>> = {};
  const imageTokenDollars: Record<string, number[]> = {};
  const imageTokenComponents: Record<string, Record<string, number>> = {};
  let speechPerMillionCharsUsd: number | null = null;
  const speechPerMillionCharsByModel: Record<string, number> = {};

  // Parse each HTML <table> separately so model state never leaks across tables.
  const tables = [...markdown.matchAll(/<table[\s\S]*?<\/table>/gi)].map((m) => m[0]);
  for (const table of tables) {
    const rows = [...table.matchAll(/<tr[\s\S]*?<\/tr>/gi)].map((m) =>
      [...m[0].matchAll(/<td[^>]*>[\s\S]*?<\/td>/gi)].map((c) =>
        stripTags(c[0]).replace(/\*\*/g, '').replace(/\\$/g, '').trim(),
      ),
    );
    let currentVideoModel = '';
    for (const cells of rows) {
      if (!cells.length) continue;
      const first = cells[0]!;
      if (/^MiniMax-H3\b/i.test(first)) {
        const excluded = /^MiniMax-H3-(?:Max-Turbo|MG|NC|RH|Image|Regeneration|Context)\b/i.test(
          first,
        );
        const exactMatch = excluded
          ? null
          : first.match(/^(MiniMax-H3(?:-(?:Highspeed|Lite|Max))?)(?:\b|\\|\s|$)/i);
        // Clear active model on excluded derivatives instead of inheriting the preceding model
        currentVideoModel = exactMatch?.[1] ?? '';
      }
      if (!currentVideoModel) continue;
      const resCell = cells.find((c) => /^(480P|768P|2K|1080P)$/i.test(c));
      if (!resCell) continue;
      const resIdx = cells.indexOf(resCell);
      const outCell = cells.slice(resIdx + 1).find((c) => /\$\d/.test(c)) ?? '';
      const m = outCell.match(/\$(\d+(?:\.\d+)?)/);
      if (!m?.[1]) continue;
      const key = currentVideoModel.toLowerCase();
      if (!videoRates[key]) videoRates[key] = {};
      const tier = normalizeTierKey(resCell);
      if (videoRates[key]![tier] === undefined) {
        videoRates[key]![tier] = usdToMicros(Number(m[1]));
      }
    }
  }

  // Image & TTS markdown table rows
  for (const line of markdown.split('\n')) {
    const clean = decodeHtmlEntities(line).replace(/\*\*/g, '');
    if (!clean.includes('|')) continue;
    const cells = clean
      .split('|')
      .map((c) => c.trim())
      .filter(Boolean);
    if (/MiniMax-H3-Image\s+Standard/i.test(clean)) {
      const nums = parseUsdNumbers(clean);
      imageTokenDollars['minimax-h3-image'] = nums;
      if (nums.length >= 3) {
        imageTokenComponents['minimax-h3-image'] = {
          text_input: nums[0]!,
          image_input: nums[1]!,
          image_output: nums[2]!,
        };
      }
    } else if (/MiniMax-H3-Image-Highspeed/i.test(clean)) {
      const nums = parseUsdNumbers(clean);
      imageTokenDollars['minimax-h3-image-highspeed'] = nums;
      if (nums.length >= 3) {
        imageTokenComponents['minimax-h3-image-highspeed'] = {
          text_input: nums[0]!,
          image_input: nums[1]!,
          image_output: nums[2]!,
        };
      }
    } else if (/\bspeech-(?:2\.8|2\.6|02)-(?:hd|turbo)\b/i.test(clean)) {
      const m = clean.match(/\$\s*(\d+(?:\.\d+)?)\s*\/\s*M/i);
      if (m?.[1]) {
        const perM = Number(m[1]);
        for (const sm of clean.matchAll(/\b(speech-(?:2\.8|2\.6|02)-(?:hd|turbo))\b/gi)) {
          const modelId = sm[1]!.toLowerCase();
          if (speechPerMillionCharsByModel[modelId] === undefined) {
            speechPerMillionCharsByModel[modelId] = perM;
          }
          if (modelId === 'speech-02-hd') {
            speechPerMillionCharsUsd = perM;
          }
        }
      }
    }
    void cells;
  }

  return {
    videoRates,
    imageTokenDollars,
    imageTokenComponents,
    speechPerMillionCharsUsd,
    speechPerMillionCharsByModel,
  };
}

export interface OpenAIExtractedModel {
  standardDollars: number[];
  componentRates: Record<string, number>;
  deprecated: boolean;
}

/**
 * Extracts OpenAI Standard component-keyed pricing rows from `https://developers.openai.com/api/docs/pricing`
 * plus deprecation flags from model pages.
 */
export function extractOpenAIPricing(
  pricingMarkdown: string,
  modelPages: Record<string, string>,
): Record<string, OpenAIExtractedModel> {
  const result: Record<string, OpenAIExtractedModel> = {};
  const lines = pricingMarkdown.split('\n');
  let inBatch = false;
  let headers: string[] = [];

  for (const line of lines) {
    if (/^#{2,4}\s+.*Batch/i.test(line)) {
      inBatch = true;
      headers = [];
      continue;
    } else if (/^#{2,3}\s+/.test(line) && !/Batch/i.test(line)) {
      inBatch = false;
      headers = [];
      continue;
    }
    if (inBatch) continue;
    if (!line.trim().startsWith('|')) {
      if (line.trim() === '') headers = [];
      continue;
    }
    const cells = line
      .split('|')
      .map((c) => c.trim())
      .filter(Boolean);
    if (cells.length < 3) continue;
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    if (/^model$/i.test(cells[0]!.replace(/\*\*/g, '').trim())) {
      headers = cells.map((c) => c.replace(/\*\*/g, '').trim().toLowerCase());
      continue;
    }

    const model = cells[0]!.replace(/`/g, '').replace(/\*\*/g, '').trim();
    if (!/^(gpt-image-2(?:\.[56]-(?:flare|sunburst))?|gpt-4o-mini-tts)$/.test(model)) continue;
    if (!result[model])
      result[model] = { standardDollars: [], componentRates: {}, deprecated: false };
    const entry = result[model]!;
    entry.standardDollars.push(...parseUsdNumbers(cells.slice(1).join(' ')));

    // Map table cells to explicit billed components using header or row modality
    const col1 = (cells[1] ?? '').toLowerCase();
    const isModalityCol = /^(image|text|audio)$/.test(col1);
    const parseCellUsd = (cell: string | undefined): number | null => {
      if (!cell) return null;
      const m = cell.match(/\$\s*(\d+(?:\.\d+)?)/);
      return m?.[1] ? Number(m[1]) : null;
    };

    if (isModalityCol) {
      // Layout: | Model | Modality (Image/Text/Audio) | Input | Output | Cached | (or Input | Cached | Output)
      const modality = col1;
      const inputIdx = headers.findIndex((h) => /^input\b/.test(h));
      const cachedIdx = headers.findIndex((h) => /cached/.test(h));
      const outputIdx = headers.findIndex((h) => /^output\b/.test(h));

      const inVal = parseCellUsd(cells[inputIdx >= 0 ? inputIdx : 2]);
      const outVal = parseCellUsd(cells[outputIdx >= 0 ? outputIdx : 3]);
      const cachedVal = parseCellUsd(cells[cachedIdx >= 0 ? cachedIdx : 4]);
      // Standard pricing tables precede Batch/Priority tables — preserve the first (Standard) rate per component
      if (inVal !== null && entry.componentRates[`${modality}_input`] === undefined) {
        entry.componentRates[`${modality}_input`] = inVal;
      }
      if (outVal !== null && entry.componentRates[`${modality}_output`] === undefined) {
        entry.componentRates[`${modality}_output`] = outVal;
      }
      if (cachedVal !== null && entry.componentRates[`cached_${modality}_input`] === undefined) {
        entry.componentRates[`cached_${modality}_input`] = cachedVal;
      }
    } else if (model === 'gpt-4o-mini-tts') {
      // Layout: | gpt-4o-mini-tts | Input ($0.60) | Cached (-) | Output ($12.00) | or | Model | Text input | Audio output |
      const nums = parseUsdNumbers(cells.slice(1).join(' '));
      const inputIdx = headers.findIndex((h) => /input/.test(h) && !/cached/.test(h));
      const outputIdx = headers.findIndex((h) => /output/.test(h));
      const inVal = inputIdx >= 0 ? parseCellUsd(cells[inputIdx]) : (nums[0] ?? null);
      const outVal =
        outputIdx >= 0 ? parseCellUsd(cells[outputIdx]) : (nums[nums.length - 1] ?? null);
      if (inVal !== null && entry.componentRates['text_input'] === undefined) {
        entry.componentRates['text_input'] = inVal;
      }
      if (outVal !== null && entry.componentRates['audio_output'] === undefined) {
        entry.componentRates['audio_output'] = outVal;
      }
    }
  }

  for (const [model, page] of Object.entries(modelPages)) {
    if (!result[model])
      result[model] = { standardDollars: [], componentRates: {}, deprecated: false };
    if (/Status:\s*Deprecated/i.test(page)) {
      result[model]!.deprecated = true;
    }
  }
  return result;
}

/**
 * Extracts Runway credit rows (`1 credit = $0.01`) from `https://docs.dev.runwayml.com/guides/pricing/`,
 * including detail tables for GPT Image 2 / 2.5 / 2.6, Grok Imagine Image 2, MiniMax H3 Image, and Audio TTS.
 */
export function extractRunwayPricing(
  markdown: string,
): Record<
  string,
  { rowText: string; creditsByTier: Record<string, number>; allCredits: number[] }
> {
  const result: Record<
    string,
    { rowText: string; creditsByTier: Record<string, number>; allCredits: number[] }
  > = {};

  const ensure = (modelKey: string) => {
    if (!result[modelKey]) {
      result[modelKey] = { rowText: '', creditsByTier: {}, allCredits: [] };
    }
    return result[modelKey]!;
  };

  let currentSection = '';
  let currentSubTier = '';

  for (const line of markdown.split('\n')) {
    const trimmed = line.trim();
    const hMatch = trimmed.match(/^#{1,3}\s+(.+)$/);
    if (hMatch?.[1]) {
      currentSection = hMatch[1].trim().toLowerCase();
      currentSubTier = '';
      continue;
    }
    const boldTierMatch = trimmed.match(/^\*\*(1K|2K|4K)\*\*/i);
    if (boldTierMatch?.[1]) {
      currentSubTier = boldTierMatch[1].toLowerCase();
      continue;
    }

    if (!trimmed.startsWith('|')) continue;
    const cells = trimmed
      .split('|')
      .map((c) => c.trim())
      .filter(Boolean);
    if (cells.length < 2) continue;
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;

    // 1. Detail section tables (Grok Imagine Image 2, MiniMax H3 Image, GPT Image 2 / 2.5 / 2.6)
    if (currentSection === 'grok imagine image 2') {
      const qMatch = cells[0]!.match(/^`?(low|medium|high)`?$/i);
      if (qMatch?.[1] && cells.length >= 3) {
        const q = qMatch[1].toLowerCase();
        const c1k = Number(cells[1]);
        const c2k = Number(cells[2]);
        const entry = ensure('grok_imagine_image_2');
        if (Number.isFinite(c1k)) entry.creditsByTier[`1k/${q}`] = c1k;
        if (Number.isFinite(c2k)) entry.creditsByTier[`2k/${q}`] = c2k;
      }
      continue;
    }

    if (currentSection === 'minimax h3 image') {
      if (cells[0] === '0' && cells.length >= 7) {
        const std = ensure('minimax_h3_image');
        const c1k = Number(cells[1]);
        const c2k = Number(cells[2]);
        const c4k = Number(cells[3]);
        if (Number.isFinite(c1k)) std.creditsByTier['1k'] = c1k;
        if (Number.isFinite(c2k)) std.creditsByTier['2k'] = c2k;
        if (Number.isFinite(c4k)) std.creditsByTier['4k'] = c4k;
      }
      continue;
    }

    if (currentSection === 'gpt image 2') {
      const qMatch = cells[0]!.match(/^`?(low|medium|high|auto)`?$/i);
      if (qMatch?.[1] && cells.length >= 3) {
        const q = qMatch[1].toLowerCase();
        const c1k2k = Number(cells[1]);
        const c4k = Number(cells[2]);
        const entry = ensure('gpt_image_2');
        if (Number.isFinite(c1k2k)) {
          entry.creditsByTier[`1k/${q}`] = c1k2k;
          entry.creditsByTier[`2k/${q}`] = c1k2k;
        }
        if (Number.isFinite(c4k)) {
          entry.creditsByTier[`4k/${q}`] = c4k;
        }
      }
      continue;
    }

    if (
      (currentSection === 'gpt image 2.6 flare and sunburst' ||
        currentSection === 'gpt image 2.5 flare and sunburst') &&
      currentSubTier
    ) {
      const qMatch = cells[0]!.match(/^`?(low|medium|high|xhigh|max)`?$/i);
      if (qMatch?.[1] && cells.length >= 2) {
        const q = qMatch[1].toLowerCase();
        const cSquare = Number(cells[1]); // 1:1 column
        if (Number.isFinite(cSquare)) {
          const targets =
            currentSection === 'gpt image 2.6 flare and sunburst'
              ? ['gpt_image_2_6_flare', 'gpt_image_2_6_sunburst']
              : ['gpt_image_2_5_flare', 'gpt_image_2_5_sunburst'];
          for (const key of targets) {
            const entry = ensure(key);
            entry.creditsByTier[`${currentSubTier}/${q}`] = cSquare;
            if (q === 'high') {
              entry.creditsByTier[currentSubTier] = cSquare;
            }
          }
        }
      }
      continue;
    }

    // 2. Main model tables (Video, Image, Audio)
    const modelCell = cells[0]!;
    const pricingCell = cells[1]!;
    const modelMatch = modelCell.match(/`([^`]+)`/);
    if (!modelMatch?.[1]) continue;
    const modelKey = modelMatch[1].trim();
    const resMatch = modelCell.match(/\((360p|480p|720p|768p|1080p|2K|4K|512px|1K|1\.5K)\)/i);
    const tierFromCol = resMatch?.[1] ? normalizeTierKey(resMatch[1]) : null;

    const entry = ensure(modelKey);
    entry.rowText = entry.rowText
      ? `${entry.rowText}; ${modelCell}: ${pricingCell}`
      : `${modelCell}: ${pricingCell}`;

    // Extract all credit numbers on the row
    for (const cm of pricingCell.matchAll(/(\d+(?:\.\d+)?)\s*credits?/gi)) {
      const val = Number(cm[1]);
      if (Number.isFinite(val)) entry.allCredits.push(val);
    }

    // If model column has explicit resolution like `kling_4` (720p) or `seedance2_5` (480p)
    if (tierFromCol) {
      // For Kling 4.0, Runway prints "List price: 15.7 and 9.4 credits per second" after expired promo text
      const listPriceMatch = pricingCell.match(/list price:\s*(\d+(?:\.\d+)?)/i);
      const firstCreditMatch = pricingCell.match(/(\d+(?:\.\d+)?)\s*credits?\s+per\s+second/i);
      const chosen = listPriceMatch?.[1] ?? firstCreditMatch?.[1];
      if (chosen) entry.creditsByTier[tierFromCol] = Number(chosen);
    } else {
      // Inline multi-tier rows like "5 credits per 1K image, 9 credits per 2K image"
      for (const im of pricingCell.matchAll(
        /(\d+(?:\.\d+)?)\s*credits?\s+per\s+(?:(512px|1K|1\.5K|2K|4K|8K|480p|720p|768p|1080p)(?:\s+or\s+(512px|1K|1\.5K|2K|4K|8K|480p|720p|768p|1080p))?)/gi,
      )) {
        const cr = Number(im[1]);
        if (im[2]) entry.creditsByTier[normalizeTierKey(im[2])] = cr;
        if (im[3]) entry.creditsByTier[normalizeTierKey(im[3])] = cr;
      }
      // Audio TTS: "2.2 credits per 1,000 characters until ..., then 5 credits per 1,000 characters"
      const postPromo1kChars = pricingCell.match(
        /then\s+(\d+(?:\.\d+)?)\s*credits?\s+per\s+1,?000\s+characters/i,
      );
      const flat1kChars = pricingCell.match(
        /^(\d+(?:\.\d+)?)\s*credits?\s+per\s+1,?000\s+characters/i,
      );
      const perNChars = pricingCell.match(
        /^(\d+(?:\.\d+)?)\s*credits?\s+per\s+(\d+(?:,\d{3})*)\s+characters/i,
      );
      if (postPromo1kChars?.[1]) {
        entry.creditsByTier[''] = Number(postPromo1kChars[1]);
      } else if (flat1kChars?.[1]) {
        entry.creditsByTier[''] = Number(flat1kChars[1]);
      } else if (perNChars?.[1] && perNChars[2]) {
        const cr = Number(perNChars[1]);
        const chars = Number(perNChars[2].replace(/,/g, ''));
        if (Number.isFinite(cr) && Number.isFinite(chars) && chars > 0) {
          entry.creditsByTier[''] = (cr * 1_000) / chars;
        }
      }
      const flatAny = pricingCell.match(
        /^(\d+(?:\.\d+)?)\s*credits?\s+per\s+image,\s*any\s+resolution/i,
      );
      if (flatAny?.[1]) {
        entry.creditsByTier['*'] = Number(flatAny[1]);
      }
      const flatSec = pricingCell.match(/^(\d+(?:\.\d+)?)\s*credits?\s+per\s+second/i);
      if (flatSec?.[1]) {
        entry.creditsByTier['*'] = Number(flatSec[1]);
      }
    }
  }

  return result;
}

/**
 * Extracts Imagine image/video and Grok TTS table rows from `https://docs.x.ai/developers/pricing` HTML.
 */
export function extractXaiPricing(html: string): Record<string, Record<string, number>> {
  const result: Record<string, Record<string, number>> = {};
  const trs = [...html.matchAll(/<tr[^>]*>[\s\S]*?<\/tr>/gi)].map((m) =>
    [...m[0].matchAll(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi)].map((c) => stripTags(c[0])),
  );

  let currentModel = '';
  for (const cells of trs) {
    if (!cells.length) continue;
    const joined = cells.join(' ');
    if (/^Text to Speech\b/i.test(cells[0]!.trim())) {
      const m = joined.match(/\$\s*(\d+(?:\.\d+)?)\s*\/\s*1M\s*chars?/i);
      if (m?.[1]) {
        result['grok-tts'] = { '': usdToMicros(Number(m[1]) / 1_000) };
      }
      currentModel = '';
      continue;
    }
    const modelMatch = joined.match(
      /\b(grok-imagine-image-2\.0|grok-imagine-image|grok-imagine-video-1\.5-lite|grok-imagine-video-1\.5|grok-imagine-video)\b/,
    );
    if (modelMatch?.[1]) {
      currentModel = modelMatch[1];
    } else if (/Model or mode|Speech to Speech|Speech to Text/i.test(joined)) {
      currentModel = '';
      continue;
    }
    if (!currentModel) continue;
    if (!result[currentModel]) result[currentModel] = {};

    const tierCell = cells.find((c) =>
      /^(?:480p|720p|1080p|(?:1K|1\.5K|2K)(?:\s*·\s*(?:Low|Medium|High))?)$/i.test(c.trim()),
    );
    if (!tierCell) continue;
    const tierIdx = cells.indexOf(tierCell);
    const priceCell = cells[tierIdx + 1] ?? '';
    const m = priceCell.match(/\$(\d+(?:\.\d+)?)/);
    if (!m?.[1]) continue;
    const micros = usdToMicros(Number(m[1]));

    const qualityTier = tierCell.match(/^(1K|1\.5K|2K)\s*·\s*(Low|Medium|High)$/i);
    if (qualityTier?.[1] && qualityTier[2]) {
      const tier = qualityTier[1].toLowerCase();
      const quality = qualityTier[2].toLowerCase();
      result[currentModel]![`${tier}/${quality}`] = micros;
      if (quality === 'low') result[currentModel]![tier] = micros;
    } else {
      result[currentModel]![normalizeTierKey(tierCell)] = micros;
    }
  }

  return result;
}

/**
 * Extracts per-model Media input surcharges (`$0.01 / sec`, `$0.01 / img`, `$0.002 / img`)
 * from `https://docs.x.ai/developers/pricing` HTML tables.
 */
export function extractXaiInputSurcharges(
  html: string,
): Record<string, { inputImageMicros?: number; inputVideoSecondMicros?: number }> {
  const result: Record<string, { inputImageMicros?: number; inputVideoSecondMicros?: number }> = {};
  const trs = [...html.matchAll(/<tr[^>]*>[\s\S]*?<\/tr>/gi)].map((m) =>
    [...m[0].matchAll(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi)].map((c) => stripTags(c[0])),
  );

  for (const cells of trs) {
    if (cells.length < 4) continue;
    const modelMatch = cells[0]!.match(
      /\b(grok-imagine-image-2\.0|grok-imagine-image|grok-imagine-video-1\.5-lite|grok-imagine-video-1\.5|grok-imagine-video)\b/,
    );
    if (!modelMatch?.[1]) continue;
    const modelId = modelMatch[1];
    const mediaInputCell = cells[1] ?? '';
    const entry: { inputImageMicros?: number; inputVideoSecondMicros?: number } = {};
    const vidMatch = mediaInputCell.match(/\$\s*(\d+(?:\.\d+)?)\s*\/\s*s(?:ec(?:ond)?)?\b/i);
    if (vidMatch?.[1]) {
      const usd = Number(vidMatch[1]);
      if (Number.isFinite(usd) && usd > 0) entry.inputVideoSecondMicros = usdToMicros(usd);
    }
    const imgMatch = mediaInputCell.match(/\$\s*(\d+(?:\.\d+)?)\s*\/\s*im(?:g|age)\b/i);
    if (imgMatch?.[1]) {
      const usd = Number(imgMatch[1]);
      if (Number.isFinite(usd) && usd > 0) entry.inputImageMicros = usdToMicros(usd);
    }
    if (entry.inputImageMicros !== undefined || entry.inputVideoSecondMicros !== undefined) {
      result[modelId] = entry;
    }
  }

  return result;
}

class NonRetryableFetchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableFetchError';
  }
}

async function readBoundedResponseBuffer(
  response: Response,
  maxBytes: number,
  controller: AbortController,
): Promise<Buffer> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel().catch(() => {});
      throw new NonRetryableFetchError(
        `Response exceeded max allowed size (${declared} > ${maxBytes} bytes)`,
      );
    }
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          controller.abort();
          await reader.cancel().catch(() => {});
          throw new NonRetryableFetchError(
            `Response exceeded max allowed size (>${maxBytes} bytes)`,
          );
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks, totalBytes);
  }

  const buf = Buffer.from(await response.arrayBuffer());
  if (buf.length > maxBytes) {
    throw new NonRetryableFetchError(
      `Response exceeded max allowed size (${buf.length} > ${maxBytes} bytes)`,
    );
  }
  return buf;
}

async function fetchAllowedTextOnce(
  url: string,
  accept: string,
  fetchImpl: typeof fetch,
  deadlineAt?: number,
): Promise<{
  finalUrl: string;
  httpStatus: number;
  contentType: string;
  body: string;
  sha256: string;
  bytes: number;
}> {
  let currentUrl: string;
  try {
    currentUrl = assertAllowedPricingUrl(url).toString();
  } catch (err) {
    throw new NonRetryableFetchError(err instanceof Error ? err.message : String(err));
  }

  for (let hop = 0; hop <= PRICING_AUDIT_LIMITS.maxRedirects; hop++) {
    const remainingMs =
      deadlineAt !== undefined ? deadlineAt - Date.now() : PRICING_AUDIT_LIMITS.timeoutMs;
    if (remainingMs <= 0) {
      throw new NonRetryableFetchError('Audit deadline exceeded');
    }
    const hopTimeoutMs = Math.min(PRICING_AUDIT_LIMITS.timeoutMs, remainingMs);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), hopTimeoutMs);
    try {
      const response = await fetchImpl(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Accept: accept,
          'User-Agent': 'OpenGen-Pricing-Audit/1.0 (+https://opengen.dev)',
        },
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          throw new NonRetryableFetchError(
            `HTTP ${response.status} redirect without Location header`,
          );
        }
        const nextUrl = new URL(location, currentUrl).toString();
        try {
          currentUrl = assertAllowedPricingUrl(nextUrl).toString();
        } catch (err) {
          throw new NonRetryableFetchError(err instanceof Error ? err.message : String(err));
        }
        continue;
      }
      const buf = await readBoundedResponseBuffer(
        response,
        PRICING_AUDIT_LIMITS.maxResponseBytes,
        controller,
      );
      const body = buf.toString('utf8');
      const hash = createHash('sha256').update(buf).digest('hex');
      return {
        finalUrl: currentUrl,
        httpStatus: response.status,
        contentType: response.headers.get('content-type') ?? '',
        body,
        sha256: hash,
        bytes: buf.length,
      };
    } catch (err) {
      if (err instanceof NonRetryableFetchError) throw err;
      if (deadlineAt !== undefined && Date.now() >= deadlineAt) {
        throw new NonRetryableFetchError('Audit deadline exceeded');
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new NonRetryableFetchError(
    `Exceeded maximum redirect hops (${PRICING_AUDIT_LIMITS.maxRedirects}) for ${url}`,
  );
}

async function fetchAllowedText(
  url: string,
  accept: string,
  fetchImpl: typeof fetch,
  deadlineAt?: number,
): Promise<{
  finalUrl: string;
  httpStatus: number;
  contentType: string;
  body: string;
  sha256: string;
  bytes: number;
}> {
  try {
    return await fetchAllowedTextOnce(url, accept, fetchImpl, deadlineAt);
  } catch (err) {
    if (err instanceof NonRetryableFetchError) throw err;
    if (deadlineAt !== undefined && Date.now() >= deadlineAt) {
      throw new NonRetryableFetchError('Audit deadline exceeded');
    }
    // Retry once on transient network errors (e.g. terminated/ECONNRESET on large docs)
    return await fetchAllowedTextOnce(url, accept, fetchImpl, deadlineAt);
  }
}

async function mapConcurrent<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index]!);
    }
  });
  await Promise.all(runners);
  return results;
}

function getRouteProviderId(route: Route, sourceCatalog: Catalog): string {
  const deployment = sourceCatalog.deployments.find((d) => d.id === route.deploymentId);
  return deployment?.providerId ?? route.deploymentId.split('-')[0] ?? 'unknown';
}

function catalogSummaryDollarNumbers(route: Route): number[] {
  const summary = route.publishedPricing?.summary ?? '';
  return parseUsdNumbers(summary);
}

function routeAcknowledgesDeprecation(route: Route): boolean {
  if (route.retirement) return true;
  const text = [
    route.publishedPricing?.summary ?? '',
    ...(route.publishedPricing?.conditions ?? []),
    route.pricingSource.note ?? '',
  ].join(' ');
  return /\bdeprecat/i.test(text);
}

interface TargetRateEntry {
  resolution: string;
  usdMicros: number;
  quality?: string;
  unit?: string;
}

/**
 * Builds the complete set of expected exact catalog rates for a route (or operation),
 * combining fixed admission rates in `route.rates` with any additional exact published
 * quality/tier rates in `publishedPricing.outputRates` (e.g. xAI medium quality).
 */
function collectExpectedExactRates(
  route: Route,
  operation?: Operation,
  overridePublished?: Route['publishedPricing'],
  includeApproximate = false,
): TargetRateEntry[] {
  const out: TargetRateEntry[] = [];
  const seen = new Set<string>();
  const opResolutions = operation
    ? new Set(routeResolutionsForOperation(route, operation).map((res) => normalizeTierKey(res)))
    : null;
  const allowsResolution = (res: string) => {
    if (!opResolutions || opResolutions.size === 0 || !res) return true;
    return opResolutions.has(normalizeTierKey(res));
  };
  const add = (entry: TargetRateEntry) => {
    if (!allowsResolution(entry.resolution)) return;
    const tier = normalizeTierKey(entry.resolution);
    const key = entry.quality ? `${tier}/${entry.quality.toLowerCase()}` : tier;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(entry);
  };

  for (const r of route.rates) {
    if (operation && r.operation && r.operation !== operation) continue;
    add({ resolution: r.resolution, usdMicros: r.usdMicros, unit: r.unit });
  }

  const effectivePublished = overridePublished ?? route.publishedPricing;
  for (const r of effectivePublished?.outputRates ?? []) {
    if (!includeApproximate && r.approximate) continue;
    if (operation && r.operation && r.operation !== operation) continue;
    add({
      resolution: r.resolution,
      usdMicros: r.usdMicros,
      unit: r.unit,
      ...(r.quality ? { quality: r.quality } : {}),
    });
  }

  return out;
}

/**
 * Compares catalog rates against extracted live resolution/quality rates for one route.
 * Reports a `parse-error` finding whenever an expected exact catalog tier is missing from live evidence
 * (unless covered by a documented flat `*` rate), rather than silently skipping it.
 */
function compareResolutionRateMaps(
  route: Route,
  providerId: string,
  sourceUrl: string,
  liveRates: Record<string, number>,
  options?: {
    operation?: Operation;
    ratesToCheck?: ReadonlyArray<TargetRateEntry>;
    /** The difference to allow where the page has one price for all tiers. */
    flatToleranceMicros?: number;
  },
): { checked: number; findings: PricingAuditFinding[] } {
  const findings: PricingAuditFinding[] = [];
  let checked = 0;

  const targetRates: ReadonlyArray<TargetRateEntry> =
    options?.ratesToCheck ?? collectExpectedExactRates(route, options?.operation);

  const seen = new Set<string>();
  for (const rate of targetRates) {
    const tier = normalizeTierKey(rate.resolution);
    const qualityKey = rate.quality ? `${tier}/${rate.quality.toLowerCase()}` : null;
    const dedupeKey = qualityKey ?? tier;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    // When a rate specifies a quality (e.g. `1k/medium`), match that exact quality key, a resolution-independent
    // quality key (`*/medium`), or a flat `*` rate — never silently fall back to an unqualified tier rate.
    const qualityOnlyKey = rate.quality ? `*/${rate.quality.toLowerCase()}` : null;
    const liveKey = [qualityKey ?? tier, qualityOnlyKey, '*'].find(
      (key) => key !== null && liveRates[key] !== undefined,
    );
    const liveMicros = liveKey == null ? undefined : liveRates[liveKey];
    const toleranceMicros =
      liveKey === '' || liveKey === '*' ? options?.flatToleranceMicros : undefined;

    if (liveMicros === undefined) {
      findings.push({
        providerId,
        routeId: route.id,
        modelId: route.modelId,
        ...(options?.operation ? { operation: options.operation } : {}),
        kind: 'parse-error',
        severity: 'error',
        tier: qualityKey ?? (tier || 'flat'),
        catalogValue: formatMicrosUsd(rate.usdMicros),
        liveValue: '(missing)',
        sourceUrl,
        message: `Missing live pricing evidence for expected catalog tier "${qualityKey ?? (tier || 'flat')}".`,
      });
      continue;
    }

    checked += 1;
    if (!approxEqualMicros(rate.usdMicros, liveMicros, toleranceMicros)) {
      findings.push({
        providerId,
        routeId: route.id,
        modelId: route.modelId,
        ...(options?.operation ? { operation: options.operation } : {}),
        kind: 'rate-drift',
        severity: 'drift',
        tier: qualityKey ?? (tier || 'flat'),
        catalogValue: formatMicrosUsd(rate.usdMicros),
        liveValue: formatMicrosUsd(liveMicros),
        sourceUrl,
        message: `Catalog rate ${formatMicrosUsd(rate.usdMicros)} differs from live rate ${formatMicrosUsd(liveMicros)} at tier "${qualityKey ?? (tier || 'flat')}".`,
      });
    }
  }
  return { checked, findings };
}

/**
 * Compares component-keyed token rates (all normalized to USD per 1M tokens) against
 * component-keyed live rates so swapped values across components cannot mask drift.
 */
function compareComponentTokenRates(
  route: Route,
  providerId: string,
  sourceUrl: string,
  expectedComponents: ReadonlyArray<{ component: string; usdPerMillion: number; label: string }>,
  liveComponents: Record<string, number>,
  operation?: Operation,
): { checked: number; findings: PricingAuditFinding[] } {
  const findings: PricingAuditFinding[] = [];
  let checked = 0;

  for (const exp of expectedComponents) {
    const liveVal = liveComponents[exp.component];
    if (liveVal === undefined) {
      findings.push({
        providerId,
        routeId: route.id,
        modelId: route.modelId,
        ...(operation ? { operation } : {}),
        kind: 'parse-error',
        severity: 'error',
        tier: exp.label,
        catalogValue: `$${exp.usdPerMillion}/1M`,
        liveValue: '(missing)',
        sourceUrl,
        message: `Missing live token rate for component "${exp.label}" (${exp.component}).`,
      });
      continue;
    }
    checked += 1;
    if (!approxEqualUsd(exp.usdPerMillion, liveVal)) {
      findings.push({
        providerId,
        routeId: route.id,
        modelId: route.modelId,
        ...(operation ? { operation } : {}),
        kind: 'token-rate-drift',
        severity: 'drift',
        tier: exp.label,
        catalogValue: `$${exp.usdPerMillion}/1M`,
        liveValue: `$${liveVal}/1M`,
        sourceUrl,
        message: `Catalog token rate $${exp.usdPerMillion}/1M for "${exp.label}" differs from live rate $${liveVal}/1M.`,
      });
    }
  }

  return { checked, findings };
}

/**
 * Verifies that every dollar figure expected for a route appears in the live source's parsed USD numbers.
 * Used only when a provider publishes flat unlabeled windows (e.g. BytePlus SSR cell windows).
 */
function verifySummaryNumbersAgainstLive(
  route: Route,
  providerId: string,
  sourceUrl: string,
  liveDollars: readonly number[],
  overrideExpectedDollars?: readonly number[],
  operation?: Operation,
): { checked: number; findings: PricingAuditFinding[] } {
  const findings: PricingAuditFinding[] = [];
  const expected = overrideExpectedDollars ?? catalogSummaryDollarNumbers(route);
  let checked = 0;
  for (const usd of expected) {
    checked += 1;
    const matched = liveDollars.some((live) => approxEqualUsd(usd, live));
    if (!matched) {
      findings.push({
        providerId,
        routeId: route.id,
        modelId: route.modelId,
        ...(operation ? { operation } : {}),
        kind: 'token-rate-drift',
        severity: 'drift',
        catalogValue: `$${usd}`,
        liveValue: liveDollars.length
          ? liveDollars
              .slice(0, 8)
              .map((v) => `$${v}`)
              .join(', ')
          : '(none parsed)',
        sourceUrl,
        message: `Published catalog figure $${usd} was not found in live pricing evidence.`,
      });
    }
  }
  return { checked, findings };
}

/**
 * Compares three things with the prices on a provider's page: what OpenGen would charge for each
 * request, the default prices in the catalog, and the dollar amounts in the text customers read.
 * `alsoListed` holds amounts that text may name although they are not the price of a request.
 */
function comparePricedRequests(
  route: Route,
  providerId: string,
  sourceUrl: string,
  requests: readonly PricedRequest[],
  alsoListed: readonly number[] = [],
): { checked: number; findings: PricingAuditFinding[] } {
  const findings: PricingAuditFinding[] = [];
  const different: PricedRequest[] = [];
  let checked = 0;

  for (const request of requests) {
    const { operation, options, input, usdMicros } = request;
    // A price that differs is not reported again for each combination it is part of.
    const isKnown = different.some(
      (other) =>
        other.operation === operation && other.options.every((option) => options.includes(option)),
    );
    if (isKnown) continue;
    const charge = boundedManagedRouteQuote(route, { modelId: route.modelId, operation, input });
    checked += 1;
    if (charge && approxEqualMicros(charge.estimatedCostMicros, usdMicros)) continue;
    different.push(request);
    const catalogValue = charge ? formatMicrosUsd(charge.estimatedCostMicros) : 'no price';
    const what = [operation, ...options].join(', ');
    findings.push({
      providerId,
      routeId: route.id,
      modelId: route.modelId,
      operation,
      ...(charge
        ? { kind: 'rate-drift', severity: 'drift' }
        : { kind: 'parse-error', severity: 'error' }),
      ...(options.length > 0 ? { tier: options.join(', ') } : {}),
      catalogValue,
      liveValue: formatMicrosUsd(usdMicros),
      sourceUrl,
      message: `OpenGen would charge ${catalogValue} for ${what}. The provider's page adds up to ${formatMicrosUsd(usdMicros)}.`,
    });
  }

  for (const operation of new Set(requests.map((request) => request.operation))) {
    const defaults = requests.filter(
      ({ operation: other, options, input }) =>
        other === operation && (options.length === 0 || input.resolution),
    );
    const rates = compareResolutionRateMaps(
      route,
      providerId,
      sourceUrl,
      Object.fromEntries(
        defaults.map(({ input, usdMicros }) => [
          normalizeTierKey(input.resolution ?? ''),
          usdMicros,
        ]),
      ),
      { operation },
    );
    checked += rates.checked;
    for (const finding of rates.findings) {
      const isKnown = findings.some(
        ({ catalogValue, liveValue }) =>
          catalogValue === finding.catalogValue && liveValue === finding.liveValue,
      );
      if (!isKnown) findings.push(finding);
    }
  }

  if (findings.length === 0) {
    const listed = requests.flatMap(({ operation, options, usdMicros }) => {
      const base = requests.find((other) => other.operation === operation && !other.options.length);
      const extra = base && options.length > 0 ? [usdMicros - base.usdMicros] : [];
      return [usdMicros, ...extra].map((micros) => micros / 1_000_000);
    });
    const text = verifySummaryNumbersAgainstLive(route, providerId, sourceUrl, [
      ...new Set([...alsoListed, ...listed]),
    ]);
    checked += text.checked;
    findings.push(...text.findings);
  }
  return { checked, findings };
}

function isVideoInputTokenComponent(component: string): boolean {
  return component === 'video:with-video' || component.endsWith(':with-video');
}

function isImageInputTokenComponent(component: string): boolean {
  return component === 'image_input' || component === 'cached_image_input';
}

function isTokenComponentResolutionSupported(
  supportedResolutions: ReadonlySet<string>,
  component: string,
): boolean {
  const videoTierMatch = component.match(/^video:(480p|720p|1080p|4k):/);
  if (videoTierMatch?.[1] && supportedResolutions.size > 0) {
    return supportedResolutions.has(videoTierMatch[1]);
  }
  return true;
}

function selectTokenComponentsForEndpoint(
  route: Route,
  operation: Operation | undefined,
  expectedComponents: ReadonlyArray<{ component: string; usdPerMillion: number; label: string }>,
  liveComponents: Record<string, number>,
  hasOperationOverride: boolean,
): Array<{ component: string; usdPerMillion: number; label: string }> {
  if (hasOperationOverride || !operation) return [...expectedComponents];
  const hasVideoInputOp = route.operations.some(
    (op) => op === 'reference-to-video' || op === 'video-edit' || op === 'video-extend',
  );
  const hasImageEditOp = route.operations.includes('image-edit');
  const epResolutions = new Set(
    routeResolutionsForOperation(route, operation).map((res) => normalizeTierKey(res)),
  );
  return expectedComponents.filter((ec) => {
    // Only defer video-input surcharge components on non-video-input ops when absent from that op's endpoint
    if (
      isVideoInputTokenComponent(ec.component) &&
      (operation === 'text-to-video' || operation === 'image-to-video') &&
      hasVideoInputOp &&
      liveComponents[ec.component] === undefined &&
      liveComponents['video_with_input'] === undefined
    ) {
      return false;
    }
    // Only defer image-input components on text-to-image when absent from that op's endpoint and image-edit exists
    if (
      isImageInputTokenComponent(ec.component) &&
      operation === 'text-to-image' &&
      hasImageEditOp &&
      liveComponents[ec.component] === undefined
    ) {
      return false;
    }
    // Skip resolution-specific video token components outside this operation's supported resolutions
    return isTokenComponentResolutionSupported(epResolutions, ec.component);
  });
}

function falEndpointUrlsForRoute(route: Route): Array<{ operation?: Operation; url: string }> {
  const urls: Array<{ operation?: Operation; url: string }> = [];
  if (route.upstreamEndpoints && Object.keys(route.upstreamEndpoints).length > 0) {
    for (const [op, upstream] of Object.entries(route.upstreamEndpoints)) {
      if (!upstream) continue;
      urls.push({ operation: op as Operation, url: `https://fal.ai/models/${upstream}` });
    }
  }
  if (urls.length === 0) {
    const fallback = route.publishedPricing?.source.url.startsWith('https://fal.ai/models/')
      ? route.publishedPricing.source.url
      : route.pricingSource.url.startsWith('https://fal.ai/models/')
        ? route.pricingSource.url
        : `https://fal.ai/models/${route.upstreamModelId}`;
    urls.push({ url: fallback });
  }
  return urls;
}

/** Endpoints that the fal adapter names itself, for a draft or for several images of one object. */
const FAL_ADAPTER_ENDPOINTS: Readonly<Record<string, string>> = {
  'fal-undisclosed/bytedance-seedance-2.5': 'bytedance/seedance-2.5/draft/complete',
  'fal-undisclosed/kling-kling-4.5-preview': 'kling/v4.5-preview/draft-to-video',
  'fal-undisclosed/tripo-tripo-h3.5': 'tripo3d/h3.5/multiview-to-3d',
  'fal-undisclosed/tripo-tripo-h3.1': 'tripo3d/h3.1/multiview-to-3d',
  'fal-undisclosed/meshy-meshy-7.5': 'meshy/v7.5/multi-image-to-3d',
};

/** The pages where fal announces a removal. `/llms.txt`, which has the price of a world, does not. */
function falNoticeUrlsForRoute(route: Route): string[] {
  const urls = falEndpointUrlsForRoute(route).map(({ url }) => url.replace(/\/llms\.txt$/, ''));
  const own = FAL_ADAPTER_ENDPOINTS[route.id];
  return [...new Set(own ? [...urls, `https://fal.ai/models/${own}`] : urls)];
}

/** Compares the removal date on the fal pages of a route with the one in the catalog. */
function findFalRemovalDate(
  route: Route,
  pages: ReadonlyArray<{ url: string; dates: Array<string | null> }>,
  allPagesRead: boolean,
): PricingAuditFinding | undefined {
  const held = route.retirement;
  const heldFromFal = held?.source.url.startsWith('https://fal.ai/') ?? false;
  const notices = pages.flatMap(({ url, dates }) => dates.map((date) => ({ url, date })));
  const earliest = notices.flatMap(({ date }) => date ?? []).sort()[0];
  // The maker can end a model before fal removes it. The earlier day counts.
  const agrees =
    held !== undefined &&
    earliest !== undefined &&
    (heldFromFal ? earliest === held.removedOn : earliest >= held.removedOn);
  // A date that agrees does not hide a notice on another page of the route that has none.
  const live = agrees ? undefined : earliest;
  const shown = notices.filter(({ date }) => date === (live ?? null)).map(({ url }) => url);
  const endpoints = shown.map((url) => url.replace('https://fal.ai/models/', '')).join(', ');
  const whatToDo =
    'Put the date in packages/contracts/src/lifecycle.ts: in routeRetirements if other providers keep the model, in modelLifecycles if it ends everywhere.';

  let message: string;
  if (live) {
    const catalogHas = held ? `has ${held.removedOn}` : 'has no date for it';
    message = `fal's removal date for ${endpoints} is ${live}. The catalog ${catalogHas}. ${whatToDo}`;
  } else if (shown.length > 0) {
    message = `fal shows a notice for ${endpoints}, and this check found no removal date in it. Read the notice. ${whatToDo}`;
  } else {
    if (agrees || !held || !heldFromFal || !allPagesRead) return undefined;
    message = `The catalog says that fal removes this route on ${held.removedOn}. fal's pages show no date any more. Read them, and correct packages/contracts/src/lifecycle.ts (routeRetirements or modelLifecycles).`;
  }
  return {
    providerId: 'fal',
    routeId: route.id,
    modelId: route.modelId,
    kind: 'removal-date',
    severity: 'drift',
    catalogValue: held?.removedOn ?? 'no date',
    liveValue: live ?? (shown.length > 0 ? 'a notice without a date' : 'no date'),
    sourceUrl: shown[0] ?? pages[0]!.url,
    message,
  };
}

function replicateModelUrlsForRoute(route: Route): Array<{ operation?: Operation; url: string }> {
  const urls: Array<{ operation?: Operation; url: string }> = [];
  if (route.upstreamEndpoints && Object.keys(route.upstreamEndpoints).length > 0) {
    for (const [op, upstream] of Object.entries(route.upstreamEndpoints)) {
      if (!upstream) continue;
      urls.push({ operation: op as Operation, url: `https://replicate.com/${upstream}` });
    }
  }
  if (urls.length === 0) {
    urls.push({ url: `https://replicate.com/${route.upstreamModelId}` });
  }
  return urls;
}

function parseCatalogVideoInputRates(
  route: Route,
  expectedStandardRates: ReadonlyArray<TargetRateEntry>,
  effectivePublished?: Route['publishedPricing'],
): Record<string, number> {
  const pub = effectivePublished ?? route.publishedPricing;
  const out: Record<string, number> = {};
  const texts = [...(pub?.conditions ?? []), pub?.summary ?? ''];

  // 1. Explicit resolution-tagged clauses (e.g. "separate video-input category: $0.4304 / output second at 480p, $0.9676 at 720p, and $4.60 at 4K",
  //    or "With video input (reference_videos), output-second rates are $0.10 at 480p, $0.22 at 720p, $0.55 at 1080p and $1.25 at 4K.")
  for (const text of texts) {
    const match = text.match(
      /(?:separate\s+video[- ]input\s+category|with\s+(?:reference\s+)?video\s+input)(?:[^.\n]|\.\d)*/i,
    );
    if (!match?.[0]) continue;
    const videoSection = match[0];
    for (const m of videoSection.matchAll(
      /\$(\d+(?:\.\d+)?)\s*(?:\/\s*(?:output\s+)?second\s+)?at\s+(360p|480p|720p|768p|1080p|1440p|2160p|2k|4k)\b/gi,
    )) {
      const usd = Number(m[1]);
      const tier = normalizeTierKey(m[2]!);
      if (Number.isFinite(usd) && usd > 0 && out[tier] === undefined) {
        out[tier] = usdToMicros(usd);
      }
    }
  }
  if (Object.keys(out).length > 0) return out;

  // 2. Ordered slash-delimited clauses matching expected standard resolution order or summary tier list
  //    (e.g. "(with video input: $0.094 / $0.141)" paired with ['720p', '1080p'],
  //    or "With video input: $0.094 / $0.141 / $0.329" paired with ['720p', '1080p', '4k'])
  const standardTiers = Array.from(
    new Set(
      expectedStandardRates.map((r) => normalizeTierKey(r.resolution)).filter((t) => Boolean(t)),
    ),
  );
  const summaryWithoutVideo =
    (pub?.summary ?? '').split(/with\s+(?:reference\s+)?video\s+input/i)[0] ?? '';
  const summaryTiers = Array.from(
    new Set(
      [...summaryWithoutVideo.matchAll(/\b(360p|480p|720p|768p|1080p|1440p|2160p|2k|4k)\b/gi)].map(
        (m) => normalizeTierKey(m[1]!),
      ),
    ),
  );

  for (const text of texts) {
    const m = text.match(
      /with\s+(?:reference\s+)?video\s+input[^.$)]*?(?:\$\d+(?:\.\d+)?(?:\s*\/\s*\$\d+(?:\.\d+)?)+)/i,
    );
    if (!m?.[0]) continue;
    const nums = parseUsdNumbers(m[0]);
    const tierOrder =
      nums.length === standardTiers.length
        ? standardTiers
        : nums.length === summaryTiers.length
          ? summaryTiers
          : null;
    if (tierOrder) {
      for (let i = 0; i < nums.length; i++) {
        const usd = nums[i]!;
        if (Number.isFinite(usd) && usd > 0) {
          out[tierOrder[i]!] = usdToMicros(usd);
        }
      }
      return out;
    }
  }

  // 3. Single-resolution combined video-input rate (e.g. Kling 4.0 Flash: "With video input: $0.063 / second")
  if (standardTiers.length === 1) {
    for (const text of texts) {
      const m = text.match(
        /with\s+(?:reference\s+)?video\s+input\s*:\s*\$(\d+(?:\.\d+)?)\s*(?:\/\s*s(?:ec(?:ond)?)?|per\s+second)/i,
      );
      if (m?.[1]) {
        const usd = Number(m[1]);
        if (Number.isFinite(usd) && usd > 0) {
          out[standardTiers[0]!] = usdToMicros(usd);
          return out;
        }
      }
    }
  }

  return out;
}

function parseBytePlusVideoExpectedComponents(
  summary: string,
  upstreamModelId: string,
): Array<{ component: string; usdPerMillion: number; label: string }> {
  const out: Array<{ component: string; usdPerMillion: number; label: string }> = [];
  if (upstreamModelId.startsWith('seedance-1-0-')) {
    const m = summary.match(/\$(\d+(?:\.\d+)?)\s+per\s+million\s+video\s+tokens/i);
    if (m?.[1]) {
      const usd = Number(m[1]);
      if (Number.isFinite(usd) && usd > 0) {
        out.push({ component: 'video_token', usdPerMillion: usd, label: 'online video tokens' });
      }
    }
    return out;
  }

  const withoutPart = summary.split(/with\s+video\s+input/i)[0] ?? summary;
  for (const m of withoutPart.matchAll(
    /\$(\d+(?:\.\d+)?)(?:\s+per\s+million\s+tokens)?\s+at\s+((?:480p|720p|1080p|4k)(?:\s*(?:\/|and)\s*(?:480p|720p|1080p|4k))*)/gi,
  )) {
    const usd = Number(m[1]);
    if (!Number.isFinite(usd) || usd <= 0) continue;
    const tiers = (m[2] ?? '')
      .split(/\s*(?:\/|and)\s*/i)
      .map((t) => normalizeTierKey(t))
      .filter((t) => /^(480p|720p|1080p|4k)$/.test(t));
    for (const t of tiers) {
      out.push({
        component: `video:${t}:no-video`,
        usdPerMillion: usd,
        label: `${t} (no video input)`,
      });
    }
  }

  const withPartMatch = summary.match(/with\s+video\s+input(?:(?!\.(?:\s|$))[^\n])*/i);
  const inlineWithMatch = summary.match(/\$(\d+(?:\.\d+)?)\s+with\s+video\s+input/i);
  if (inlineWithMatch?.[1]) {
    const usd = Number(inlineWithMatch[1]);
    if (Number.isFinite(usd) && usd > 0) {
      const baseRes = out
        .map((e) => e.component.match(/^video:([^:]+):no-video$/)?.[1])
        .filter((r): r is string => Boolean(r));
      for (const t of baseRes) {
        out.push({
          component: `video:${t}:with-video`,
          usdPerMillion: usd,
          label: `${t} (with video input)`,
        });
      }
    }
  } else if (withPartMatch?.[0]) {
    const nums = parseUsdNumbers(withPartMatch[0]);
    if (nums.length === 3) {
      const has480NoVideo = out.some((entry) => entry.component === 'video:480p:no-video');
      const groups: ReadonlyArray<readonly string[]> = has480NoVideo
        ? [['480p', '720p'], ['1080p'], ['4k']]
        : [['720p'], ['1080p'], ['4k']];
      for (let i = 0; i < 3; i++) {
        const usd = nums[i]!;
        for (const t of groups[i]!) {
          out.push({
            component: `video:${t}:with-video`,
            usdPerMillion: usd,
            label: `${t} (with video input)`,
          });
        }
      }
    }
  }

  return out;
}

function isAtlasCloudUnitCompatibleWithCatalog(
  atlasUnit: AtlasCloudNormalizedUnit | undefined,
  catalogUnit: string,
): boolean {
  if (!atlasUnit || atlasUnit === 'unknown' || atlasUnit === 'unsupported') return false;
  if (catalogUnit === 'output-second') return atlasUnit === 'output-second';
  if (catalogUnit === 'image') return atlasUnit === 'image' || atlasUnit === 'request';
  if (catalogUnit === 'megapixel') return atlasUnit === 'megapixel';
  if (catalogUnit === 'character-1k') return atlasUnit === 'character-1k';
  return false;
}

function isPikaUnitCompatibleWithCatalog(
  pikaUnit: PikaNormalizedUnit | undefined,
  catalogUnit: string,
): boolean {
  if (!pikaUnit) return false;
  if (catalogUnit === 'output-second' || catalogUnit === 'session-second')
    return pikaUnit === 'output-second';
  if (catalogUnit === 'image' || catalogUnit === 'model')
    return pikaUnit === 'image' || pikaUnit === 'request';
  if (catalogUnit === 'character-1k') return pikaUnit === 'character-1k';
  return false;
}

function isReplicateVideoInputCriteria(criteria: Record<string, string>, variant: string): boolean {
  const negativeRe =
    /(?:non[-_ ]?video|no[-_ ]?video|without[-_ ]?video|^(?:false|no|0|none|standard|default|text)$)/i;
  if (variant) {
    if (negativeRe.test(variant)) return false;
    if (/(?:video_in|with[-_ ]?video|video[-_ ]?input|ref(?:erence)?[-_ ]?video)/i.test(variant)) {
      return true;
    }
  }
  for (const [key, val] of Object.entries(criteria)) {
    if (!/video/i.test(key)) continue;
    if (negativeRe.test(val)) return false;
    if (
      /^(?:true|yes|1|with|video_in)$/i.test(val) ||
      /(?:with[-_ ]?video|video[-_ ]?in)/i.test(val)
    ) {
      return true;
    }
  }
  return false;
}

function isReplicateFlatMetricCompatible(
  expectedRates: ReadonlyArray<TargetRateEntry>,
  flatMetric: string | null,
): boolean {
  if (expectedRates.length === 0) return false;
  const m = (flatMetric ?? '').trim().toLowerCase();
  if (!m || /input|token/.test(m)) return false;
  const units = new Set(expectedRates.map((r) => r.unit));
  for (const unit of units) {
    if (unit === 'output-second' || unit === 'session-second') {
      if (!/(?:second|duration)/.test(m) || /(?:image|megapixel|char|token)/.test(m)) return false;
    } else if (unit === 'image' || unit === 'model') {
      if (
        !/(?:image|output_count|prediction|request|generation|run|unspecified|model|mesh)/.test(
          m,
        ) ||
        /(?:second|duration|minute|megapixel|char|token)/.test(m)
      ) {
        return false;
      }
    } else if (unit === 'megapixel') {
      if (!/megapixel/.test(m)) return false;
    } else if (unit === 'character-1k') {
      if (!/char/.test(m)) return false;
    } else {
      return false;
    }
  }
  return true;
}

function resolveFalFlatRateMicros(
  expectedRates: ReadonlyArray<TargetRateEntry>,
  unitPriceUsd: number | null,
  billingUnit: string | null,
  pricingInfoOverride: string | null,
): number | null {
  if (
    expectedRates.length === 0 ||
    unitPriceUsd === null ||
    !Number.isFinite(unitPriceUsd) ||
    unitPriceUsd <= 0
  ) {
    return null;
  }
  const bu = (billingUnit ?? '').trim().toLowerCase();
  const override = pricingInfoOverride ?? '';
  const units = new Set(expectedRates.map((r) => r.unit));
  if (units.size !== 1) return null;
  const [unit] = units;

  if (unit === 'image') {
    const buOk = /^(?:images?|generations?|requests?|outputs?)$/.test(bu);
    const overrideOk =
      !bu &&
      /(?:per\s+(?:output\s+)?image\b|\/\s*image\b)/i.test(override) &&
      !/(?:per\s+(?:second|minute|megapixel|1,?000\s*char|token)|\/\s*(?:s(?:ec)?|min|mp)\b)/i.test(
        override,
      );
    return buOk || overrideOk ? usdToMicros(unitPriceUsd) : null;
  }

  if (unit === 'megapixel') {
    const buOk = /^megapixels?$/.test(bu);
    const overrideOk = !bu && /(?:per\s+megapixel|\/\s*mp\b)/i.test(override);
    return buOk || overrideOk ? usdToMicros(unitPriceUsd) : null;
  }

  if (unit === 'model') {
    // Only for pages without a price sentence. fal's "units" and "credits" are not models: one
    // Hunyuan 3D 3.6 model is 65 units of $0.02.
    return /^(?:models?|meshes?|generations?|requests?|outputs?)$/.test(bu)
      ? usdToMicros(unitPriceUsd)
      : null;
  }

  if (unit === 'output-second' || unit === 'session-second') {
    const isPerMinute =
      /^minutes?$/.test(bu) ||
      (!bu && /(?:per\s+(?:output\s+)?minute|\/\s*min(?:ute)?\b)/i.test(override));
    if (isPerMinute) return usdToMicros(unitPriceUsd / 60);
    const isPerSecond =
      /^(?:(?:video|audio|output)\s+)?seconds?$/.test(bu) ||
      (!bu &&
        /(?:per\s+(?:output\s+|generated\s+)?second|\/\s*s(?:ec(?:ond)?)?\b)/i.test(override));
    return isPerSecond ? usdToMicros(unitPriceUsd) : null;
  }

  if (unit === 'character-1k') {
    if (
      /1,?000\s*char|1k\s*char|thousand\s*char/i.test(bu) ||
      (!bu && /per\s+1,?000\s+char/i.test(override))
    ) {
      return usdToMicros(unitPriceUsd);
    }
    if (/^(?:1,?000,?000|1m|million)\s*char/i.test(bu)) {
      return usdToMicros(unitPriceUsd / 1_000);
    }
    return null;
  }

  return null;
}

/**
 * Runs a complete live primary-source pricing audit across the OpenGen catalog
 * (or a filtered subset of providers), returning structured findings and SHA-256 evidence.
 */
export async function auditCatalogPricing(
  options: PricingAuditOptions = {},
): Promise<PricingAuditReport> {
  const sourceCatalog = options.catalog ?? defaultCatalog;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const checkedAt = (options.now ? options.now() : new Date()).toISOString().slice(0, 10);
  const concurrency = options.concurrency ?? PRICING_AUDIT_LIMITS.concurrency;
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error(
      `Invalid pricing audit concurrency "${String(options.concurrency)}" (must be an integer >= 1).`,
    );
  }
  const deadlineMs = options.deadlineMs ?? PRICING_AUDIT_LIMITS.defaultDeadlineMs;
  if (!Number.isFinite(deadlineMs) || deadlineMs <= 0) {
    throw new Error(
      `Invalid pricing audit deadlineMs "${String(options.deadlineMs)}" (must be a positive number).`,
    );
  }
  const deadlineAt = Date.now() + deadlineMs;
  const providerFilter = options.providers?.length
    ? new Set(options.providers.map((p) => p.toLowerCase()))
    : null;

  if (providerFilter) {
    const knownProviders = new Set(sourceCatalog.providers.map((p) => p.id.toLowerCase()));
    const unknown = Array.from(providerFilter).filter((p) => !knownProviders.has(p));
    if (unknown.length > 0) {
      throw new Error(
        `Unknown provider filter(s): ${unknown.join(', ')}. Supported providers: ${Array.from(knownProviders).sort().join(', ')}.`,
      );
    }
  }

  const targetRoutes = sourceCatalog.routes.filter((route) => {
    if (route.status === 'retired') return false;
    const providerId = getRouteProviderId(route, sourceCatalog);
    return !providerFilter || providerFilter.has(providerId);
  });

  const activeProviders = Array.from(
    new Set(targetRoutes.map((route) => getRouteProviderId(route, sourceCatalog))),
  ).sort();

  const sources: FetchedPricingSource[] = [];
  const sourceBodies = new Map<string, { httpStatus: number; body: string; error?: string }>();

  const fetchOne = async (providerId: string, url: string, accept: string) => {
    if (sourceBodies.has(url)) return;
    if (Date.now() >= deadlineAt) {
      const message = 'Audit deadline exceeded';
      sources.push({
        providerId,
        url,
        finalUrl: url,
        httpStatus: 0,
        contentType: '',
        sha256: '',
        bytes: 0,
        error: message,
      });
      sourceBodies.set(url, { httpStatus: 0, body: '', error: message });
      return;
    }
    try {
      const res = await fetchAllowedText(url, accept, fetchImpl, deadlineAt);
      sources.push({
        providerId,
        url,
        finalUrl: res.finalUrl,
        httpStatus: res.httpStatus,
        contentType: res.contentType,
        sha256: res.sha256,
        bytes: res.bytes,
        ...(res.httpStatus >= 400 ? { error: `HTTP ${res.httpStatus}` } : {}),
      });
      sourceBodies.set(url, {
        httpStatus: res.httpStatus,
        body: res.body,
        ...(res.httpStatus >= 400 ? { error: `HTTP ${res.httpStatus}` } : {}),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      sources.push({
        providerId,
        url,
        finalUrl: url,
        httpStatus: 0,
        contentType: '',
        sha256: '',
        bytes: 0,
        error: message,
      });
      sourceBodies.set(url, { httpStatus: 0, body: '', error: message });
    }
  };

  // Build deduplicated fetch list across all active providers.
  const fetchTasks: Array<{ providerId: string; url: string; accept: string }> = [];
  const queued = new Set<string>();
  const enqueue = (providerId: string, url: string, accept: string) => {
    if (queued.has(url)) return;
    queued.add(url);
    fetchTasks.push({ providerId, url, accept });
  };

  const CENTRAL: Record<string, Array<{ url: string; accept: string }>> = {
    alibaba: [
      {
        url: 'https://www.alibabacloud.com/help/en/model-studio/model-pricing.md',
        accept: 'text/markdown, text/plain;q=0.9',
      },
    ],
    bfl: [{ url: 'https://bfl.ai/pricing', accept: 'text/html,application/xhtml+xml' }],
    byteplus: [
      {
        url: 'https://docs.byteplus.com/en/docs/modelark/model-pricing',
        accept: 'text/html,application/xhtml+xml,application/json,text/markdown;q=0.9,*/*;q=0.8',
      },
      {
        url: 'https://docs.byteplus.com/en/docs/byteplusvoice/TTS_Billing',
        accept: 'text/html,application/xhtml+xml,text/markdown;q=0.9,*/*;q=0.8',
      },
    ],
    elevenlabs: [
      { url: 'https://elevenlabs.io/pricing/api', accept: 'text/html,application/xhtml+xml' },
    ],
    google: [
      {
        url: 'https://aistudio.google.com/docs/pricing',
        accept: 'text/markdown, text/html;q=0.9',
      },
    ],
    kling: [
      {
        url: 'https://kling.ai/document-api/pricing/base/video.md',
        accept: 'text/markdown, text/plain;q=0.9',
      },
      {
        url: 'https://kling.ai/document-api/pricing/base/image.md',
        accept: 'text/markdown, text/plain;q=0.9',
      },
    ],
    meta: [
      {
        url: 'https://dev.meta.ai/docs/pricing-rate-limits.md',
        accept: 'text/markdown, text/plain;q=0.9',
      },
    ],
    minimax: [
      {
        url: 'https://platform.minimax.io/docs/pricing/overview.md',
        accept: 'text/markdown, text/plain;q=0.9',
      },
    ],
    openai: [
      {
        url: 'https://developers.openai.com/api/docs/pricing',
        accept: 'text/markdown, text/html;q=0.9',
      },
      {
        url: 'https://developers.openai.com/api/docs/models/gpt-image-2',
        accept: 'text/markdown, text/html;q=0.9',
      },
      {
        url: 'https://developers.openai.com/api/docs/models/gpt-image-2.5-flare',
        accept: 'text/markdown, text/html;q=0.9',
      },
      {
        url: 'https://developers.openai.com/api/docs/models/gpt-image-2.5-sunburst',
        accept: 'text/markdown, text/html;q=0.9',
      },
      {
        url: 'https://developers.openai.com/api/docs/models/gpt-image-2.6-flare',
        accept: 'text/markdown, text/html;q=0.9',
      },
      {
        url: 'https://developers.openai.com/api/docs/models/gpt-image-2.6-sunburst',
        accept: 'text/markdown, text/html;q=0.9',
      },
    ],
    atlascloud: [
      {
        url: 'https://www.atlascloud.ai/pricing/models',
        accept: 'text/html,application/xhtml+xml',
      },
    ],
    pika: [{ url: 'https://api.dev.pika.art/catalog/apis', accept: 'application/json' }],
    runway: [
      {
        url: 'https://docs.dev.runwayml.com/guides/pricing/',
        accept: 'text/markdown, text/html;q=0.9',
      },
    ],
    xai: [
      { url: 'https://docs.x.ai/developers/pricing', accept: 'text/html,application/xhtml+xml' },
    ],
  };

  for (const providerId of activeProviders) {
    if (providerId === 'kling') {
      const hasKlingVideo = targetRoutes.some(
        (r) =>
          getRouteProviderId(r, sourceCatalog) === 'kling' && r.modelId !== 'kling/kling-image-4.0',
      );
      const hasKlingImage = targetRoutes.some(
        (r) =>
          getRouteProviderId(r, sourceCatalog) === 'kling' && r.modelId === 'kling/kling-image-4.0',
      );
      if (hasKlingVideo) {
        enqueue(
          'kling',
          'https://kling.ai/document-api/pricing/base/video.md',
          'text/markdown, text/plain;q=0.9',
        );
      }
      if (hasKlingImage) {
        enqueue(
          'kling',
          'https://kling.ai/document-api/pricing/base/image.md',
          'text/markdown, text/plain;q=0.9',
        );
      }
      continue;
    }
    if (providerId === 'byteplus') {
      const hasModelArk = targetRoutes.some(
        (r) =>
          getRouteProviderId(r, sourceCatalog) === 'byteplus' &&
          !r.deploymentId.startsWith('byteplus-voice-'),
      );
      const hasVoice = targetRoutes.some(
        (r) =>
          getRouteProviderId(r, sourceCatalog) === 'byteplus' &&
          r.deploymentId.startsWith('byteplus-voice-'),
      );
      if (hasModelArk) {
        enqueue(
          'byteplus',
          'https://docs.byteplus.com/en/docs/modelark/model-pricing',
          'text/html,application/xhtml+xml,application/json,text/markdown;q=0.9,*/*;q=0.8',
        );
      }
      if (hasVoice) {
        enqueue(
          'byteplus',
          'https://docs.byteplus.com/en/docs/byteplusvoice/TTS_Billing',
          'text/html,application/xhtml+xml,text/markdown;q=0.9,*/*;q=0.8',
        );
      }
      continue;
    }
    for (const item of CENTRAL[providerId] ?? []) {
      enqueue(providerId, item.url, item.accept);
    }
  }
  for (const route of targetRoutes) {
    const providerId = getRouteProviderId(route, sourceCatalog);
    if (providerId === 'fal') {
      const priceUrls = falEndpointUrlsForRoute(route).map(({ url }) => url);
      for (const url of [...priceUrls, ...falNoticeUrlsForRoute(route)]) {
        enqueue('fal', url, 'text/html,application/xhtml+xml');
      }
    } else if (providerId === 'replicate') {
      for (const ep of replicateModelUrlsForRoute(route)) {
        enqueue('replicate', ep.url, 'text/html,application/xhtml+xml');
      }
    } else if (providerId === 'opengen') {
      const maker = codeVideoWriters.find((writer) => writer.id === route.modelId)?.source;
      for (const url of [route.pricingSource.url, ...(maker ? [maker] : [])]) {
        enqueue('opengen', url, 'text/markdown, text/html;q=0.9');
      }
    }
  }

  await mapConcurrent(fetchTasks, concurrency, (t) => fetchOne(t.providerId, t.url, t.accept));

  // Parse centralized documents once
  const alibabaDoc = sourceBodies.get(
    'https://www.alibabacloud.com/help/en/model-studio/model-pricing.md',
  );
  const alibabaParsed =
    alibabaDoc && !alibabaDoc.error ? extractAlibabaPricing(alibabaDoc.body) : null;

  const atlasCloudDoc = sourceBodies.get('https://www.atlascloud.ai/pricing/models');
  let atlasCloudParsed: Map<string, AtlasCloudExtractedModel> | null = null;
  let atlasCloudParseError: string | null = null;
  if (atlasCloudDoc && !atlasCloudDoc.error) {
    try {
      atlasCloudParsed = extractAtlasCloudCatalogPricing(atlasCloudDoc.body);
    } catch (err) {
      atlasCloudParsed = null;
      atlasCloudParseError =
        err instanceof Error ? err.message : 'Unexpected Atlas Cloud pricing parse error.';
    }
  }

  const bflDoc = sourceBodies.get('https://bfl.ai/pricing');
  const bflParsed = bflDoc && !bflDoc.error ? extractBflPricing(bflDoc.body) : null;

  const byteplusDoc = sourceBodies.get('https://docs.byteplus.com/en/docs/modelark/model-pricing');
  const byteplusParsed =
    byteplusDoc && !byteplusDoc.error ? extractBytePlusPricing(byteplusDoc.body) : null;

  const byteplusVoiceDoc = sourceBodies.get(
    'https://docs.byteplus.com/en/docs/byteplusvoice/TTS_Billing',
  );
  const byteplusVoiceParsed =
    byteplusVoiceDoc && !byteplusVoiceDoc.error
      ? extractBytePlusVoicePricing(byteplusVoiceDoc.body)
      : null;

  const elevenLabsDoc = sourceBodies.get('https://elevenlabs.io/pricing/api');
  const elevenLabsParsed =
    elevenLabsDoc && !elevenLabsDoc.error ? extractElevenLabsPricing(elevenLabsDoc.body) : null;

  const googleDoc = sourceBodies.get('https://aistudio.google.com/docs/pricing');
  const googleParsed = googleDoc && !googleDoc.error ? extractGooglePricing(googleDoc.body) : null;

  const klingVideoDoc = sourceBodies.get('https://kling.ai/document-api/pricing/base/video.md');
  const klingImageDoc = sourceBodies.get('https://kling.ai/document-api/pricing/base/image.md');
  const klingParsed =
    (klingVideoDoc && !klingVideoDoc.error) || (klingImageDoc && !klingImageDoc.error)
      ? extractKlingPricing(
          klingVideoDoc && !klingVideoDoc.error ? klingVideoDoc.body : '',
          klingImageDoc && !klingImageDoc.error ? klingImageDoc.body : '',
        )
      : null;

  const minimaxDoc = sourceBodies.get('https://platform.minimax.io/docs/pricing/overview.md');
  const minimaxParsed =
    minimaxDoc && !minimaxDoc.error ? extractMiniMaxPricing(minimaxDoc.body) : null;

  const metaDoc = sourceBodies.get('https://dev.meta.ai/docs/pricing-rate-limits.md');
  const metaParsed = metaDoc && !metaDoc.error ? extractMetaPricing(metaDoc.body) : null;

  const openaiPricingDoc = sourceBodies.get('https://developers.openai.com/api/docs/pricing');
  const openaiModelPages: Record<string, string> = {};
  const openaiModelPageErrors = new Map<string, string>();
  const OPENAI_MODEL_PAGE_IDS = [
    'gpt-image-2',
    'gpt-image-2.5-flare',
    'gpt-image-2.5-sunburst',
    'gpt-image-2.6-flare',
    'gpt-image-2.6-sunburst',
  ] as const;
  for (const model of OPENAI_MODEL_PAGE_IDS) {
    const modelUrl = `https://developers.openai.com/api/docs/models/${model}`;
    const d = sourceBodies.get(modelUrl);
    if (d && !d.error) {
      openaiModelPages[model] = d.body;
    } else if (d?.error) {
      openaiModelPageErrors.set(model, d.error);
    }
  }
  const openaiParsed =
    openaiPricingDoc && !openaiPricingDoc.error
      ? extractOpenAIPricing(openaiPricingDoc.body, openaiModelPages)
      : null;

  const pikaDoc = sourceBodies.get('https://api.dev.pika.art/catalog/apis');
  let pikaParsed: Map<string, PikaExtractedModel> | null = null;
  if (pikaDoc && !pikaDoc.error) {
    try {
      pikaParsed = extractPikaCatalogPricing(JSON.parse(pikaDoc.body));
    } catch {
      pikaParsed = null;
    }
  }

  const runwayDoc = sourceBodies.get('https://docs.dev.runwayml.com/guides/pricing/');
  const runwayParsed = runwayDoc && !runwayDoc.error ? extractRunwayPricing(runwayDoc.body) : null;

  const xaiDoc = sourceBodies.get('https://docs.x.ai/developers/pricing');
  const xaiParsed = xaiDoc && !xaiDoc.error ? extractXaiPricing(xaiDoc.body) : null;
  const xaiInputParsed = xaiDoc && !xaiDoc.error ? extractXaiInputSurcharges(xaiDoc.body) : null;

  // Every fal model page has a list of notices, mostly an empty one. A page without it is an error.
  const falRemovalDates = new Map<string, Array<string | null> | null>();
  for (const route of targetRoutes) {
    if (getRouteProviderId(route, sourceCatalog) !== 'fal') continue;
    for (const url of falNoticeUrlsForRoute(route)) {
      const doc = sourceBodies.get(url);
      if (!doc || doc.error) continue;
      falRemovalDates.set(url, extractFalRemovalDates(doc.body));
    }
  }
  const falShowsNotices = [...falRemovalDates.values()].some((dates) => dates !== null);
  let reportedMissingNotices = false;

  const routeResults: RouteAuditResult[] = [];
  const allFindings: PricingAuditFinding[] = [];

  for (const route of targetRoutes) {
    const providerId = getRouteProviderId(route, sourceCatalog);
    const findings: PricingAuditFinding[] = [];
    const notes: string[] = [];
    const checkedUrls: string[] = [];
    let checkedRates = 0;
    let pricesConfirmedOn: string | null = null;

    const recordError = (
      url: string,
      kind: 'fetch-error' | 'parse-error',
      message: string,
      operation?: Operation,
    ) => {
      findings.push({
        providerId,
        routeId: route.id,
        modelId: route.modelId,
        ...(operation ? { operation } : {}),
        kind,
        severity: 'error',
        sourceUrl: url,
        message,
      });
    };

    /** Compares a page with the catalog. A page that cannot be read or understood is an error. */
    const comparePage = (
      url: string,
      compare: (body: string) => { checked: number; findings: PricingAuditFinding[] },
    ) => {
      checkedUrls.push(url);
      const doc = sourceBodies.get(url);
      if (!doc || doc.error) {
        recordError(url, 'fetch-error', doc?.error ?? `Failed to fetch ${url}`);
        return;
      }
      try {
        const result = compare(doc.body);
        checkedRates += result.checked;
        findings.push(...result.findings);
      } catch (error) {
        recordError(url, 'parse-error', error instanceof Error ? error.message : String(error));
      }
    };

    if (providerId === 'alibaba') {
      const url = 'https://www.alibabacloud.com/help/en/model-studio/model-pricing.md';
      checkedUrls.push(url);
      if (!alibabaParsed) {
        recordError(url, 'fetch-error', alibabaDoc?.error ?? 'Failed to fetch Alibaba pricing');
      } else {
        const scope =
          route.deploymentId === 'alibaba-model-studio-ap-southeast-1' ? 'international' : 'global';
        if (route.upstreamEndpoints && Object.keys(route.upstreamEndpoints).length > 0) {
          // Compare every configured endpoint ID separately (e.g. happyhorse-1.1-t2v / i2v / r2v)
          for (const [op, upstreamId] of Object.entries(route.upstreamEndpoints)) {
            if (!upstreamId) continue;
            const live = alibabaParsed[upstreamId.toLowerCase()]?.[scope];
            if (!live || Object.keys(live).length === 0) {
              recordError(
                url,
                'parse-error',
                `Could not locate ${upstreamId} (${scope}) in Alibaba pricing tables.`,
                op as Operation,
              );
            } else {
              const cmp = compareResolutionRateMaps(route, providerId, url, live, {
                operation: op as Operation,
              });
              checkedRates += cmp.checked;
              findings.push(...cmp.findings);
            }
          }
        } else {
          const live = alibabaParsed[route.upstreamModelId.toLowerCase()]?.[scope];
          if (!live || Object.keys(live).length === 0) {
            recordError(
              url,
              'parse-error',
              `Could not locate ${route.upstreamModelId} (${scope}) in Alibaba pricing tables.`,
            );
          } else {
            const cmp = compareResolutionRateMaps(route, providerId, url, live);
            checkedRates += cmp.checked;
            findings.push(...cmp.findings);
          }
        }
      }
    } else if (providerId === 'bfl') {
      const url = 'https://bfl.ai/pricing';
      checkedUrls.push(url);
      if (!bflParsed) {
        recordError(url, 'fetch-error', bflDoc?.error ?? 'Failed to fetch BFL pricing');
      } else {
        const live = bflParsed[route.modelId];
        if (!live || Object.keys(live).length === 0) {
          recordError(url, 'parse-error', `Could not locate ${route.modelId} on bfl.ai/pricing.`);
        } else {
          const baseRates = collectExpectedExactRates(route, 'text-to-video').length
            ? route.modelId === 'bfl/flux-3-video'
              ? collectExpectedExactRates(route, 'text-to-video')
              : collectExpectedExactRates(route)
            : collectExpectedExactRates(route);
          const cmp = compareResolutionRateMaps(route, providerId, url, live, {
            ratesToCheck: baseRates,
          });
          checkedRates += cmp.checked;
          findings.push(...cmp.findings);
          if (route.modelId === 'bfl/flux-3-video') {
            const extLive = bflParsed['bfl/flux-3-video:video-extend'] ?? {};
            const extRates =
              route.operationCapabilities?.['video-extend']?.publishedPricing?.outputRates ??
              route.publishedPricing?.outputRates?.filter((r) => r.operation === 'video-extend') ??
              [];
            const extCmp = compareResolutionRateMaps(route, providerId, url, extLive, {
              operation: 'video-extend',
              ratesToCheck: extRates,
            });
            checkedRates += extCmp.checked;
            findings.push(...extCmp.findings);

            const editLive = bflParsed['bfl/flux-3-video:video-edit'] ?? {};
            const editRates =
              route.operationCapabilities?.['video-edit']?.publishedPricing?.outputRates ??
              route.publishedPricing?.outputRates?.filter((r) => r.operation === 'video-edit') ??
              [];
            const editCmp = compareResolutionRateMaps(route, providerId, url, editLive, {
              operation: 'video-edit',
              ratesToCheck: editRates,
            });
            checkedRates += editCmp.checked;
            findings.push(...editCmp.findings);
          }
        }
      }
    } else if (providerId === 'byteplus') {
      if (route.deploymentId.startsWith('byteplus-voice-')) {
        const url = 'https://docs.byteplus.com/en/docs/byteplusvoice/TTS_Billing';
        checkedUrls.push(url);
        if (!byteplusVoiceParsed) {
          recordError(
            url,
            'fetch-error',
            byteplusVoiceDoc?.error ?? 'Failed to fetch BytePlus Voice TTS pricing',
          );
        } else if (byteplusVoiceParsed.tts3Per1kCharsMicros === null) {
          recordError(url, 'parse-error', 'Could not parse TTS 3.0 rate from BytePlus Voice docs.');
        } else {
          const cmp = compareResolutionRateMaps(route, providerId, url, {
            '': byteplusVoiceParsed.tts3Per1kCharsMicros,
          });
          checkedRates += cmp.checked;
          findings.push(...cmp.findings);
        }
      } else {
        const url = 'https://docs.byteplus.com/en/docs/modelark/model-pricing';
        checkedUrls.push(url);
        if (!byteplusParsed) {
          recordError(url, 'fetch-error', byteplusDoc?.error ?? 'Failed to fetch BytePlus pricing');
        } else if (route.upstreamModelId === 'dola-seed-audio-1-5-261128') {
          const perMin = byteplusParsed.audioPerMinuteUsd[route.upstreamModelId];
          if (perMin === undefined) {
            recordError(
              url,
              'parse-error',
              `Could not parse per-minute rate for ${route.upstreamModelId} in BytePlus ModelArk pricing.`,
            );
          } else {
            const cmp = compareResolutionRateMaps(route, providerId, url, {
              '': usdToMicros(perMin / 60),
            });
            checkedRates += cmp.checked;
            findings.push(...cmp.findings);
          }
        } else if (route.operations.includes('image-to-3d')) {
          const prices = byteplusParsed.modelPrices3d[route.upstreamModelId.toLowerCase()] ?? [];
          if (prices.length !== 1) {
            recordError(
              url,
              'parse-error',
              `Expected one price for ${route.upstreamModelId} in BytePlus ModelArk pricing, found ${prices.length}.`,
            );
          } else {
            const { usd, usdPer1kTokens } = prices[0]!;
            const cmp = comparePricedRequests(
              route,
              providerId,
              url,
              (['text-to-3d', 'image-to-3d'] as const).map((operation) => ({
                operation,
                options: [],
                input: {},
                usdMicros: usdToMicros(usd),
              })),
              // The text also names the token price, and the three times larger hold for HighPack.
              [...(usdPer1kTokens === null ? [] : [usdPer1kTokens]), usd * 3],
            );
            checkedRates += cmp.checked;
            findings.push(...cmp.findings);
          }
        } else {
          const upstreamId = route.upstreamModelId.toLowerCase();
          const imageLive = byteplusParsed.imageOutputRatesMicros[upstreamId];
          const videoLive = byteplusParsed.videoTokenComponents[upstreamId];
          if (route.rates.length > 0 || imageLive) {
            if (!imageLive || Object.keys(imageLive).length === 0) {
              recordError(
                url,
                'parse-error',
                `Could not locate structured image output rates for ${route.upstreamModelId} in BytePlus ModelArk pricing.`,
              );
            } else {
              const cmp = compareResolutionRateMaps(route, providerId, url, imageLive);
              checkedRates += cmp.checked;
              findings.push(...cmp.findings);
              if (route.operations.includes('image-edit')) {
                const expectedSurcharges = parseCatalogInputSurcharges(
                  route,
                  'image-edit',
                  route.publishedPricing,
                );
                if (expectedSurcharges.inputImageMicros !== null) {
                  const liveInputMicros = byteplusParsed.imageInputSurchargeMicros[upstreamId];
                  if (liveInputMicros === undefined) {
                    findings.push({
                      providerId,
                      routeId: route.id,
                      modelId: route.modelId,
                      operation: 'image-edit',
                      kind: 'parse-error',
                      severity: 'error',
                      tier: 'input-image surcharge',
                      catalogValue: formatMicrosUsd(expectedSurcharges.inputImageMicros),
                      liveValue: '(missing)',
                      sourceUrl: url,
                      message: `Missing live BytePlus input-image surcharge for ${route.upstreamModelId}.`,
                    });
                  } else {
                    checkedRates += 1;
                    if (!approxEqualMicros(expectedSurcharges.inputImageMicros, liveInputMicros)) {
                      findings.push({
                        providerId,
                        routeId: route.id,
                        modelId: route.modelId,
                        operation: 'image-edit',
                        kind: 'rate-drift',
                        severity: 'drift',
                        tier: 'input-image surcharge',
                        catalogValue: formatMicrosUsd(expectedSurcharges.inputImageMicros),
                        liveValue: formatMicrosUsd(liveInputMicros),
                        sourceUrl: url,
                        message: `Catalog input-image surcharge ${formatMicrosUsd(expectedSurcharges.inputImageMicros)} differs from live BytePlus rate ${formatMicrosUsd(liveInputMicros)}.`,
                      });
                    }
                  }
                }
              }
            }
          } else {
            const expectedVideo = parseBytePlusVideoExpectedComponents(
              route.publishedPricing?.summary ?? '',
              upstreamId,
            );
            if (!videoLive || Object.keys(videoLive).length === 0 || expectedVideo.length === 0) {
              recordError(
                url,
                'parse-error',
                `Could not locate structured video token rates for ${route.upstreamModelId} in BytePlus ModelArk pricing.`,
              );
            } else {
              const cmp = compareComponentTokenRates(
                route,
                providerId,
                url,
                expectedVideo,
                videoLive,
              );
              checkedRates += cmp.checked;
              findings.push(...cmp.findings);
            }
          }
        }
      }
    } else if (providerId === 'elevenlabs') {
      const url = 'https://elevenlabs.io/pricing/api';
      checkedUrls.push(url);
      if (!elevenLabsParsed) {
        recordError(
          url,
          'fetch-error',
          elevenLabsDoc?.error ?? 'Failed to fetch ElevenLabs API pricing',
        );
      } else {
        const rateMicros = elevenLabsParsed[route.upstreamModelId];
        if (rateMicros === undefined) {
          recordError(
            url,
            'parse-error',
            `Could not locate ${route.upstreamModelId} rate on elevenlabs.io/pricing/api.`,
          );
        } else {
          const cmp = compareResolutionRateMaps(route, providerId, url, { '': rateMicros });
          checkedRates += cmp.checked;
          findings.push(...cmp.findings);
        }
      }
    } else if (providerId === 'google') {
      const url = 'https://aistudio.google.com/docs/pricing';
      checkedUrls.push(url);
      if (!googleParsed) {
        recordError(url, 'fetch-error', googleDoc?.error ?? 'Failed to fetch Google pricing');
      } else {
        let entry = googleParsed[route.upstreamModelId];
        let effectiveEntry = entry;
        if (entry?.autoRoutesTo && googleParsed[entry.autoRoutesTo]) {
          effectiveEntry = googleParsed[entry.autoRoutesTo];
          notes.push(`Auto-routes to ${entry.autoRoutesTo} on Google API`);
        } else if (
          !entry &&
          route.upstreamModelId === 'gemini-omni-1.1-flash' &&
          /auto-?rout(?:ed|es)\s+to\s+gemini-omni-1\.2-flash/i.test(
            `${route.publishedPricing?.summary ?? ''} ${(route.publishedPricing?.conditions ?? []).join(' ')}`,
          ) &&
          googleParsed['gemini-omni-1.2-flash']
        ) {
          effectiveEntry = googleParsed['gemini-omni-1.2-flash'];
          notes.push(
            'Evaluated against gemini-omni-1.2-flash tariff (Google removed standalone gemini-omni-1.1-flash section after Dec 3, 2026 auto-routing)',
          );
        }

        if (!effectiveEntry) {
          recordError(
            url,
            'parse-error',
            `Could not locate section #${route.upstreamModelId} in Google pricing doc.`,
          );
        } else {
          const expectedComponents = parseCatalogTokenComponentRates(
            route.publishedPricing?.summary ?? '',
          );
          if (expectedComponents.length === 0) {
            recordError(
              url,
              'parse-error',
              `Could not parse expected token components from catalog summary for ${route.id}.`,
            );
          } else {
            const cmp = compareComponentTokenRates(
              route,
              providerId,
              url,
              expectedComponents,
              effectiveEntry.componentRates,
            );
            checkedRates += cmp.checked;
            findings.push(...cmp.findings);
          }
        }
      }
    } else if (providerId === 'kling') {
      const isImage = route.modelId === 'kling/kling-image-4.0';
      const url = isImage
        ? 'https://kling.ai/document-api/pricing/base/image.md'
        : 'https://kling.ai/document-api/pricing/base/video.md';
      const doc = isImage ? klingImageDoc : klingVideoDoc;
      checkedUrls.push(url);
      if (!doc || doc.error || !klingParsed) {
        recordError(url, 'fetch-error', doc?.error ?? 'Failed to fetch Kling pricing');
      } else {
        const live = klingParsed[route.modelId];
        if (!live || Object.keys(live).length === 0) {
          recordError(
            url,
            'parse-error',
            `Could not locate ${route.modelId} in Kling pricing doc.`,
          );
        } else {
          const cmp = compareResolutionRateMaps(route, providerId, url, live);
          checkedRates += cmp.checked;
          findings.push(...cmp.findings);
        }
      }
    } else if (providerId === 'meta') {
      const url = 'https://dev.meta.ai/docs/pricing-rate-limits.md';
      checkedUrls.push(url);
      if (!metaParsed) {
        recordError(url, 'fetch-error', metaDoc?.error ?? 'Failed to fetch Meta pricing');
      } else {
        const live = metaParsed[route.upstreamModelId.toLowerCase()];
        if (!live || Object.keys(live.outputRatesMicros).length === 0) {
          recordError(
            url,
            'parse-error',
            `Could not parse ${route.upstreamModelId} rates from Meta pricing docs.`,
          );
        } else {
          const cmp = compareResolutionRateMaps(route, providerId, url, live.outputRatesMicros);
          checkedRates += cmp.checked;
          findings.push(...cmp.findings);

          const metaTexts = [
            route.publishedPricing?.summary ?? '',
            ...(route.publishedPricing?.conditions ?? []),
          ];
          let expectedInputVideoMicros: number | null = null;
          for (const text of metaTexts) {
            const vm = text.match(/\$(\d+(?:\.\d+)?)\s*(?:per|\/)\s*second\s+of\s+input\s+video/i);
            if (vm?.[1]) {
              const usd = Number(vm[1]);
              if (Number.isFinite(usd) && usd > 0) {
                expectedInputVideoMicros = usdToMicros(usd);
                break;
              }
            }
          }
          if (expectedInputVideoMicros !== null) {
            if (live.inputVideoSecondMicros === undefined) {
              findings.push({
                providerId,
                routeId: route.id,
                modelId: route.modelId,
                kind: 'parse-error',
                severity: 'error',
                tier: 'input-video surcharge',
                catalogValue: formatMicrosUsd(expectedInputVideoMicros),
                liveValue: '(missing)',
                sourceUrl: url,
                message: `Missing live Meta input-video rate for ${route.upstreamModelId}.`,
              });
            } else {
              checkedRates += 1;
              if (!approxEqualMicros(expectedInputVideoMicros, live.inputVideoSecondMicros)) {
                findings.push({
                  providerId,
                  routeId: route.id,
                  modelId: route.modelId,
                  kind: 'rate-drift',
                  severity: 'drift',
                  tier: 'input-video surcharge',
                  catalogValue: `${formatMicrosUsd(expectedInputVideoMicros)}/s`,
                  liveValue: `${formatMicrosUsd(live.inputVideoSecondMicros)}/s`,
                  sourceUrl: url,
                  message: `Meta input-video rate drift for ${route.upstreamModelId}: catalog ${formatMicrosUsd(expectedInputVideoMicros)}/s vs live ${formatMicrosUsd(live.inputVideoSecondMicros)}/s.`,
                });
              }
            }
          }
        }
      }
    } else if (providerId === 'minimax') {
      const url = 'https://platform.minimax.io/docs/pricing/overview.md';
      checkedUrls.push(url);
      if (!minimaxParsed) {
        recordError(url, 'fetch-error', minimaxDoc?.error ?? 'Failed to fetch MiniMax pricing');
      } else if (route.upstreamModelId.startsWith('speech-')) {
        const perM =
          minimaxParsed.speechPerMillionCharsByModel[route.upstreamModelId.toLowerCase()] ??
          (route.upstreamModelId === 'speech-02-hd'
            ? minimaxParsed.speechPerMillionCharsUsd
            : null);
        if (perM === null || perM === undefined) {
          recordError(
            url,
            'parse-error',
            `Could not parse ${route.upstreamModelId} rate from MiniMax docs.`,
          );
        } else {
          const per1kMicros = usdToMicros(perM / 1_000);
          const cmp = compareResolutionRateMaps(route, providerId, url, { '': per1kMicros });
          checkedRates += cmp.checked;
          findings.push(...cmp.findings);
        }
      } else if (route.upstreamModelId.toLowerCase().includes('image')) {
        const liveComponents =
          minimaxParsed.imageTokenComponents[route.upstreamModelId.toLowerCase()] ?? {};
        const expectedComponents = parseCatalogTokenComponentRates(
          route.publishedPricing?.summary ?? '',
        );
        if (Object.keys(liveComponents).length === 0 || expectedComponents.length === 0) {
          recordError(
            url,
            'parse-error',
            `Could not parse ${route.upstreamModelId} component token prices from MiniMax docs.`,
          );
        } else {
          const cmp = compareComponentTokenRates(
            route,
            providerId,
            url,
            expectedComponents,
            liveComponents,
          );
          checkedRates += cmp.checked;
          findings.push(...cmp.findings);
        }
      } else {
        const live = minimaxParsed.videoRates[route.upstreamModelId.toLowerCase()];
        if (!live || Object.keys(live).length === 0) {
          recordError(
            url,
            'parse-error',
            `Could not parse ${route.upstreamModelId} video rates from MiniMax docs.`,
          );
        } else {
          const cmp = compareResolutionRateMaps(route, providerId, url, live);
          checkedRates += cmp.checked;
          findings.push(...cmp.findings);
        }
      }
    } else if (providerId === 'openai') {
      const url = 'https://developers.openai.com/api/docs/pricing';
      checkedUrls.push(url);
      const modelPageUrl = `https://developers.openai.com/api/docs/models/${route.upstreamModelId}`;
      if ((OPENAI_MODEL_PAGE_IDS as readonly string[]).includes(route.upstreamModelId)) {
        checkedUrls.push(modelPageUrl);
        const modelPageErr = openaiModelPageErrors.get(route.upstreamModelId);
        if (modelPageErr) {
          recordError(
            modelPageUrl,
            'fetch-error',
            `Failed to fetch OpenAI model page ${modelPageUrl}: ${modelPageErr}`,
          );
        }
      }

      if (!openaiParsed) {
        recordError(
          url,
          'fetch-error',
          openaiPricingDoc?.error ?? 'Failed to fetch OpenAI pricing',
        );
      } else {
        const live = openaiParsed[route.upstreamModelId];
        if (!live || Object.keys(live.componentRates).length === 0) {
          recordError(
            url,
            'parse-error',
            `Could not parse Standard component pricing for ${route.upstreamModelId} from OpenAI docs.`,
          );
        } else {
          const expectedComponents = parseCatalogTokenComponentRates(
            route.publishedPricing?.summary ?? '',
          );
          if (expectedComponents.length === 0) {
            recordError(
              url,
              'parse-error',
              `Could not parse expected token components from catalog summary for ${route.id}.`,
            );
          } else {
            const cmp = compareComponentTokenRates(
              route,
              providerId,
              url,
              expectedComponents,
              live.componentRates,
            );
            checkedRates += cmp.checked;
            findings.push(...cmp.findings);
          }
          if (live.deprecated) {
            if (routeAcknowledgesDeprecation(route)) {
              notes.push('Upstream Deprecated status acknowledged in catalog conditions');
            } else {
              findings.push({
                providerId,
                routeId: route.id,
                modelId: route.modelId,
                kind: 'deprecation-undocumented',
                severity: 'warning',
                sourceUrl: modelPageUrl,
                message: `OpenAI marks ${route.upstreamModelId} as Deprecated, not yet noted in catalog conditions.`,
              });
            }
          }
        }
      }
    } else if (providerId === 'atlascloud') {
      const url = 'https://www.atlascloud.ai/pricing/models';
      checkedUrls.push(url);
      if (!atlasCloudParsed || atlasCloudParsed.size === 0) {
        const isFetchError = !atlasCloudDoc || Boolean(atlasCloudDoc.error);
        recordError(
          url,
          isFetchError ? 'fetch-error' : 'parse-error',
          atlasCloudParseError ??
            atlasCloudDoc?.error ??
            (isFetchError
              ? 'Failed to fetch Atlas Cloud pricing catalog HTML.'
              : 'Atlas Cloud pricing catalog document yielded zero parsed models.'),
        );
      } else if (route.modelId === 'bytedance/seedance-1.0-pro') {
        const liveMap: Record<string, number> = {};
        for (const res of ['480p', '720p', '1080p'] as const) {
          const t2v = atlasCloudParsed.get(`bytedance/seedance-v1-pro-t2v-${res}`);
          const i2v = atlasCloudParsed.get(`bytedance/seedance-v1-pro-i2v-${res}`);
          if (!t2v || !i2v || t2v.flatPriceMicros === null || i2v.flatPriceMicros === null) {
            recordError(
              url,
              'parse-error',
              `Atlas Cloud catalog missing Seedance 1.0 Pro ${res} t2v/i2v endpoint.`,
            );
          } else {
            liveMap[res] = t2v.flatPriceMicros;
            if (!approxEqualMicros(t2v.flatPriceMicros, i2v.flatPriceMicros)) {
              findings.push({
                providerId,
                routeId: route.id,
                modelId: route.modelId,
                kind: 'rate-drift',
                severity: 'drift',
                tier: `${res} (i2v vs t2v)`,
                catalogValue: formatMicrosUsd(t2v.flatPriceMicros),
                liveValue: formatMicrosUsd(i2v.flatPriceMicros),
                sourceUrl: url,
                message: `Atlas Cloud Seedance 1.0 Pro i2v rate differs from t2v rate at ${res}.`,
              });
            }
          }
        }
        const ratesToCheck = collectExpectedExactRates(route);
        const cmp = compareResolutionRateMaps(route, providerId, url, liveMap, { ratesToCheck });
        checkedRates += cmp.checked;
        findings.push(...cmp.findings);
      } else if (route.modelId.startsWith('openai/gpt-image-') && route.rates.length === 0) {
        const isGpt2 = route.modelId === 'openai/gpt-image-2';
        const isDev = route.deploymentId === 'atlascloud-developer-undisclosed';
        const expectedDiscount = isGpt2 ? (isDev ? 0.5 : 1.0) : 0.65;
        const expectedImageOutputPer1MUsd = isGpt2 ? (isDev ? 15.0 : 30.0) : 19.5;
        const expectedSamples: Record<string, { low: number; medium: number; high: number }> =
          isGpt2
            ? isDev
              ? {
                  'text-to-image': { low: 5_440, medium: 28_840, high: 107_860 },
                  'image-edit': { low: 5_440, medium: 28_840, high: 107_860 },
                }
              : {
                  'text-to-image': { low: 10_880, medium: 57_680, high: 215_720 },
                  'image-edit': { low: 10_880, medium: 57_680, high: 215_720 },
                }
            : {
                'text-to-image': { low: 55_822, medium: 86_242, high: 188_968 },
                'image-edit': { low: 76_622, medium: 107_042, high: 209_768 },
              };
        const endpoints = route.upstreamEndpoints
          ? Object.entries(route.upstreamEndpoints)
          : [[route.operations[0] ?? 'text-to-image', route.upstreamModelId] as const];
        let t2iLowMicros: number | null = null;
        let editLowMicros: number | null = null;
        for (const [op, epId] of endpoints) {
          if (!epId) continue;
          const live = atlasCloudParsed.get(epId);
          if (!live) {
            recordError(
              url,
              'parse-error',
              `Atlas Cloud pricing catalog missing endpoint "${epId}".`,
              op as Operation,
            );
            continue;
          }
          const low = live.gptImageSampleRowsMicros['low-1024x1024'];
          const med = live.gptImageSampleRowsMicros['medium-1024x1024'];
          const high = live.gptImageSampleRowsMicros['high-1024x1024'];
          if (low === undefined || med === undefined || high === undefined) {
            // Never mark absolute GPT Image token prices as verified from a discount factor alone.
            recordError(
              url,
              'parse-error',
              `Atlas Cloud ${epId} missing absolute sample price rows (low/medium/high-1024x1024); discount factor alone cannot verify token prices.`,
              op as Operation,
            );
            continue;
          }
          if (op === 'text-to-image') t2iLowMicros = low;
          if (op === 'image-edit') editLowMicros = low;

          // Verify derived image-output $/1M from (high - medium) / 5,268 tokens directly.
          const liveImageOutPer1M = ((high - med) / 1_000_000 / 5_268) * 1_000_000;
          checkedRates += 1;
          if (Math.abs(liveImageOutPer1M - expectedImageOutputPer1MUsd) > 0.05) {
            findings.push({
              providerId,
              routeId: route.id,
              modelId: route.modelId,
              operation: op as Operation,
              kind: 'token-rate-drift',
              severity: 'drift',
              tier: 'image-output-tokens',
              catalogValue: `$${expectedImageOutputPer1MUsd.toFixed(2)}/1M`,
              liveValue: `$${liveImageOutPer1M.toFixed(2)}/1M`,
              sourceUrl: url,
              message: `Atlas Cloud ${epId} derived image-output token rate drifted from $${expectedImageOutputPer1MUsd.toFixed(2)}/1M to $${liveImageOutPer1M.toFixed(2)}/1M.`,
            });
          }

          // Verify absolute 1024x1024 sample rows (which include text-input, reasoning, and image-input tokens).
          const expected = expectedSamples[op];
          if (expected) {
            for (const [tierKey, expMicros, liveMicros] of [
              ['low-1024x1024', expected.low, low],
              ['medium-1024x1024', expected.medium, med],
              ['high-1024x1024', expected.high, high],
            ] as const) {
              checkedRates += 1;
              if (!approxEqualMicros(expMicros, liveMicros)) {
                findings.push({
                  providerId,
                  routeId: route.id,
                  modelId: route.modelId,
                  operation: op as Operation,
                  kind: 'rate-drift',
                  severity: 'drift',
                  tier: tierKey,
                  catalogValue: formatMicrosUsd(expMicros),
                  liveValue: formatMicrosUsd(liveMicros),
                  sourceUrl: url,
                  message: `Atlas Cloud ${epId} absolute ${tierKey} sample price drifted from ${formatMicrosUsd(expMicros)} to ${formatMicrosUsd(liveMicros)}.`,
                });
              }
            }
          }

          if (live.discount !== null && Math.abs(live.discount - expectedDiscount) > 0.001) {
            findings.push({
              providerId,
              routeId: route.id,
              modelId: route.modelId,
              operation: op as Operation,
              kind: 'token-rate-drift',
              severity: 'drift',
              tier: 'discount-factor',
              catalogValue: `${Math.round(expectedDiscount * 100)}%`,
              liveValue: `${Math.round(live.discount * 100)}%`,
              sourceUrl: url,
              message: `Atlas Cloud ${epId} token discount factor drifted from ${expectedDiscount} to ${live.discount}.`,
            });
          }
        }
        if (!isGpt2 && t2iLowMicros !== null && editLowMicros !== null) {
          // Verify image-input token price ($5.20/1M = $0.0208 / 4,000 image input tokens).
          const liveImageInPer1M = ((editLowMicros - t2iLowMicros) / 1_000_000 / 4_000) * 1_000_000;
          checkedRates += 1;
          if (Math.abs(liveImageInPer1M - 5.2) > 0.05) {
            findings.push({
              providerId,
              routeId: route.id,
              modelId: route.modelId,
              operation: 'image-edit',
              kind: 'token-rate-drift',
              severity: 'drift',
              tier: 'image-input-tokens',
              catalogValue: '$5.20/1M',
              liveValue: `$${liveImageInPer1M.toFixed(2)}/1M`,
              sourceUrl: url,
              message: `Atlas Cloud ${route.id} derived image-input token rate drifted from $5.20/1M to $${liveImageInPer1M.toFixed(2)}/1M.`,
            });
          }
        }
      } else if (route.modelId.startsWith('bytedance/seedance-2.')) {
        // Seedance 2.x standard 16:9 token throughput per second (width * height * 24 / 1024):
        // 480p (864x496) = 10,044 tok/s, 720p (1280x720) = 21,600 tok/s, 1080p (1920x1080) = 48,600 tok/s.
        const seedanceTps: Record<string, number> = {
          '480p': 10_044,
          '720p': 21_600,
          '1080p': 48_600,
        };
        const seedanceOps: Array<[Operation, string | undefined]> = [
          ['text-to-video', route.upstreamEndpoints?.['text-to-video'] ?? route.upstreamModelId],
          ['image-to-video', route.upstreamEndpoints?.['image-to-video']],
          ['reference-to-video', route.upstreamEndpoints?.['reference-to-video']],
        ];
        const approxRates = (route.publishedPricing?.outputRates ?? []).map((r) => ({
          resolution: r.resolution,
          usdMicros: r.usdMicros,
          unit: r.unit,
        }));
        for (const [op, epId] of seedanceOps) {
          if (!epId) continue;
          const liveEp = atlasCloudParsed.get(epId);
          if (!liveEp) {
            recordError(url, 'parse-error', `Atlas Cloud pricing catalog missing "${epId}".`, op);
            continue;
          }
          // 1. Audit exact resolution-specific no-video token tariffs on every applicable endpoint (t2v, i2v, r2v).
          for (const rawRes of route.resolutions) {
            const tier = rawRes.toLowerCase() as '480p' | '720p' | '1080p' | '4k';
            const tps = seedanceTps[tier];
            const expectedNano = atlasCloudSeedanceTokenRateNano(
              route.modelId,
              route.deploymentId,
              tier,
              false,
            );
            if (!tps || expectedNano === null) continue;
            const liveMicros = liveEp.resolutionRatesMicros[tier];
            const liveUnit = liveEp.resolutionUnits[tier];
            if (
              liveMicros === undefined ||
              !isAtlasCloudUnitCompatibleWithCatalog(liveUnit, 'output-second')
            ) {
              recordError(
                url,
                'parse-error',
                `Atlas Cloud ${epId} missing per-second rate evidence for ${tier} no-video token verification.`,
                op,
              );
              continue;
            }
            const expectedPer1MUsd = Number(expectedNano) / 1_000;
            const livePer1MUsd = (liveMicros / 1_000_000 / tps) * 1_000_000;
            checkedRates += 1;
            if (Math.abs(expectedPer1MUsd - livePer1MUsd) > 0.02) {
              findings.push({
                providerId,
                routeId: route.id,
                modelId: route.modelId,
                operation: op,
                kind: 'token-rate-drift',
                severity: 'drift',
                tier: `${tier} no-video tokens`,
                catalogValue: `$${expectedPer1MUsd.toFixed(4)}/1M`,
                liveValue: `$${livePer1MUsd.toFixed(4)}/1M`,
                sourceUrl: url,
                message: `Atlas Cloud ${epId} ${tier} no-video token tariff drifted from $${expectedPer1MUsd.toFixed(4)}/1M to $${livePer1MUsd.toFixed(4)}/1M.`,
              });
            }
          }
          // 2. Keep per-second worked example comparison as a separate check on text-to-video.
          if (op === 'text-to-video' && approxRates.length > 0) {
            const cmp = compareResolutionRateMaps(
              route,
              providerId,
              url,
              liveEp.resolutionRatesMicros,
              { operation: op, ratesToCheck: approxRates },
            );
            checkedRates += cmp.checked;
            findings.push(...cmp.findings);
          }
          // 3. Audit with-reference-video token tariff on reference-to-video against both
          //    publishedPricing.summary and runtime atlasCloudSeedanceTokenRateNano(..., true),
          //    failing closed on missing evidence.
          if (op === 'reference-to-video') {
            const summaryMatch = route.publishedPricing?.summary.match(
              /\$([0-9.]+)\/1M\s+with\s+reference\s+video/i,
            );
            if (!summaryMatch) {
              recordError(
                url,
                'parse-error',
                `Catalog summary missing expected with-reference-video token tariff for ${route.id}.`,
                op,
              );
            } else if (liveEp.withVideoTokenRatePerMillionUsd === null) {
              recordError(
                url,
                'parse-error',
                `Atlas Cloud ${epId} missing live video-tokens-with-video rate row.`,
                op,
              );
            } else {
              const expectedUsd = Number(summaryMatch[1]);
              checkedRates += 1;
              if (Math.abs(expectedUsd - liveEp.withVideoTokenRatePerMillionUsd) > 0.005) {
                findings.push({
                  providerId,
                  routeId: route.id,
                  modelId: route.modelId,
                  operation: op,
                  kind: 'token-rate-drift',
                  severity: 'drift',
                  tier: 'video-tokens-with-video (summary)',
                  catalogValue: `$${expectedUsd}/1M`,
                  liveValue: `$${liveEp.withVideoTokenRatePerMillionUsd}/1M`,
                  sourceUrl: url,
                  message: `Atlas Cloud ${epId} with-reference-video summary token rate drifted.`,
                });
              }
              for (const rawRes of route.resolutions) {
                const tier = rawRes.toLowerCase() as '480p' | '720p' | '1080p' | '4k';
                const withVidNano = atlasCloudSeedanceTokenRateNano(
                  route.modelId,
                  route.deploymentId,
                  tier,
                  true,
                );
                if (withVidNano === null) continue;
                const runtimePer1MUsd = Number(withVidNano) / 1_000;
                checkedRates += 1;
                if (Math.abs(runtimePer1MUsd - liveEp.withVideoTokenRatePerMillionUsd) > 0.005) {
                  findings.push({
                    providerId,
                    routeId: route.id,
                    modelId: route.modelId,
                    operation: op,
                    kind: 'token-rate-drift',
                    severity: 'drift',
                    tier: `${tier} video-tokens-with-video`,
                    catalogValue: `$${runtimePer1MUsd.toFixed(4)}/1M`,
                    liveValue: `$${liveEp.withVideoTokenRatePerMillionUsd}/1M`,
                    sourceUrl: url,
                    message: `Atlas Cloud ${epId} ${tier} managed with-reference-video token tariff drifted from $${runtimePer1MUsd.toFixed(4)}/1M to $${liveEp.withVideoTokenRatePerMillionUsd}/1M.`,
                  });
                }
              }
            }
          }
        }
      } else if (
        (route.modelId === 'minimax/h3-image' || route.modelId === 'minimax/h3-image-highspeed') &&
        route.rates.length === 0
      ) {
        const t2iId = route.upstreamEndpoints?.['text-to-image'] ?? route.upstreamModelId;
        const editId = route.upstreamEndpoints?.['image-edit'];
        const summary = route.publishedPricing?.summary ?? '';
        const parseCatalogUsd = (pattern: RegExp): number | null => {
          const m = summary.match(pattern);
          if (!m?.[1]) return null;
          const n = Number(m[1]);
          return Number.isFinite(n) && n > 0 ? n : null;
        };
        const expectedTextPer1MUsd = parseCatalogUsd(
          /\$([0-9.]+)\s*\/\s*1M\s+text\s+input\s+tokens/i,
        );
        const expectedEditBaseUsd = parseCatalogUsd(/\$([0-9.]+)\s*\/\s*pic\s*\([^)]*edit[^)]*\)/i);
        const expectedT2iExtraMpUsd = parseCatalogUsd(/\+?\$([0-9.]+)\s*\/\s*MP\b/i);
        const expectedEditExtraMpUsd =
          parseCatalogUsd(/\(\+?\$([0-9.]+)\s*\/\s*MP\s+edit\)/i) ?? expectedT2iExtraMpUsd;
        const expectedEditExtraRefUsd = parseCatalogUsd(/\+?\$([0-9.]+)\s*\/\s*extra\s+ref/i);

        const liveT2i = atlasCloudParsed.get(t2iId);
        if (!liveT2i) {
          recordError(
            url,
            'parse-error',
            `Atlas Cloud pricing catalog missing "${t2iId}".`,
            'text-to-image',
          );
        } else {
          const approxRates = (route.publishedPricing?.outputRates ?? []).map((r) => ({
            resolution: r.resolution,
            usdMicros: r.usdMicros,
            unit: r.unit,
          }));
          const compatibleT2i: Record<string, number> = {};
          const t2iRatesToCompare: TargetRateEntry[] = [];
          for (const r of approxRates) {
            const tierKey = normalizeTierKey(r.resolution);
            const liveVal = liveT2i.resolutionRatesMicros[tierKey];
            const liveUnit = liveT2i.resolutionUnits[tierKey];
            if (liveVal !== undefined && !isAtlasCloudUnitCompatibleWithCatalog(liveUnit, r.unit)) {
              recordError(
                url,
                'parse-error',
                `Atlas Cloud ${t2iId} tier "${tierKey}" uses incompatible billing unit "${liveUnit ?? 'unknown'}" (expected ${r.unit}).`,
                'text-to-image',
              );
            } else {
              if (liveVal !== undefined) compatibleT2i[tierKey] = liveVal;
              t2iRatesToCompare.push(r);
            }
          }
          const cmp = compareResolutionRateMaps(route, providerId, url, compatibleT2i, {
            operation: 'text-to-image',
            ratesToCheck: t2iRatesToCompare,
          });
          checkedRates += cmp.checked;
          findings.push(...cmp.findings);
          if (expectedT2iExtraMpUsd === null) {
            recordError(
              url,
              'parse-error',
              `Catalog publishedPricing.summary missing extra-MP charge for ${route.id}.`,
              'text-to-image',
            );
          } else if (liveT2i.extraMpMicros === null) {
            recordError(
              url,
              'parse-error',
              `Atlas Cloud ${t2iId} missing extra-MP price row (base-1).`,
              'text-to-image',
            );
          } else {
            checkedRates += 1;
            const expMp = usdToMicros(expectedT2iExtraMpUsd);
            if (!approxEqualMicros(expMp, liveT2i.extraMpMicros)) {
              findings.push({
                providerId,
                routeId: route.id,
                modelId: route.modelId,
                operation: 'text-to-image',
                kind: 'rate-drift',
                severity: 'drift',
                tier: 't2i extra-MP',
                catalogValue: formatMicrosUsd(expMp),
                liveValue: formatMicrosUsd(liveT2i.extraMpMicros),
                sourceUrl: url,
                message: `Atlas Cloud ${t2iId} extra-MP charge drifted.`,
              });
            }
          }
          if (expectedTextPer1MUsd === null) {
            recordError(
              url,
              'parse-error',
              `Catalog publishedPricing.summary missing text input token rate for ${route.id}.`,
              'text-to-image',
            );
          } else if (liveT2i.textTokenRatePerMillionUsd === null) {
            recordError(
              url,
              'parse-error',
              `Atlas Cloud ${t2iId} missing live text input token rate row.`,
              'text-to-image',
            );
          } else {
            checkedRates += 1;
            if (Math.abs(liveT2i.textTokenRatePerMillionUsd - expectedTextPer1MUsd) > 0.005) {
              findings.push({
                providerId,
                routeId: route.id,
                modelId: route.modelId,
                operation: 'text-to-image',
                kind: 'token-rate-drift',
                severity: 'drift',
                tier: 'text-input-tokens',
                catalogValue: `$${expectedTextPer1MUsd}/1M`,
                liveValue: `$${liveT2i.textTokenRatePerMillionUsd}/1M`,
                sourceUrl: url,
                message: `Atlas Cloud ${t2iId} text input token rate drifted.`,
              });
            }
          }
        }
        if (editId) {
          const liveEdit = atlasCloudParsed.get(editId);
          if (!liveEdit) {
            recordError(
              url,
              'parse-error',
              `Atlas Cloud pricing catalog missing "${editId}".`,
              'image-edit',
            );
          } else {
            if (expectedEditBaseUsd === null) {
              recordError(
                url,
                'parse-error',
                `Catalog publishedPricing.summary missing base 1-reference edit price for ${route.id}.`,
                'image-edit',
              );
            } else if (
              liveEdit.base0Micros === null ||
              !isAtlasCloudUnitCompatibleWithCatalog(liveEdit.base0Unit ?? undefined, 'image')
            ) {
              recordError(
                url,
                'parse-error',
                `Atlas Cloud ${editId} missing base 1-reference edit price row (base-0).`,
                'image-edit',
              );
            } else {
              checkedRates += 1;
              const expectedEditBaseMicros = usdToMicros(expectedEditBaseUsd);
              if (!approxEqualMicros(expectedEditBaseMicros, liveEdit.base0Micros)) {
                findings.push({
                  providerId,
                  routeId: route.id,
                  modelId: route.modelId,
                  operation: 'image-edit',
                  kind: 'rate-drift',
                  severity: 'drift',
                  tier: 'edit base (<=2K, 1 ref)',
                  catalogValue: formatMicrosUsd(expectedEditBaseMicros),
                  liveValue: formatMicrosUsd(liveEdit.base0Micros),
                  sourceUrl: url,
                  message: `Atlas Cloud ${editId} base edit charge drifted.`,
                });
              }
            }
            if (expectedEditExtraMpUsd === null) {
              recordError(
                url,
                'parse-error',
                `Catalog publishedPricing.summary missing edit extra-MP price for ${route.id}.`,
                'image-edit',
              );
            } else if (liveEdit.extraMpMicros === null) {
              recordError(
                url,
                'parse-error',
                `Atlas Cloud ${editId} missing extra-MP edit price row (base-1).`,
                'image-edit',
              );
            } else {
              checkedRates += 1;
              const expectedEditExtraMpMicros = usdToMicros(expectedEditExtraMpUsd);
              if (!approxEqualMicros(expectedEditExtraMpMicros, liveEdit.extraMpMicros)) {
                findings.push({
                  providerId,
                  routeId: route.id,
                  modelId: route.modelId,
                  operation: 'image-edit',
                  kind: 'rate-drift',
                  severity: 'drift',
                  tier: 'edit extra-MP',
                  catalogValue: formatMicrosUsd(expectedEditExtraMpMicros),
                  liveValue: formatMicrosUsd(liveEdit.extraMpMicros),
                  sourceUrl: url,
                  message: `Atlas Cloud ${editId} extra-MP edit charge drifted.`,
                });
              }
            }
            if (expectedEditExtraRefUsd === null) {
              recordError(
                url,
                'parse-error',
                `Catalog publishedPricing.summary missing extra reference image price for ${route.id}.`,
                'image-edit',
              );
            } else if (liveEdit.extraRefMicros === null) {
              recordError(
                url,
                'parse-error',
                `Atlas Cloud ${editId} missing extra reference image price row (base-2).`,
                'image-edit',
              );
            } else {
              checkedRates += 1;
              const expectedEditExtraRefMicros = usdToMicros(expectedEditExtraRefUsd);
              if (!approxEqualMicros(expectedEditExtraRefMicros, liveEdit.extraRefMicros)) {
                findings.push({
                  providerId,
                  routeId: route.id,
                  modelId: route.modelId,
                  operation: 'image-edit',
                  kind: 'rate-drift',
                  severity: 'drift',
                  tier: 'edit extra-reference',
                  catalogValue: formatMicrosUsd(expectedEditExtraRefMicros),
                  liveValue: formatMicrosUsd(liveEdit.extraRefMicros),
                  sourceUrl: url,
                  message: `Atlas Cloud ${editId} extra reference image edit charge drifted.`,
                });
              }
            }
            if (expectedTextPer1MUsd === null) {
              recordError(
                url,
                'parse-error',
                `Catalog publishedPricing.summary missing edit text input token rate for ${route.id}.`,
                'image-edit',
              );
            } else if (liveEdit.textTokenRatePerMillionUsd === null) {
              recordError(
                url,
                'parse-error',
                `Atlas Cloud ${editId} missing live text input token rate row.`,
                'image-edit',
              );
            } else {
              checkedRates += 1;
              if (Math.abs(liveEdit.textTokenRatePerMillionUsd - expectedTextPer1MUsd) > 0.005) {
                findings.push({
                  providerId,
                  routeId: route.id,
                  modelId: route.modelId,
                  operation: 'image-edit',
                  kind: 'token-rate-drift',
                  severity: 'drift',
                  tier: 'edit text-input-tokens',
                  catalogValue: `$${expectedTextPer1MUsd}/1M`,
                  liveValue: `$${liveEdit.textTokenRatePerMillionUsd}/1M`,
                  sourceUrl: url,
                  message: `Atlas Cloud ${editId} text input token rate drifted.`,
                });
              }
            }
          }
        }
      } else {
        const endpoints = route.upstreamEndpoints
          ? Object.entries(route.upstreamEndpoints)
          : [[route.operations[0] ?? 'default', route.upstreamModelId] as const];
        const checkedEndpointIds = new Set<string>();
        for (const [op, epId] of endpoints) {
          if (!epId || checkedEndpointIds.has(`${op}|${epId}`)) continue;
          checkedEndpointIds.add(`${op}|${epId}`);
          const live = atlasCloudParsed.get(epId);
          if (!live) {
            recordError(
              url,
              'parse-error',
              `Atlas Cloud pricing catalog missing endpoint "${epId}".`,
              op as Operation,
            );
            continue;
          }
          const opPublished = route.operationCapabilities?.[op as Operation]?.publishedPricing;
          const ratesToCheck = collectExpectedExactRates(route, op as Operation, opPublished);
          if (ratesToCheck.length === 0) continue;
          const hasLiveFixed =
            Object.keys(live.resolutionRatesMicros).length > 0 ||
            Object.keys(live.qualityResolutionRatesMicros).length > 0 ||
            live.flatPriceMicros !== null;
          if (live.hasRuntimeOnlyRows && !hasLiveFixed) {
            recordError(
              url,
              'parse-error',
              `Atlas Cloud endpoint "${epId}" publishes runtime-only pricing without fixed rate evidence for operation "${op}".`,
              op as Operation,
            );
            continue;
          }
          // The catalog lists one H3 Image Developer price per endpoint, for its default size:
          // 1024*1024 for text-to-image and "auto" (4K) for edits.
          const filteredRates =
            epId === 'minimax/h3/reference-to-video'
              ? ratesToCheck.filter((r) => r.resolution.toLowerCase() !== '480p')
              : epId === 'minimax/h3-image-developer/text-to-image'
                ? ratesToCheck.filter((r) => r.resolution.toLowerCase() !== '4k')
                : epId === 'minimax/h3-image-developer/edit'
                  ? ratesToCheck.filter((r) => r.resolution.toLowerCase() === '4k')
                  : ratesToCheck;
          const rawCombined: Record<string, number> = {
            ...live.resolutionRatesMicros,
            ...live.qualityResolutionRatesMicros,
          };
          const rawUnits: Record<string, AtlasCloudNormalizedUnit> = {
            ...live.resolutionUnits,
            ...live.qualityResolutionUnits,
          };
          if (Object.keys(live.qualityResolutionRatesMicros).length === 0) {
            for (const r of filteredRates) {
              if (r.quality === 'medium') {
                const tier = r.resolution.toLowerCase();
                if (live.resolutionRatesMicros[tier] !== undefined) {
                  rawCombined[`${tier}/medium`] = live.resolutionRatesMicros[tier]!;
                  if (live.resolutionUnits[tier]) {
                    rawUnits[`${tier}/medium`] = live.resolutionUnits[tier]!;
                  }
                }
              }
            }
          }
          // Preserve and enforce billing-unit parity per expected tier so an exact live row with
          // an incompatible unit is reported as contradicting evidence rather than silently masked
          // by a flat `*` fallback rate.
          const compatibleLive: Record<string, number> = {};
          const ratesForMapCompare: TargetRateEntry[] = [];
          for (const rate of filteredRates) {
            const tier = normalizeTierKey(rate.resolution);
            const qualityKey = rate.quality ? `${tier}/${rate.quality.toLowerCase()}` : null;
            const qualityOnlyKey = rate.quality ? `*/${rate.quality.toLowerCase()}` : null;
            const exactKey = qualityKey ?? tier;
            const exactVal = rawCombined[exactKey];
            if (exactVal !== undefined) {
              const exactUnit = rawUnits[exactKey];
              if (rate.unit && !isAtlasCloudUnitCompatibleWithCatalog(exactUnit, rate.unit)) {
                recordError(
                  url,
                  'parse-error',
                  `Atlas Cloud endpoint "${epId}" live tier "${exactKey || 'flat'}" uses incompatible billing unit "${exactUnit ?? 'unknown'}" (expected ${rate.unit}).`,
                  op as Operation,
                );
                continue;
              }
              compatibleLive[exactKey] = exactVal;
              ratesForMapCompare.push(rate);
              continue;
            }
            if (qualityOnlyKey && rawCombined[qualityOnlyKey] !== undefined) {
              const qUnit = rawUnits[qualityOnlyKey];
              if (rate.unit && !isAtlasCloudUnitCompatibleWithCatalog(qUnit, rate.unit)) {
                recordError(
                  url,
                  'parse-error',
                  `Atlas Cloud endpoint "${epId}" live tier "${qualityOnlyKey}" uses incompatible billing unit "${qUnit ?? 'unknown'}" (expected ${rate.unit}).`,
                  op as Operation,
                );
                continue;
              }
              compatibleLive[qualityOnlyKey] = rawCombined[qualityOnlyKey]!;
              ratesForMapCompare.push(rate);
              continue;
            }
            if (
              rawCombined['*'] !== undefined &&
              (!rate.unit || isAtlasCloudUnitCompatibleWithCatalog(rawUnits['*'], rate.unit))
            ) {
              compatibleLive['*'] = rawCombined['*']!;
            }
            ratesForMapCompare.push(rate);
          }
          const cmp = compareResolutionRateMaps(route, providerId, url, compatibleLive, {
            operation: op as Operation,
            ratesToCheck: ratesForMapCompare,
            ...(live.startingPrice !== null
              ? { flatToleranceMicros: ATLAS_CLOUD_STARTING_PRICE_ROUNDING_MICROS }
              : {}),
          });
          checkedRates += cmp.checked;
          findings.push(...cmp.findings);
        }
      }
      const endpointIds = Object.values(route.upstreamEndpoints ?? {}).filter(Boolean);
      const endpoints = [
        ...new Set(endpointIds.length > 0 ? endpointIds : [route.upstreamModelId]),
      ].map((id) => ({ id, shown: atlasCloudParsed?.get(id)?.startingPrice ?? null }));
      if (endpoints.every(({ shown }) => shown !== null)) {
        // The page cannot confirm the prices per resolution, option or token, so a price that the
        // code above missed there is no error. Everything else it found stays: a wrong unit, a price
        // that differs, a charge missing from our own text. Then compare what the page does show
        // with the last time.
        const isMissingOnPage = ({ kind, message }: PricingAuditFinding) =>
          kind === 'parse-error' &&
          /^(?:Missing live pricing evidence|Atlas Cloud .*\bmissing\b)/.test(message);
        const unread = findings.some(isMissingOnPage);
        findings.splice(
          0,
          findings.length,
          ...findings.filter((finding) => !isMissingOnPage(finding)),
        );

        const changes = new Map<string, { recorded: string; shown: string; ids: string[] }>();
        for (const { id, shown } of endpoints) {
          const recorded = atlasCloudStartingPrices[id]?.[0];
          if (recorded === undefined) {
            recordError(
              url,
              'parse-error',
              `Nobody has recorded what Atlas Cloud's page shows for "${id}" (now: ${shown}). See atlascloud-starting-prices.ts.`,
            );
          } else if (recorded !== shown) {
            const key = `${recorded} ${shown}`;
            const ids = [...(changes.get(key)?.ids ?? []), id];
            changes.set(key, { recorded, shown: shown!, ids });
          }
        }
        for (const { recorded, shown, ids } of changes.values()) {
          findings.push({
            providerId,
            routeId: route.id,
            modelId: route.modelId,
            kind: 'rate-drift',
            severity: 'drift',
            tier: 'starting price',
            catalogValue: recorded,
            liveValue: shown,
            sourceUrl: url,
            message: `Atlas Cloud's page has changed for ${ids.join(', ')}. Compare our full prices with the model's own page, then update atlascloud-starting-prices.ts.`,
          });
        }
        if (unread && findings.length === 0) {
          pricesConfirmedOn = endpoints
            .map(({ id }) => atlasCloudStartingPrices[id]![1])
            .reduce((oldest, day) => (day < oldest ? day : oldest));
        }
      }
    } else if (providerId === 'pika') {
      const url = 'https://api.dev.pika.art/catalog/apis';
      checkedUrls.push(url);
      if (!pikaParsed) {
        recordError(
          url,
          'fetch-error',
          pikaDoc?.error ?? 'Failed to fetch/parse Pika catalog JSON',
        );
      } else {
        const endpoints = route.upstreamEndpoints
          ? Object.entries(route.upstreamEndpoints)
          : [[route.operations[0] ?? 'default', route.upstreamModelId] as const];
        const routeBaseTokenComponents = parseCatalogTokenComponentRates(
          route.publishedPricing?.summary ?? '',
        );
        const verifiedPikaRouteTokenComponents = new Set<string>();
        let checkedSharedPikaTokenEndpoint = false;

        for (const [op, apiId] of endpoints) {
          if (!apiId) continue;
          const live = pikaParsed.get(apiId);
          if (!live) {
            recordError(url, 'parse-error', `Pika catalog API missing endpoint "${apiId}".`);
            continue;
          }
          const opPublished = route.operationCapabilities?.[op as Operation]?.publishedPricing;
          const effectivePublished = opPublished ?? route.publishedPricing;
          const ratesToCheck = collectExpectedExactRates(route, op as Operation, opPublished);
          const hasLiveFixed =
            Object.keys(live.resolutionRatesMicros).length > 0 ||
            Object.keys(live.qualityResolutionRatesMicros).length > 0;
          const hasOpOverride = Boolean(opPublished?.summary);
          const expectedTokenBase = opPublished?.summary
            ? parseCatalogTokenComponentRates(opPublished.summary)
            : routeBaseTokenComponents;
          const hasCatalogTokens = expectedTokenBase.length > 0;
          const hasLiveTokens = Object.keys(live.tokenRatesPerMillionUsd).length > 0;

          let handledEndpoint = false;

          if (ratesToCheck.length > 0 || (hasLiveFixed && !hasCatalogTokens)) {
            handledEndpoint = true;
            const rawCombined: Record<string, number> = {
              ...live.resolutionRatesMicros,
              ...live.qualityResolutionRatesMicros,
            };
            const rawUnits: Record<string, PikaNormalizedUnit> = {
              ...live.resolutionUnits,
              ...live.qualityResolutionUnits,
            };
            // Filter Pika fixed rates to entries whose normalized billing unit matches the expected catalog unit
            const expectedUnitSet = new Set(
              ratesToCheck.map((r) => r.unit).filter((u): u is string => Boolean(u)),
            );
            const compatibleCombined: Record<string, number> = {};
            for (const [key, micros] of Object.entries(rawCombined)) {
              const unit = rawUnits[key];
              const compatible =
                expectedUnitSet.size === 0 ||
                Array.from(expectedUnitSet).every((cu) =>
                  isPikaUnitCompatibleWithCatalog(unit, cu),
                );
              if (compatible) {
                compatibleCombined[key] = micros;
              }
            }
            const cmp = compareResolutionRateMaps(route, providerId, url, compatibleCombined, {
              operation: op as Operation,
              ratesToCheck,
            });
            checkedRates += cmp.checked;
            findings.push(...cmp.findings);
            const expectedInputSurcharges = parseCatalogInputSurcharges(
              route,
              op as Operation,
              effectivePublished,
            );
            if (expectedInputSurcharges.inputImageMicros !== null) {
              if (live.inputImageSurchargeMicros === null) {
                findings.push({
                  providerId,
                  routeId: route.id,
                  modelId: route.modelId,
                  operation: op as Operation,
                  kind: 'parse-error',
                  severity: 'error',
                  tier: 'input-image surcharge',
                  catalogValue: formatMicrosUsd(expectedInputSurcharges.inputImageMicros),
                  liveValue: '(missing)',
                  sourceUrl: url,
                  message: `Missing live Pika input-image surcharge for ${apiId}.`,
                });
              } else {
                checkedRates += 1;
                if (
                  !approxEqualMicros(
                    expectedInputSurcharges.inputImageMicros,
                    live.inputImageSurchargeMicros,
                  )
                ) {
                  findings.push({
                    providerId,
                    routeId: route.id,
                    modelId: route.modelId,
                    operation: op as Operation,
                    kind: 'rate-drift',
                    severity: 'drift',
                    tier: 'input-image surcharge',
                    catalogValue: formatMicrosUsd(expectedInputSurcharges.inputImageMicros),
                    liveValue: formatMicrosUsd(live.inputImageSurchargeMicros),
                    sourceUrl: url,
                    message: `Catalog input-image surcharge ${formatMicrosUsd(expectedInputSurcharges.inputImageMicros)} differs from live Pika rate ${formatMicrosUsd(live.inputImageSurchargeMicros)} on ${apiId}.`,
                  });
                }
              }
            }
            if (expectedInputSurcharges.inputVideoSecondMicros !== null) {
              if (live.inputVideoSurchargeMicros === null) {
                findings.push({
                  providerId,
                  routeId: route.id,
                  modelId: route.modelId,
                  operation: op as Operation,
                  kind: 'parse-error',
                  severity: 'error',
                  tier: 'input-video surcharge',
                  catalogValue: `${formatMicrosUsd(expectedInputSurcharges.inputVideoSecondMicros)}/s`,
                  liveValue: '(missing)',
                  sourceUrl: url,
                  message: `Missing live Pika input-video surcharge for ${apiId}.`,
                });
              } else {
                checkedRates += 1;
                if (
                  !approxEqualMicros(
                    expectedInputSurcharges.inputVideoSecondMicros,
                    live.inputVideoSurchargeMicros,
                  )
                ) {
                  findings.push({
                    providerId,
                    routeId: route.id,
                    modelId: route.modelId,
                    operation: op as Operation,
                    kind: 'rate-drift',
                    severity: 'drift',
                    tier: 'input-video surcharge',
                    catalogValue: `${formatMicrosUsd(expectedInputSurcharges.inputVideoSecondMicros)}/s`,
                    liveValue: `${formatMicrosUsd(live.inputVideoSurchargeMicros)}/s`,
                    sourceUrl: url,
                    message: `Catalog input-video surcharge ${formatMicrosUsd(expectedInputSurcharges.inputVideoSecondMicros)}/s differs from live Pika rate ${formatMicrosUsd(live.inputVideoSurchargeMicros)}/s on ${apiId}.`,
                  });
                }
              }
            }
          }

          // Check declared token components independently of fixed rates (never let a matching fixed charge skip token checks)
          if (hasCatalogTokens || (!handledEndpoint && hasLiveTokens)) {
            handledEndpoint = true;
            const selected = selectTokenComponentsForEndpoint(
              route,
              op as Operation,
              expectedTokenBase,
              live.tokenRatesPerMillionUsd,
              hasOpOverride,
            );
            // Expand single shared `video:with-video` expectation across every resolution tier exposed by Pika
            // (e.g. Seedance 2.5 Flash / 2.0 Fast / 2.0 Mini 480p and 720p with-video-input tiers).
            const hasPerResWithVideo = Object.keys(live.tokenRatesPerMillionUsd).some((k) =>
              /^video:[^:]+:with-video$/.test(k),
            );
            const expectedForEp = selected.flatMap((ec) => {
              if (ec.component !== 'video:with-video' || !hasPerResWithVideo) return [ec];
              const noVideoRes = selected
                .map((s) => s.component.match(/^video:([^:]+):no-video$/)?.[1])
                .filter((r): r is string => Boolean(r));
              if (noVideoRes.length === 0) return [ec];
              return noVideoRes.map((res) => ({
                component: `video:${res}:with-video`,
                usdPerMillion: ec.usdPerMillion,
                label: `${res} (with video input)`,
              }));
            });
            if (expectedForEp.length === 0) {
              recordError(
                url,
                'parse-error',
                `Could not parse expected token components from catalog summary for ${route.id} (${op}).`,
                op as Operation,
              );
            } else {
              if (!hasOpOverride) checkedSharedPikaTokenEndpoint = true;
              const cmp = compareComponentTokenRates(
                route,
                providerId,
                url,
                expectedForEp,
                live.tokenRatesPerMillionUsd,
                op as Operation,
              );
              checkedRates += cmp.checked;
              findings.push(...cmp.findings);
              for (const ec of expectedForEp) {
                if (live.tokenRatesPerMillionUsd[ec.component] !== undefined) {
                  verifiedPikaRouteTokenComponents.add(ec.component);
                }
              }
              if (
                selected.some((s) => s.component === 'video:with-video') &&
                expectedForEp.some(
                  (ec) =>
                    ec.component.endsWith(':with-video') &&
                    live.tokenRatesPerMillionUsd[ec.component] !== undefined,
                )
              ) {
                verifiedPikaRouteTokenComponents.add('video:with-video');
              }
            }
          }

          if (!handledEndpoint) {
            recordError(
              url,
              'parse-error',
              `Pika catalog endpoint "${apiId}" exposed no recognizable rate or token pricing tiers.`,
              op as Operation,
            );
          }
        }

        // Ensure every shared route-level token component (including deferred with-video / image_input)
        // was verified by at least one endpoint on this route.
        if (checkedSharedPikaTokenEndpoint) {
          const routeResolutions = new Set(
            route.operations.flatMap((op) =>
              routeResolutionsForOperation(route, op).map((res) => normalizeTierKey(res)),
            ),
          );
          for (const ec of routeBaseTokenComponents) {
            if (!isTokenComponentResolutionSupported(routeResolutions, ec.component)) continue;
            if (!verifiedPikaRouteTokenComponents.has(ec.component)) {
              findings.push({
                providerId,
                routeId: route.id,
                modelId: route.modelId,
                kind: 'parse-error',
                severity: 'error',
                tier: ec.label,
                catalogValue: `$${ec.usdPerMillion}/1M`,
                liveValue: '(missing)',
                sourceUrl: url,
                message: `Missing live Pika token rate for component "${ec.label}" (${ec.component}) across all endpoints.`,
              });
            }
          }
        }
      }
    } else if (providerId === 'runway' && route.operations.includes('image-to-3d')) {
      const url = 'https://docs.dev.runwayml.com/guides/pricing/';
      comparePage(url, (body) =>
        comparePricedRequests(
          route,
          providerId,
          url,
          runway3dRequests(body, route.upstreamModelId),
        ),
      );
    } else if (providerId === 'runway') {
      const url = 'https://docs.dev.runwayml.com/guides/pricing/';
      checkedUrls.push(url);
      if (!runwayParsed) {
        recordError(url, 'fetch-error', runwayDoc?.error ?? 'Failed to fetch Runway pricing');
      } else {
        const live = runwayParsed[route.upstreamModelId];
        if (!live) {
          recordError(
            url,
            'parse-error',
            `Could not locate Runway model "${route.upstreamModelId}" in Runway pricing guide.`,
          );
        } else if (Object.keys(live.creditsByTier).length > 0) {
          const liveMicros: Record<string, number> = {};
          for (const [k, cr] of Object.entries(live.creditsByTier)) {
            liveMicros[k] = usdToMicros(cr * 0.01);
          }
          // Prefer exact rates; for Runway multi-aspect tables (e.g. gpt-image-2.5/2.6 where outputRates
          // holds the 1:1 high default table values marked approximate), include those table rates too.
          let ratesToCheck = collectExpectedExactRates(route);
          if (ratesToCheck.length === 0) {
            ratesToCheck = collectExpectedExactRates(route, undefined, undefined, true);
          }
          if (ratesToCheck.length === 0) {
            recordError(
              url,
              'parse-error',
              `No comparable catalog rates found for Runway route "${route.id}".`,
            );
          } else {
            const cmp = compareResolutionRateMaps(route, providerId, url, liveMicros, {
              ratesToCheck,
            });
            checkedRates += cmp.checked;
            findings.push(...cmp.findings);
          }
        } else {
          // Never mark uncompared Runway credit numbers as verified
          recordError(
            url,
            'parse-error',
            `Could not parse comparable tiered credit prices for Runway model "${route.upstreamModelId}".`,
          );
        }
      }
    } else if (providerId === 'xai') {
      const url = 'https://docs.x.ai/developers/pricing';
      checkedUrls.push(url);
      if (!xaiParsed) {
        recordError(url, 'fetch-error', xaiDoc?.error ?? 'Failed to fetch xAI pricing');
      } else {
        const live = xaiParsed[route.upstreamModelId];
        if (!live || Object.keys(live).length === 0) {
          recordError(
            url,
            'parse-error',
            `Could not locate ${route.upstreamModelId} in xAI pricing table.`,
          );
        } else {
          const cmp = compareResolutionRateMaps(route, providerId, url, live);
          checkedRates += cmp.checked;
          findings.push(...cmp.findings);

          const xaiTexts = [
            route.publishedPricing?.summary ?? '',
            ...(route.publishedPricing?.conditions ?? []),
          ];
          let expectedXaiVideoInMicros: number | null = null;
          let expectedXaiImageInMicros: number | null = null;
          for (const text of xaiTexts) {
            if (expectedXaiVideoInMicros === null) {
              const vm = text.match(
                /\$(\d+(?:\.\d+)?)\s*(?:per|\/)\s*(?:second\s+of\s+(?:source\s+|reference\s+)?input\s+video|input[- ]video\s+second)/i,
              );
              if (vm?.[1]) {
                const usd = Number(vm[1]);
                if (Number.isFinite(usd) && usd > 0) expectedXaiVideoInMicros = usdToMicros(usd);
              }
            }
            if (expectedXaiImageInMicros === null) {
              const im =
                text.match(/(?:input|reference)\s+images?\s+(?:add|cost)s?\s+\$(\d+(?:\.\d+)?)/i) ??
                text.match(/\$(\d+(?:\.\d+)?)\s*(?:per|\/)\s*(?:input|reference)\s+image/i);
              if (im?.[1]) {
                const usd = Number(im[1]);
                if (Number.isFinite(usd) && usd > 0) expectedXaiImageInMicros = usdToMicros(usd);
              }
            }
          }
          const liveInputs = xaiInputParsed?.[route.upstreamModelId];
          if (expectedXaiVideoInMicros !== null) {
            if (liveInputs?.inputVideoSecondMicros === undefined) {
              findings.push({
                providerId,
                routeId: route.id,
                modelId: route.modelId,
                kind: 'parse-error',
                severity: 'error',
                tier: 'input-video surcharge',
                catalogValue: formatMicrosUsd(expectedXaiVideoInMicros),
                liveValue: '(missing)',
                sourceUrl: url,
                message: `Missing live xAI input-video surcharge for ${route.upstreamModelId}.`,
              });
            } else {
              checkedRates += 1;
              if (!approxEqualMicros(expectedXaiVideoInMicros, liveInputs.inputVideoSecondMicros)) {
                findings.push({
                  providerId,
                  routeId: route.id,
                  modelId: route.modelId,
                  kind: 'rate-drift',
                  severity: 'drift',
                  tier: 'input-video surcharge',
                  catalogValue: formatMicrosUsd(expectedXaiVideoInMicros),
                  liveValue: formatMicrosUsd(liveInputs.inputVideoSecondMicros),
                  sourceUrl: url,
                  message: `Catalog input-video surcharge ${formatMicrosUsd(expectedXaiVideoInMicros)} differs from live xAI rate ${formatMicrosUsd(liveInputs.inputVideoSecondMicros)}.`,
                });
              }
            }
          }
          if (expectedXaiImageInMicros !== null) {
            if (liveInputs?.inputImageMicros === undefined) {
              findings.push({
                providerId,
                routeId: route.id,
                modelId: route.modelId,
                kind: 'parse-error',
                severity: 'error',
                tier: 'input-image surcharge',
                catalogValue: formatMicrosUsd(expectedXaiImageInMicros),
                liveValue: '(missing)',
                sourceUrl: url,
                message: `Missing live xAI input-image surcharge for ${route.upstreamModelId}.`,
              });
            } else {
              checkedRates += 1;
              if (!approxEqualMicros(expectedXaiImageInMicros, liveInputs.inputImageMicros)) {
                findings.push({
                  providerId,
                  routeId: route.id,
                  modelId: route.modelId,
                  kind: 'rate-drift',
                  severity: 'drift',
                  tier: 'input-image surcharge',
                  catalogValue: formatMicrosUsd(expectedXaiImageInMicros),
                  liveValue: formatMicrosUsd(liveInputs.inputImageMicros),
                  sourceUrl: url,
                  message: `Catalog input-image surcharge ${formatMicrosUsd(expectedXaiImageInMicros)} differs from live xAI rate ${formatMicrosUsd(liveInputs.inputImageMicros)}.`,
                });
              }
            }
          }
        }
      }
    } else if (providerId === 'opengen') {
      const writer = codeVideoWriters.find((item) => item.id === route.modelId);
      if (writer) {
        // The price of a token is the maker's list price, so that page decides.
        const { input, cacheRead, cacheWrite, output } = writer.rates;
        const ours = { input, 'cache read': cacheRead, 'cache write': cacheWrite, output };
        comparePage(writer.source, (body) =>
          compareComponentTokenRates(
            route,
            providerId,
            writer.source,
            Object.entries(ours).map(([component, usdMicros]) => ({
              component,
              label: component,
              usdPerMillion: usdMicros / 1_000_000,
            })),
            makerTokenPrices(body, [writer.name, writer.upstream]),
          ),
        );
      }
      // The price of GPU time is our own: the guide must name the one that we charge.
      const guide = route.pricingSource.url;
      comparePage(guide, (body) => {
        const { usdPerHour, leastSeconds } = guideGpuPrice(body);
        const terms = [
          [
            'GPU hour',
            formatMicrosUsd(GPU_HOUR_USD_MICROS),
            formatMicrosUsd(usdToMicros(usdPerHour)),
          ],
          [
            'shortest charge',
            `${CODE_VIDEO_MIN_RENDER_SECONDS} seconds`,
            `${leastSeconds} seconds`,
          ],
        ] as const;
        return {
          checked: terms.length,
          findings: terms
            .filter(([, ours, live]) => ours !== live)
            .map(([tier, catalogValue, liveValue]) => ({
              providerId,
              routeId: route.id,
              modelId: route.modelId,
              kind: 'rate-drift',
              severity: 'drift',
              tier,
              catalogValue,
              liveValue,
              sourceUrl: guide,
              message: `OpenGen charges ${catalogValue} (${tier}), and the guide on our website says ${liveValue}.`,
            })),
        };
      });
    } else if (
      providerId === 'replicate' &&
      route.operations.includes('image-to-3d') &&
      route.modelId === 'tencent/hunyuan-3d-3.6'
    ) {
      const { url } = replicateModelUrlsForRoute(route)[0]!;
      comparePage(url, (body) =>
        comparePricedRequests(
          route,
          providerId,
          url,
          replicateHunyuan3dRequests(extractReplicateModelPricing(body).tiers),
        ),
      );
    } else if (providerId === 'replicate') {
      for (const ep of replicateModelUrlsForRoute(route)) {
        if (!checkedUrls.includes(ep.url)) checkedUrls.push(ep.url);
        const doc = sourceBodies.get(ep.url);
        if (!doc || doc.error) {
          recordError(ep.url, 'fetch-error', doc?.error ?? `Failed to fetch ${ep.url}`);
          continue;
        }
        const extracted = extractReplicateModelPricing(doc.body);
        if (extracted.tiers.length === 0 && extracted.flatPriceMicros === null) {
          recordError(ep.url, 'parse-error', `No billingConfig tiers found on ${ep.url}.`);
          continue;
        }
        const opPublished = ep.operation
          ? route.operationCapabilities?.[ep.operation]?.publishedPricing
          : undefined;
        const effectivePublished = opPublished ?? route.publishedPricing;
        const expectedRepRates = collectExpectedExactRates(route, ep.operation, effectivePublished);
        const expectedVideoInRates = parseCatalogVideoInputRates(
          route,
          expectedRepRates,
          effectivePublished,
        );
        const liveRates: Record<string, number> = {};
        const liveVideoInRates: Record<string, number> = {};
        // Select a compatible criteria-free flat price independent of tier ordering
        if (
          expectedRepRates.length > 0 &&
          expectedRepRates.every((r) => r.unit === 'character-1k')
        ) {
          // Replicate TTS models bill per 1,000 input characters / input tokens (criteria-free input metric)
          const ttsFlatTier = extracted.tiers.find(
            (t) =>
              Object.keys(t.criteria).length === 0 &&
              Boolean(t.metric) &&
              /(?:char|token)/i.test(t.metric) &&
              !/(?:video|image|second|duration|megapixel)/i.test(t.metric),
          );
          if (ttsFlatTier) {
            liveRates['*'] = ttsFlatTier.priceMicros;
          }
        } else {
          const compatibleFlatTier = extracted.tiers.find(
            (t) =>
              Object.keys(t.criteria).length === 0 &&
              isReplicateFlatMetricCompatible(expectedRepRates, t.metric),
          );
          if (compatibleFlatTier) {
            liveRates['*'] = compatibleFlatTier.priceMicros;
          }
        }
        let nullResPriceMicros: number | null = null;
        const QUALITY_VARIANTS = new Set(['low', 'medium', 'high', 'xhigh', 'max', 'auto']);
        for (const tier of extracted.tiers) {
          if (tier.metric && /input/i.test(tier.metric)) continue;
          if (
            expectedRepRates.length > 0 &&
            !isReplicateFlatMetricCompatible(expectedRepRates, tier.metric)
          ) {
            continue;
          }
          const variant = (
            tier.criteria['model variant'] ??
            tier.criteria['variant'] ??
            ''
          ).toLowerCase();
          const variantIsQuality = QUALITY_VARIANTS.has(variant);
          const isVideoIn = isReplicateVideoInputCriteria(tier.criteria, variant);
          if (
            variant &&
            !variantIsQuality &&
            !isVideoIn &&
            !/non_video_in|no[-_]?video|standard|default|text|without/i.test(variant)
          ) {
            continue;
          }
          const hasTargetResKey =
            'target resolution' in tier.criteria || 'resolution' in tier.criteria;
          const resRaw =
            tier.criteria['target resolution'] ??
            tier.criteria['resolution'] ??
            tier.criteria['size'] ??
            '';
          const qualityRaw = tier.criteria['quality'] ?? (variantIsQuality ? variant : '');
          if (hasTargetResKey && (resRaw === '' || resRaw === 'null')) {
            if (!isVideoIn) nullResPriceMicros = tier.priceMicros;
            continue;
          }
          const targetMap = isVideoIn ? liveVideoInRates : liveRates;
          if (resRaw) {
            const normRes = normalizeTierKey(resRaw);
            if (qualityRaw) {
              targetMap[`${normRes}/${qualityRaw.toLowerCase()}`] = tier.priceMicros;
              if (qualityRaw.toLowerCase() === 'low' && targetMap[normRes] === undefined) {
                targetMap[normRes] = tier.priceMicros;
              }
            } else if (targetMap[normRes] === undefined) {
              targetMap[normRes] = tier.priceMicros;
            }
          } else if (qualityRaw) {
            targetMap[`*/${qualityRaw.toLowerCase()}`] = tier.priceMicros;
          }
        }
        // Replicate video-edit endpoints that bill via target_resolution=null (e.g. xai/grok-imagine-video edit)
        if (ep.operation === 'video-edit' && nullResPriceMicros !== null) {
          for (const key of Object.keys(liveRates)) {
            if (key !== '*') liveRates[key] = nullResPriceMicros;
          }
          liveRates['*'] = nullResPriceMicros;
        }
        const cmp = compareResolutionRateMaps(route, providerId, ep.url, liveRates, {
          ...(ep.operation ? { operation: ep.operation } : {}),
          ratesToCheck: expectedRepRates,
        });
        checkedRates += cmp.checked;
        findings.push(...cmp.findings);
        for (const [tier, expectedMicros] of Object.entries(expectedVideoInRates)) {
          const liveMicros = liveVideoInRates[tier];
          const tierLabel = `${tier} (video input)`;
          if (liveMicros === undefined) {
            findings.push({
              providerId,
              routeId: route.id,
              modelId: route.modelId,
              ...(ep.operation ? { operation: ep.operation } : {}),
              kind: 'parse-error',
              severity: 'error',
              tier: tierLabel,
              catalogValue: formatMicrosUsd(expectedMicros),
              liveValue: '(missing)',
              sourceUrl: ep.url,
              message: `Missing live Replicate video-input pricing evidence for tier "${tier}".`,
            });
            continue;
          }
          checkedRates += 1;
          if (!approxEqualMicros(expectedMicros, liveMicros)) {
            findings.push({
              providerId,
              routeId: route.id,
              modelId: route.modelId,
              ...(ep.operation ? { operation: ep.operation } : {}),
              kind: 'rate-drift',
              severity: 'drift',
              tier: tierLabel,
              catalogValue: formatMicrosUsd(expectedMicros),
              liveValue: formatMicrosUsd(liveMicros),
              sourceUrl: ep.url,
              message: `Catalog video-input rate ${formatMicrosUsd(expectedMicros)} differs from live rate ${formatMicrosUsd(liveMicros)} at tier "${tier}".`,
            });
          }
        }
        if (cmp.checked === 0 && cmp.findings.length === 0) {
          // Fallback for token/metric-only Replicate pages with no exact outputRates
          const liveDollars = extracted.tiers.map((t) => t.priceUsd);
          const sCmp = verifySummaryNumbersAgainstLive(route, providerId, ep.url, liveDollars);
          checkedRates += sCmp.checked;
          findings.push(...sCmp.findings);
        }
      }
    } else if (providerId === 'fal') {
      const routeBaseTokenComponents = parseCatalogTokenComponentRates(
        route.publishedPricing?.summary ?? '',
      );
      const verifiedFalRouteTokenComponents = new Set<string>();
      const expectedHybridTokenComponents = new Map<
        string,
        { component: string; usdPerMillion: number; label: string; url: string }
      >();
      const verifiedHybridTokenComponents = new Set<string>();
      let checkedSharedFalTokenEndpoint = false;
      let falPrimaryTokenUrl = '';
      const falEndpoints = falEndpointUrlsForRoute(route);
      const falModelPrices: FalPricePage[] = [];

      for (const ep of falEndpoints) {
        if (!checkedUrls.includes(ep.url)) checkedUrls.push(ep.url);
        const doc = sourceBodies.get(ep.url);
        if (!doc || doc.error) {
          recordError(ep.url, 'fetch-error', doc?.error ?? `Failed to fetch ${ep.url}`);
          continue;
        }
        const extracted = ep.url.endsWith('/llms.txt')
          ? extractFalWorldPricing(doc.body)
          : extractFalModelPricing(doc.body);
        if (extracted.removed) {
          findings.push({
            providerId,
            routeId: route.id,
            modelId: route.modelId,
            ...(ep.operation ? { operation: ep.operation } : {}),
            kind: 'removed',
            severity: 'drift',
            sourceUrl: ep.url,
            message: `fal endpoint ${ep.url} is marked removed: true.`,
          });
          continue;
        }
        if (extracted.deprecated) {
          if (routeAcknowledgesDeprecation(route)) {
            notes.push(`fal deprecation acknowledged for ${ep.url}`);
          } else {
            findings.push({
              providerId,
              routeId: route.id,
              modelId: route.modelId,
              ...(ep.operation ? { operation: ep.operation } : {}),
              kind: 'deprecation-undocumented',
              severity: 'warning',
              sourceUrl: ep.url,
              message: `fal endpoint ${ep.url} is marked deprecated: true without catalog notice.`,
            });
          }
        }

        const opPublished = ep.operation
          ? route.operationCapabilities?.[ep.operation]?.publishedPricing
          : undefined;
        const effectivePublished = opPublished ?? route.publishedPricing;
        const exactOpRates = collectExpectedExactRates(route, ep.operation, effectivePublished);
        const isHybridPerSecondSummary = /^output\s+video:/i.test(
          effectivePublished?.summary ?? '',
        );
        const allOpRates =
          exactOpRates.length > 0
            ? exactOpRates
            : isHybridPerSecondSummary ||
                (Object.keys(extracted.resolutionRatesMicros).length > 0 &&
                  extracted.denominatedTokenRates.length === 0)
              ? collectExpectedExactRates(route, ep.operation, effectivePublished, true)
              : [];

        if (
          extracted.pricingInfoOverride !== null &&
          extracted.denominatedTokenRates.length === 0 &&
          allOpRates.length > 0 &&
          allOpRates.every((rate) => rate.unit === 'model')
        ) {
          const prices = extractFalModelPrices(extracted.pricingInfoOverride);
          if (!prices) {
            recordError(
              ep.url,
              'parse-error',
              `Could not read the price of one 3D model in fal's sentence: "${extracted.pricingInfoOverride.replace(/\*\*/g, '')}"`,
              ep.operation,
            );
            continue;
          }
          falModelPrices.push({ ...prices, operation: ep.operation });
          const liveModelRates: Record<string, number> = {};
          for (const { resolution } of allOpRates) {
            const live = resolution ? falPriceForSize(prices, resolution) : prices.defaultMicros;
            if (live !== undefined) liveModelRates[normalizeTierKey(resolution)] = live;
          }
          // `allOpRates` takes a price from `route.rates` where it can. Customers see the published
          // one, so check that too when it is not the same.
          const publishedOnly = (effectivePublished?.outputRates ?? []).filter(
            (rate) =>
              (!ep.operation || !rate.operation || rate.operation === ep.operation) &&
              !allOpRates.some(
                (checked) =>
                  checked.resolution === rate.resolution && checked.usdMicros === rate.usdMicros,
              ),
          );
          for (const ratesToCheck of [allOpRates, publishedOnly]) {
            const cmp = compareResolutionRateMaps(route, providerId, ep.url, liveModelRates, {
              ...(ep.operation ? { operation: ep.operation } : {}),
              ratesToCheck,
            });
            checkedRates += cmp.checked;
            findings.push(...cmp.findings);
          }
          continue;
        }

        const liveRates: Record<string, number> = { ...extracted.resolutionRatesMicros };
        if (
          Object.keys(liveRates).length === 0 &&
          extracted.unitPriceUsd !== null &&
          extracted.unitPriceUsd > 0 &&
          extracted.denominatedTokenRates.length === 0
        ) {
          const flatMicros = resolveFalFlatRateMicros(
            allOpRates,
            extracted.unitPriceUsd,
            extracted.billingUnit,
            extracted.pricingInfoOverride,
          );
          if (flatMicros !== null) {
            liveRates['*'] = flatMicros;
          }
        }

        const isCombinedInputOutputBilling =
          ep.operation === 'video-edit' &&
          !opPublished &&
          Boolean(
            extracted.pricingInfoOverride &&
            /billable\s+seconds?\s+equal\s+the\s+input\s+plus\s+output|billed\s+on\s+the\s+output\s+duration\s+plus\s+the\s+greater/i.test(
              extracted.pricingInfoOverride,
            ),
          );

        if (isCombinedInputOutputBilling) {
          // Endpoints like Kling 4.0 video-edit publish input+output billable-second rates ($0.094/$0.141/$0.063)
          // rather than output-only T2V rates; compare strictly by resolution key so swapped tiers cannot pass.
          const expectedCombined = parseCatalogVideoInputRates(
            route,
            allOpRates,
            effectivePublished,
          );
          const supportedOpRes = new Set(
            routeResolutionsForOperation(route, ep.operation!).map((r) => normalizeTierKey(r)),
          );
          const targetCombinedEntries = Object.entries(expectedCombined).filter(
            ([tier]) => supportedOpRes.size === 0 || supportedOpRes.has(tier),
          );
          if (targetCombinedEntries.length === 0) {
            recordError(
              ep.url,
              'parse-error',
              `Could not parse expected combined input+output video-edit rates for ${route.id}.`,
              ep.operation,
            );
          } else {
            for (const [tier, expectedMicros] of targetCombinedEntries) {
              const liveMicros = liveRates[tier] ?? liveRates['*'];
              const tierLabel = `${tier} (video input)`;
              if (liveMicros === undefined) {
                findings.push({
                  providerId,
                  routeId: route.id,
                  modelId: route.modelId,
                  ...(ep.operation ? { operation: ep.operation } : {}),
                  kind: 'parse-error',
                  severity: 'error',
                  tier: tierLabel,
                  catalogValue: formatMicrosUsd(expectedMicros),
                  liveValue: '(missing)',
                  sourceUrl: ep.url,
                  message: `Missing live fal combined input+output rate at tier "${tier}" on ${ep.url}.`,
                });
                continue;
              }
              checkedRates += 1;
              if (!approxEqualMicros(expectedMicros, liveMicros)) {
                findings.push({
                  providerId,
                  routeId: route.id,
                  modelId: route.modelId,
                  ...(ep.operation ? { operation: ep.operation } : {}),
                  kind: 'rate-drift',
                  severity: 'drift',
                  tier: tierLabel,
                  catalogValue: formatMicrosUsd(expectedMicros),
                  liveValue: formatMicrosUsd(liveMicros),
                  sourceUrl: ep.url,
                  message: `Catalog combined input+output rate ${formatMicrosUsd(expectedMicros)} differs from live rate ${formatMicrosUsd(liveMicros)} at tier "${tier}".`,
                });
              }
            }
          }
        } else if (
          allOpRates.length > 0 &&
          (Object.keys(liveRates).length > 0 ||
            isHybridPerSecondSummary ||
            extracted.denominatedTokenRates.length > 0)
        ) {
          const cmp = compareResolutionRateMaps(route, providerId, ep.url, liveRates, {
            ...(ep.operation ? { operation: ep.operation } : {}),
            ratesToCheck: allOpRates,
          });
          checkedRates += cmp.checked;
          findings.push(...cmp.findings);
          // Compare non-token input-image and input-video-second surcharges on edit / I2V / R2V endpoints
          const expectedInputSurcharges = parseCatalogInputSurcharges(
            route,
            ep.operation,
            effectivePublished,
          );
          if (expectedInputSurcharges.inputImageMicros !== null) {
            if (extracted.inputImageSurchargeMicros === null) {
              findings.push({
                providerId,
                routeId: route.id,
                modelId: route.modelId,
                ...(ep.operation ? { operation: ep.operation } : {}),
                kind: 'parse-error',
                severity: 'error',
                tier: 'input-image surcharge',
                catalogValue: formatMicrosUsd(expectedInputSurcharges.inputImageMicros),
                liveValue: '(missing)',
                sourceUrl: ep.url,
                message: `Missing live fal input-image surcharge on ${ep.url}.`,
              });
            } else {
              checkedRates += 1;
              if (
                !approxEqualMicros(
                  expectedInputSurcharges.inputImageMicros,
                  extracted.inputImageSurchargeMicros,
                )
              ) {
                findings.push({
                  providerId,
                  routeId: route.id,
                  modelId: route.modelId,
                  ...(ep.operation ? { operation: ep.operation } : {}),
                  kind: 'rate-drift',
                  severity: 'drift',
                  tier: 'input-image surcharge',
                  catalogValue: formatMicrosUsd(expectedInputSurcharges.inputImageMicros),
                  liveValue: formatMicrosUsd(extracted.inputImageSurchargeMicros),
                  sourceUrl: ep.url,
                  message: `Catalog input-image surcharge ${formatMicrosUsd(expectedInputSurcharges.inputImageMicros)} differs from live fal rate ${formatMicrosUsd(extracted.inputImageSurchargeMicros)} on ${ep.url}.`,
                });
              }
            }
          }
          if (expectedInputSurcharges.inputVideoSecondMicros !== null) {
            if (extracted.inputVideoSecondSurchargeMicros === null) {
              findings.push({
                providerId,
                routeId: route.id,
                modelId: route.modelId,
                ...(ep.operation ? { operation: ep.operation } : {}),
                kind: 'parse-error',
                severity: 'error',
                tier: 'input-video surcharge',
                catalogValue: formatMicrosUsd(expectedInputSurcharges.inputVideoSecondMicros),
                liveValue: '(missing)',
                sourceUrl: ep.url,
                message: `Missing live fal input-video surcharge on ${ep.url}.`,
              });
            } else {
              checkedRates += 1;
              if (
                !approxEqualMicros(
                  expectedInputSurcharges.inputVideoSecondMicros,
                  extracted.inputVideoSecondSurchargeMicros,
                )
              ) {
                findings.push({
                  providerId,
                  routeId: route.id,
                  modelId: route.modelId,
                  ...(ep.operation ? { operation: ep.operation } : {}),
                  kind: 'rate-drift',
                  severity: 'drift',
                  tier: 'input-video surcharge',
                  catalogValue: formatMicrosUsd(expectedInputSurcharges.inputVideoSecondMicros),
                  liveValue: formatMicrosUsd(extracted.inputVideoSecondSurchargeMicros),
                  sourceUrl: ep.url,
                  message: `Catalog input-video surcharge ${formatMicrosUsd(expectedInputSurcharges.inputVideoSecondMicros)} differs from live fal rate ${formatMicrosUsd(extracted.inputVideoSecondSurchargeMicros)} on ${ep.url}.`,
                });
              }
            }
          }
          // For hybrid per-second + input-token routes (e.g. fal Gemini Omni 1.2 Flash),
          // verify denominated token surcharges on every endpoint that publishes them AND
          // require every expected hybrid surcharge component to be verified on at least one endpoint
          // (so dropping the input-token surcharge clause across the route cannot silently pass).
          if (isHybridPerSecondSummary) {
            const expectedTokenComponents = parseCatalogTokenComponentRates(
              effectivePublished?.summary ?? '',
            );
            if (opPublished) {
              // Operation-level hybrid override must verify its own token surcharges directly on this endpoint.
              if (expectedTokenComponents.length > 0) {
                const tokenCmp = compareComponentTokenRates(
                  route,
                  providerId,
                  ep.url,
                  expectedTokenComponents,
                  extracted.tokenRatesPerMillionUsd,
                  ep.operation,
                );
                checkedRates += tokenCmp.checked;
                findings.push(...tokenCmp.findings);
              }
            } else {
              for (const ec of expectedTokenComponents) {
                if (!expectedHybridTokenComponents.has(ec.component)) {
                  expectedHybridTokenComponents.set(ec.component, { ...ec, url: ep.url });
                }
              }
              if (
                expectedTokenComponents.length > 0 &&
                extracted.denominatedTokenRates.length > 0
              ) {
                const tokenCmp = compareComponentTokenRates(
                  route,
                  providerId,
                  ep.url,
                  expectedTokenComponents,
                  extracted.tokenRatesPerMillionUsd,
                  ep.operation,
                );
                checkedRates += tokenCmp.checked;
                findings.push(...tokenCmp.findings);
                for (const ec of expectedTokenComponents) {
                  if (extracted.tokenRatesPerMillionUsd[ec.component] !== undefined) {
                    verifiedHybridTokenComponents.add(ec.component);
                  }
                }
              }
            }
          }
        } else if (extracted.denominatedTokenRates.length > 0) {
          // Compare EVERY fal token endpoint separately against its effective operation pricing
          // using strict component matching (never falling back to an unordered numeric pool).
          if (!falPrimaryTokenUrl) falPrimaryTokenUrl = ep.url;
          const hasOpOverride = Boolean(opPublished);
          const expectedBase = opPublished
            ? parseCatalogTokenComponentRates(opPublished.summary)
            : routeBaseTokenComponents;
          const expectedForEp = selectTokenComponentsForEndpoint(
            route,
            ep.operation,
            expectedBase,
            extracted.tokenRatesPerMillionUsd,
            hasOpOverride,
          );
          if (expectedForEp.length === 0) {
            recordError(
              ep.url,
              'parse-error',
              `Could not parse expected token rates from catalog summary for ${route.id}${ep.operation ? ` (${ep.operation})` : ''}.`,
              ep.operation,
            );
          } else {
            if (!hasOpOverride) checkedSharedFalTokenEndpoint = true;
            const cmp = compareComponentTokenRates(
              route,
              providerId,
              ep.url,
              expectedForEp,
              extracted.tokenRatesPerMillionUsd,
              ep.operation,
            );
            checkedRates += cmp.checked;
            findings.push(...cmp.findings);
            for (const ec of expectedForEp) {
              if (extracted.tokenRatesPerMillionUsd[ec.component] !== undefined) {
                verifiedFalRouteTokenComponents.add(ec.component);
              }
            }
          }
        } else {
          // Verify variable-stem per-audio-minute fal endpoints (e.g. Seed Audio 1.5 stem separation:
          // "$0.05 per audio minute per returned stem") strictly against live `billing_unit: "minutes"`
          // + `unitPriceUsd` and per-stem prose rather than falling through to a false parse-error.
          const stemPerMinMatch = (effectivePublished?.summary ?? '').match(
            /\$(\d+(?:\.\d+)?)\s*(?:per|\/)\s*(?:audio\s+)?minute\s+per\s+(?:returned\s+)?stem/i,
          );
          if (stemPerMinMatch?.[1]) {
            const expectedUsd = Number(stemPerMinMatch[1]);
            const bu = (extracted.billingUnit ?? '').trim().toLowerCase();
            const overridePlain = (extracted.pricingInfoOverride ?? '')
              .replace(/\*\*/g, '')
              .replace(/`/g, '')
              .replace(/\s+/g, ' ');
            const overrideRateMatch = overridePlain.match(
              /\$(\d+(?:\.\d+)?)\s*(?:per|\/)\s*(?:audio\s+)?minute(?:\s+of\s+audio)?\s+(?:for\s+each|per)\s+(?:returned\s+)?stem/i,
            );
            const overrideRateUsd = overrideRateMatch?.[1] ? Number(overrideRateMatch[1]) : null;
            const hasStemMinuteUnit =
              /^minutes?$/.test(bu) &&
              extracted.unitPriceUsd !== null &&
              Number.isFinite(extracted.unitPriceUsd) &&
              extracted.unitPriceUsd > 0 &&
              overrideRateUsd !== null &&
              Number.isFinite(overrideRateUsd) &&
              overrideRateUsd > 0;
            if (!hasStemMinuteUnit || !Number.isFinite(expectedUsd) || expectedUsd <= 0) {
              recordError(
                ep.url,
                'parse-error',
                `fal endpoint ${ep.url} missing expected per-minute per-stem pricing evidence.`,
                ep.operation,
              );
            } else {
              const expectedMicros = usdToMicros(expectedUsd);
              const liveMicros = usdToMicros(extracted.unitPriceUsd!);
              const overrideMicros = usdToMicros(overrideRateUsd!);
              if (!approxEqualMicros(overrideMicros, liveMicros)) {
                recordError(
                  ep.url,
                  'parse-error',
                  `fal endpoint ${ep.url} has conflicting per-minute per-stem billing metadata (${formatMicrosUsd(liveMicros)}) and pricing override (${formatMicrosUsd(overrideMicros)}).`,
                  ep.operation,
                );
              } else {
                checkedRates += 1;
                if (!approxEqualMicros(expectedMicros, liveMicros)) {
                  findings.push({
                    providerId,
                    routeId: route.id,
                    modelId: route.modelId,
                    ...(ep.operation ? { operation: ep.operation } : {}),
                    kind: 'rate-drift',
                    severity: 'drift',
                    tier: 'per audio minute per stem',
                    catalogValue: `${formatMicrosUsd(expectedMicros)}/min/stem`,
                    liveValue: `${formatMicrosUsd(liveMicros)}/min/stem`,
                    sourceUrl: ep.url,
                    message: `Catalog per-minute per-stem rate ${formatMicrosUsd(expectedMicros)} differs from live fal rate ${formatMicrosUsd(liveMicros)} on ${ep.url}.`,
                  });
                }
              }
            }
          } else {
            // HTTP 200 without recognizable inline RSC pricing data must NOT mark a priced route verified.
            recordError(
              ep.url,
              'parse-error',
              `fal endpoint ${ep.url} returned HTTP ${doc.httpStatus} without recognizable inline pricing data.`,
              ep.operation,
            );
          }
        }
      }

      // The rates hold a 3D model's default price only. Its other prices and its extras are in the
      // text that customers read, so check that text against all of fal's sentences.
      if (falModelPrices.length === falEndpoints.length) {
        const listed = compareListedPrices(
          route.publishedPricing?.summary ?? '',
          falModelPrices,
          formatMicrosUsd,
        );
        checkedRates += listed.checked;
        for (const { kind, catalog, live } of listed.mismatches) {
          if (findings.some((finding) => finding.catalogValue === catalog)) continue;
          findings.push({
            providerId,
            routeId: route.id,
            modelId: route.modelId,
            ...(kind === 'different'
              ? { kind: 'rate-drift', severity: 'drift' }
              : { kind: 'parse-error', severity: 'error' }),
            tier: 'listed price',
            catalogValue: catalog,
            liveValue: live ?? '(missing)',
            sourceUrl: falEndpoints[0]!.url,
            message:
              kind === 'different'
                ? `The catalog text says ${catalog}, and fal's pages say ${live}.`
                : `The catalog text says ${catalog} for an extra that fal's pages do not name.`,
          });
        }
      }

      // Ensure every expected hybrid surcharge component (e.g. Gemini Omni 1.2 Flash +$1.50/1M input)
      // was verified by at least one endpoint so omitted surcharges cannot silently pass.
      for (const ec of expectedHybridTokenComponents.values()) {
        if (!verifiedHybridTokenComponents.has(ec.component)) {
          findings.push({
            providerId,
            routeId: route.id,
            modelId: route.modelId,
            kind: 'parse-error',
            severity: 'error',
            tier: ec.label,
            catalogValue: `$${ec.usdPerMillion}/1M`,
            liveValue: '(missing)',
            sourceUrl: ec.url,
            message: `Missing live fal token surcharge for component "${ec.label}" (${ec.component}).`,
          });
        }
      }

      // Ensure every shared route-level token component (including deferred video-input / image-input
      // surcharges) was verified by at least one endpoint on this route.
      if (checkedSharedFalTokenEndpoint) {
        const routeResolutions = new Set(
          route.operations.flatMap((op) =>
            routeResolutionsForOperation(route, op).map((res) => normalizeTierKey(res)),
          ),
        );
        for (const ec of routeBaseTokenComponents) {
          if (!isTokenComponentResolutionSupported(routeResolutions, ec.component)) continue;
          if (!verifiedFalRouteTokenComponents.has(ec.component)) {
            findings.push({
              providerId,
              routeId: route.id,
              modelId: route.modelId,
              kind: 'parse-error',
              severity: 'error',
              tier: ec.label,
              catalogValue: `$${ec.usdPerMillion}/1M`,
              liveValue: '(missing)',
              sourceUrl: falPrimaryTokenUrl || route.pricingSource.url,
              message: `Missing live fal token rate for component "${ec.label}" (${ec.component}) across all endpoints.`,
            });
          }
        }
      }
    } else {
      recordError(
        route.pricingSource.url,
        'parse-error',
        `No pricing audit extractor is registered for provider "${providerId}".`,
      );
    }

    // Safety invariant: a route with zero checked rates and no existing findings must never pass as verified.
    if (checkedRates === 0 && findings.length === 0 && pricesConfirmedOn === null) {
      recordError(
        checkedUrls[0] ?? route.pricingSource.url,
        'parse-error',
        `No catalog pricing rates were verified for ${route.id}.`,
      );
    }

    if (providerId === 'fal') {
      const urls = falNoticeUrlsForRoute(route);
      const pages: Array<{ url: string; dates: Array<string | null> }> = [];
      for (const url of urls) {
        const dates = falRemovalDates.get(url);
        if (dates) {
          pages.push({ url, dates });
        } else if (dates === null) {
          // One line is enough when fal has changed every page.
          if (!falShowsNotices && reportedMissingNotices) continue;
          reportedMissingNotices = true;
          recordError(
            url,
            'parse-error',
            `Could not find fal's notices on ${falShowsNotices ? 'this page' : 'any page'}, so a removal date would be missed.`,
          );
        } else if (!checkedUrls.includes(url)) {
          recordError(url, 'fetch-error', sourceBodies.get(url)?.error ?? `Could not read ${url}`);
        }
        if (!checkedUrls.includes(url)) checkedUrls.push(url);
      }
      const finding = findFalRemovalDate(route, pages, pages.length === urls.length);
      if (finding) findings.push(finding);
    }

    const hasError = findings.some((f) => f.severity === 'error');
    const hasDrift = findings.some((f) => f.severity === 'drift');
    const hasWarning = findings.some((f) => f.severity === 'warning');
    const status: RouteAuditResult['status'] = hasError
      ? 'error'
      : hasDrift
        ? 'drift'
        : hasWarning
          ? 'warning'
          : pricesConfirmedOn !== null
            ? 'unchanged'
            : 'verified';

    routeResults.push({
      routeId: route.id,
      modelId: route.modelId,
      providerId,
      deploymentId: route.deploymentId,
      status,
      ...(pricesConfirmedOn !== null ? { pricesConfirmedOn } : {}),
      checkedUrls,
      checkedRates,
      findings,
      notes,
    });
    allFindings.push(...findings);
  }

  const verifiedRoutes = routeResults.filter((r) => r.status === 'verified').length;
  const unchangedRoutes = routeResults.filter((r) => r.status === 'unchanged').length;
  const driftedRoutes = routeResults.filter((r) => r.status === 'drift').length;
  const warningRoutes = routeResults.filter((r) => r.status === 'warning').length;
  const errorRoutes = routeResults.filter((r) => r.status === 'error').length;

  return {
    version: 1,
    checkedAt,
    summary: {
      totalRoutes: routeResults.length,
      verifiedRoutes,
      unchangedRoutes,
      driftedRoutes,
      warningRoutes,
      errorRoutes,
      providersChecked: activeProviders,
      urlsFetched: sources.length,
      fetchErrors: sources.filter((s) => Boolean(s.error)).length,
      driftCount: allFindings.filter((f) => f.severity === 'drift').length,
      warningCount: allFindings.filter((f) => f.severity === 'warning').length,
    },
    sources,
    findings: allFindings,
    routes: routeResults,
  };
}

export function formatPricingAuditMarkdown(report: PricingAuditReport): string {
  const { summary } = report;
  const lines: string[] = [
    `# OpenGen Provider Pricing Audit (${report.checkedAt})`,
    '',
    `- **Routes audited:** ${summary.totalRoutes} across ${summary.providersChecked.length} providers (${summary.providersChecked.join(', ')})`,
    `- **URLs fetched:** ${summary.urlsFetched} (${summary.fetchErrors} fetch errors)`,
    `- **Verified clean:** ${summary.verifiedRoutes} | **Unchanged:** ${summary.unchangedRoutes} | **Drift:** ${summary.driftedRoutes} | **Warnings:** ${summary.warningRoutes} | **Errors:** ${summary.errorRoutes}`,
    '',
  ];

  if (report.findings.length === 0 && summary.unchangedRoutes === 0) {
    lines.push(
      'All audited catalog routes match live primary-source provider pricing with zero detected drift.',
    );
    lines.push('');
    return lines.join('\n');
  }

  const findingsTable = (findings: readonly PricingAuditFinding[]) => [
    '| Provider | Route | Kind | Tier | Catalog | Live | Source |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...findings.map(
      (f) =>
        `| ${f.providerId} | \`${f.routeId}\`${f.operation ? ` (${f.operation})` : ''} | ${f.kind} | ${f.tier ?? '—'} | ${f.catalogValue ?? '—'} | ${f.liveValue ?? '—'} | [source](${f.sourceUrl}) |`,
    ),
  ];
  const isNotice = (f: PricingAuditFinding) => f.severity === 'warning' || f.kind === 'removed';
  const removals = report.findings.filter((f) => f.kind === 'removal-date');
  const drift = report.findings.filter(
    (f) => f.severity === 'drift' && !isNotice(f) && f.kind !== 'removal-date',
  );
  const notices = report.findings.filter(isNotice);

  // The daily job copies the lines of this section into its comment on the issue.
  if (removals.length > 0) {
    lines.push('## Removal dates to update', '');
    for (const f of removals) {
      lines.push(`- \`${f.routeId}\`: ${f.message} [source](${f.sourceUrl})`);
    }
    lines.push('');
  }
  lines.push('## Price differences', '');
  lines.push(...(drift.length > 0 ? findingsTable(drift) : ['No price differences found.']), '');
  if (notices.length > 0) lines.push('## Provider notices', '', ...findingsTable(notices), '');

  const unchanged = new Map<string, { providerId: string; since: string; routes: number }>();
  for (const { status, providerId, pricesConfirmedOn: since } of report.routes) {
    if (status !== 'unchanged' || !since) continue;
    const key = `${providerId} ${since}`;
    unchanged.set(key, { providerId, since, routes: (unchanged.get(key)?.routes ?? 0) + 1 });
  }
  if (unchanged.size > 0) {
    lines.push(
      '## Starting prices without a change',
      '',
      'The provider publishes one starting price per model. That price, the list price and the discount have not changed since we recorded them. The date is the last day on which our full prices were confirmed. A later change to a single resolution or option would not show here.',
      '',
      '| Provider | Routes | Full prices confirmed |',
      '| --- | --- | --- |',
      ...[...unchanged.values()].map(
        (row) => `| ${row.providerId} | ${row.routes} | ${row.since} |`,
      ),
      '',
    );
  }

  // One line for each page: when a provider rewrites it, every route that uses it fails at once.
  const unread = new Map<string, PricingAuditFinding[]>();
  for (const f of report.findings) {
    if (f.severity !== 'error') continue;
    const key = `${f.providerId} ${f.sourceUrl}`;
    unread.set(key, [...(unread.get(key) ?? []), f]);
  }
  if (unread.size > 0) {
    lines.push(
      '## Prices that could not be checked',
      '',
      'These are not price differences: the check could not read the page, or not find the price on it.',
      '',
      '| Provider | Routes | First reason | Source |',
      '| --- | --- | --- | --- |',
    );
    for (const [first, ...rest] of unread.values()) {
      const routes = new Set([first!, ...rest].map((f) => f.routeId));
      lines.push(
        `| ${first!.providerId} | ${routes.size} | ${first!.message.replace(/\s+/g, ' ').replaceAll('|', '\\|')} | [source](${first!.sourceUrl}) |`,
      );
    }
    lines.push('', '<details><summary>Routes that could not be checked</summary>', '');
    for (const routeId of new Set([...unread.values()].flat().map((f) => f.routeId))) {
      lines.push(`- \`${routeId}\``);
    }
    lines.push('', '</details>');
  }
  lines.push('');
  return lines.join('\n');
}
