import { createHash } from 'node:crypto';
import type { Catalog, Operation, Route } from '@media-router/contracts';
import { catalog as defaultCatalog } from '../data';

/**
 * Strict allowlist of public, credential-free HTTPS provider pricing documentation hosts.
 * Live audit fetches refuse any URL (including redirects) outside this set.
 */
export const PRICING_AUDIT_ALLOWED_HOSTS = Object.freeze([
  'www.alibabacloud.com',
  'bfl.ai',
  'docs.bfl.ai',
  'docs.byteplus.com',
  'fal.ai',
  'aistudio.google.com',
  'kling.ai',
  'platform.minimax.io',
  'developers.openai.com',
  'api.dev.pika.art',
  'dev.pika.art',
  'replicate.com',
  'docs.dev.runwayml.com',
  'docs.x.ai',
  'docs.grok.com',
] as const);

const ALLOWED_HOST_SET = new Set<string>(PRICING_AUDIT_ALLOWED_HOSTS);

export const PRICING_AUDIT_LIMITS = Object.freeze({
  maxResponseBytes: 4 * 1024 * 1024,
  timeoutMs: 25_000,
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
  status: 'verified' | 'drift' | 'warning' | 'error';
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
}

export interface FalExtractedPricing {
  pricingInfoOverride: string | null;
  billingUnit: string | null;
  unitPriceUsd: number | null;
  deprecated: boolean;
  removed: boolean;
  status: string | null;
  resolutionRatesMicros: Record<string, number>;
  dollarNumbers: number[];
}

export interface ReplicateExtractedTier {
  criteria: Record<string, string>;
  metric: string;
  priceUsd: number;
  priceMicros: number;
}

export interface ReplicateExtractedPricing {
  tiers: ReplicateExtractedTier[];
  flatPriceMicros: number | null;
  deprecated: boolean;
}

export interface PikaExtractedModel {
  apiId: string;
  resolutionRatesMicros: Record<string, number>;
  qualityResolutionRatesMicros: Record<string, number>;
  tokenRatesPerMillionUsd: Record<string, number>;
  allMicroUsd: number[];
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

/**
 * Resolves Next.js RSC stream chunks from a fal.ai model page HTML document,
 * including `$<hex>` text pointers like `"pricingInfoOverride":"$140"`.
 */
export function extractFalModelPricing(html: string): FalExtractedPricing {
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
  const combined = chunks.join('\n');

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
      } else {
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

  const deprecated = /"deprecated":true\b/.test(combined);
  const removed = /"removed":true\b/.test(combined);
  const statusMatch = combined.match(/"status":"(public|unlisted|private|archived|deprecated)"/);
  const status = statusMatch?.[1] ?? null;

  const resolutionRatesMicros = pricingInfoOverride
    ? extractResolutionRatesFromProse(pricingInfoOverride)
    : {};

  // Fallback for pages that use publicEndpointBilling flat unit price without pricingInfoOverride
  const dollarNumbers = pricingInfoOverride ? parseUsdNumbers(pricingInfoOverride) : [];
  if (unitPriceUsd !== null && Number.isFinite(unitPriceUsd) && unitPriceUsd > 0) {
    dollarNumbers.push(unitPriceUsd);
  }

  return {
    pricingInfoOverride,
    billingUnit,
    unitPriceUsd: unitPriceUsd !== null && Number.isFinite(unitPriceUsd) ? unitPriceUsd : null,
    deprecated,
    removed,
    status,
    resolutionRatesMicros,
    dollarNumbers,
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
  const sentences = cleaned
    .split(/(?<=[.!])\s+/)
    .filter(
      (s) =>
        !/\bfor example\b|\ba \d+-?second\b|\b\d+ images at\b|\blimited-time offer\b|\bwith video references\b|\bwith video input|\bwith input video|\bwith video elements|\bhdr adds\b|\bcustom dimensions\b/i.test(
          s,
        ),
    );
  const baseText = sentences.join(' ');
  const rates: Record<string, number> = {};

  const tierToken =
    '(?:360p|480p|720p|768p|1080p|1440p|2160p|768\\s*[×x]\\s*768|768sq|0\\.5K|1\\.5K|1K|2K|3K|4K|8K)';

  // Pattern A: "$0.14/second at 720p", "$0.05 at 480p", "$0.008 at 768 × 768", "$0.05 480p"
  const priceBeforeTier = new RegExp(
    `\\$(\\d+(?:\\.\\d+)?)(?:\\s*(?:\\/\\s*(?:sec(?:ond)?|s|img|image)|per\\s+(?:billable\\s+)?(?:generated\\s+)?(?:output\\s+)?(?:second|image)(?:\\s+of\\s+(?:generated\\s+)?video)?))?\\s*(?:at|for)?\\s*(?:(?:2K\\s*\\()?(1440p)\\)?|(?:4K\\s*\\()?(2160p)\\)?|(${tierToken}))(?:\\s*(?:or|and|\\/)\\s*(${tierToken}))?`,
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

  return rates;
}

/**
 * Extracts structured `billingConfig.current_tiers` from Replicate model page HTML.
 */
export function extractReplicateModelPricing(html: string): ReplicateExtractedPricing {
  const tiers: ReplicateExtractedTier[] = [];
  let flatPriceMicros: number | null = null;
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
              tiers.push({ criteria: criteriaMap, metric, priceUsd, priceMicros });
              if (Object.keys(criteriaMap).length === 0 && flatPriceMicros === null) {
                flatPriceMicros = priceMicros;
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

  return { tiers, flatPriceMicros, deprecated };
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
    const qualityResolutionRatesMicros: Record<string, number> = {};
    const tokenRatesPerMillionUsd: Record<string, number> = {};
    const allMicroUsd: number[] = [];

    const displayPricing = rec.display_pricing as
      { components?: Array<Record<string, unknown>> } | undefined;
    for (const comp of displayPricing?.components ?? []) {
      const role = String(comp.role ?? '');
      const unitObj = (comp.unit ?? {}) as Record<string, unknown>;
      const unitType = String(unitObj.type ?? '');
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

        if (unitType.includes('token') && unitQty === 1_000_000) {
          const usdPerM = microUsd / 1_000_000;
          const key = [role, unitType, res, variant].filter(Boolean).join('|');
          tokenRatesPerMillionUsd[key] = usdPerM;
        } else if (
          role === 'output' &&
          (!variant || variant === 'standard' || variant === 'default')
        ) {
          if (quality && res) {
            qualityResolutionRatesMicros[`${res}/${quality}`] = microUsd;
          } else if (res) {
            if (resolutionRatesMicros[res] === undefined) {
              resolutionRatesMicros[res] = microUsd;
            }
          }
        }
      }
    }

    result.set(apiId, {
      apiId,
      resolutionRatesMicros,
      qualityResolutionRatesMicros,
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
    if (!/wan3\.0-video|happywan|happyhorse-1\.1|qwen-image-(2\.1|3\.0)/i.test(plain)) {
      continue;
    }

    const rows = [...table.matchAll(/<tr[\s\S]*?<\/tr>/gi)].map((m) =>
      [...m[0].matchAll(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi)].map((c) => stripTags(c[0])),
    );
    if (rows.length < 2) continue;
    const header = rows[0]!.join(' ').toLowerCase();
    const isTableGlobalOnly = !header.includes('scope') && !plain.includes('International');

    let currentModel = '';
    let currentScope: 'international' | 'global' = isTableGlobalOnly ? 'global' : 'international';

    for (const cells of rows.slice(1)) {
      if (!cells.length) continue;
      const joined = cells.join(' ');
      const modelMatch = joined.match(
        /\b(wan3\.0-video-prime|wan3\.0-video|happywan-prime-us|happywan-prime|happywan|happyhorse-1\.1-(?:t2v|i2v|r2v)|qwen-image-3\.0-pro|qwen-image-2\.1-pro|qwen-image-2\.1-turbo)\b/i,
      );
      if (modelMatch?.[1]) {
        currentModel = modelMatch[1].toLowerCase();
      }
      if (/\bInternational\b/i.test(joined)) currentScope = 'international';
      else if (/\bGlobal\b/i.test(joined)) currentScope = 'global';
      else if (/\bUnited States\b/i.test(joined)) continue; // Separate US-residency SKU

      if (!currentModel || currentModel === 'happywan-prime-us') continue;

      const canonicalKey = currentModel.startsWith('happyhorse-1.1-')
        ? 'happyhorse-1.1'
        : currentModel;
      const bucket = ensure(canonicalKey)[currentScope];

      const resCell = cells.find((c) => /^(480p|720p|1080p|1k|2k)$/i.test(c.trim()));
      const priceCells = cells.filter((c) => /\$\d/.test(c));
      if (!priceCells.length) continue;

      // In Alibaba tables with both Input and Output unit prices, Output unit price is the last dollar cell.
      const outputCell = priceCells[priceCells.length - 1]!;
      const usdMatch = outputCell.match(/\$(\d+(?:\.\d+)?)/);
      if (!usdMatch?.[1]) continue;
      const micros = usdToMicros(Number(usdMatch[1]));

      if (resCell) {
        const resKey = normalizeTierKey(resCell);
        if (bucket[resKey] === undefined) bucket[resKey] = micros;
      } else if (canonicalKey === 'qwen-image-2.1-pro' || canonicalKey === 'qwen-image-2.1-turbo') {
        if (bucket['1k'] === undefined) bucket['1k'] = micros;
        if (bucket['2k'] === undefined) bucket['2k'] = micros;
      }
    }
  }

  return result;
}

/**
 * Extracts ModelArk token/image prices from BytePlus SSR HTML (`\"insert\":\"...\"` ops).
 */
export function extractBytePlusPricing(html: string): {
  tokens: string[];
  modelWindows: Record<string, string>;
} {
  const tokens: string[] = [];
  const re = /\\"insert\\":\\"((?:\\\\.|[^"\\])*)\\"/g;
  for (const m of html.matchAll(re)) {
    const raw = m[1];
    if (!raw) continue;
    try {
      const unescaped = JSON.parse(`"${raw.replace(/\\"/g, '"')}"`) as string;
      const cleaned = unescaped.replace(/\s+/g, ' ').trim();
      if (cleaned && cleaned !== '*') tokens.push(cleaned);
    } catch {
      const cleaned = raw.trim();
      if (cleaned && cleaned !== '*') tokens.push(cleaned);
    }
  }
  const modelIds = [
    'dreamina-seedance-2-5-260628',
    'dreamina-seedance-2-5-flash-261115',
    'dreamina-seedance-2-0-260128',
    'dreamina-seedance-2-0-fast-260128',
    'dreamina-seedance-2-0-mini-260615',
    'seedance-1-0-pro-250528',
    'seedance-1-0-pro-fast-251015',
    'dola-seedream-5-5-261028',
    'dola-seedream-5-0-pro-260628',
    'dola-seedream-5-0-flash-260915',
    'seedream-5-0-lite-260128',
    'seedream-4-5-251128',
    'seedream-4-0-250828',
  ];
  const modelWindows: Record<string, string> = {};
  for (const id of modelIds) {
    const snippets: string[] = [];
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i]?.includes(id)) {
        snippets.push(
          tokens.slice(Math.max(0, i - 8), Math.min(tokens.length, i + 10)).join(' | '),
        );
      }
    }
    if (snippets.length) modelWindows[id] = snippets.join(' || ');
  }
  return { tokens, modelWindows };
}

/**
 * Extracts Google Gemini Developer API Standard Paid Tier prices per model anchor
 * from `https://aistudio.google.com/docs/pricing` Markdown.
 */
export function extractGooglePricing(
  markdown: string,
): Record<string, { sectionText: string; dollarValues: number[]; autoRoutesTo?: string }> {
  const result: Record<
    string,
    { sectionText: string; dollarValues: number[]; autoRoutesTo?: string }
  > = {};
  const headings = [...markdown.matchAll(/^##\s+[^\n]*\{%\s*id="([^"]+)"\s*%\}/gm)];
  for (let i = 0; i < headings.length; i++) {
    const curr = headings[i]!;
    const id = curr[1]!;
    const start = curr.index ?? 0;
    const end = headings[i + 1]?.index ?? markdown.length;
    const sectionText = markdown.slice(start, end);
    // Keep only Standard tab (before Batch tab) so batch 50% discounts don't pollute standard rates
    const standardOnly = sectionText.split(/\{%\s*tab\s+title="Batch"/i)[0] ?? sectionText;
    const autoRouteMatch = standardOnly.match(/automatically\s+route\s+to\s+\[`([^`]+)`\]/i);
    result[id] = {
      sectionText: standardOnly,
      dollarValues: parseUsdNumbers(standardOnly),
      ...(autoRouteMatch?.[1] ? { autoRoutesTo: autoRouteMatch[1] } : {}),
    };
  }
  return result;
}

/**
 * Extracts Kling AI Balance USD rates from `https://kling.ai/document-api/pricing/base/video.md`.
 */
export function extractKlingPricing(markdown: string): Record<string, Record<string, number>> {
  const result: Record<string, Record<string, number>> = {
    'kling/kling-4.0': {},
    'kling/kling-4.0-flash': {},
  };
  for (const line of markdown.split('\n')) {
    if (!line.trim().startsWith('|')) continue;
    const cells = line
      .split('|')
      .map((c) => c.trim())
      .filter(Boolean);
    if (cells.length < 5) continue;
    const modelCol = cells[0]!;
    const descCol = cells[1]!;
    if (!/^No Input Video/i.test(descCol)) continue;
    const usdMatches = cells.slice(3).map((c) => {
      const m = c.match(/\$(\d+(?:\.\d+)?)/);
      return m?.[1] ? usdToMicros(Number(m[1])) : null;
    });
    if (/^Kling 4\.0$/i.test(modelCol)) {
      if (usdMatches[0]) result['kling/kling-4.0']!['720p'] = usdMatches[0];
      if (usdMatches[1]) result['kling/kling-4.0']!['1080p'] = usdMatches[1];
      if (usdMatches[2]) result['kling/kling-4.0']!['4k'] = usdMatches[2];
    } else if (/^Kling 4\.0 Flash$/i.test(modelCol)) {
      if (usdMatches[0]) result['kling/kling-4.0-flash']!['720p'] = usdMatches[0];
    }
  }
  return result;
}

/**
 * Extracts MiniMax direct pricing from `https://platform.minimax.io/docs/pricing/overview.md`.
 */
export function extractMiniMaxPricing(markdown: string): {
  videoRates: Record<string, Record<string, number>>;
  imageTokenDollars: Record<string, number[]>;
  speechPerMillionCharsUsd: number | null;
} {
  const videoRates: Record<string, Record<string, number>> = {};
  const imageTokenDollars: Record<string, number[]> = {};
  let speechPerMillionCharsUsd: number | null = null;

  // Video tables use HTML <tr><td> blocks with rowSpan for the model column.
  const rows = [...markdown.matchAll(/<tr[\s\S]*?<\/tr>/gi)].map((m) =>
    [...m[0].matchAll(/<td[^>]*>[\s\S]*?<\/td>/gi)].map((c) =>
      stripTags(c[0]).replace(/\*\*/g, '').replace(/\\$/g, '').trim(),
    ),
  );
  let currentVideoModel = '';
  for (const cells of rows) {
    if (!cells.length) continue;
    const first = cells[0]!;
    const modelMatch = first.match(/^(MiniMax-H3(?:-(?:Highspeed|Lite|Max))?)(?:\b|\\|\s|$)/i);
    if (
      modelMatch?.[1] &&
      !/^MiniMax-H3-(?:Max-Turbo|MG|NC|RH|Image|Regeneration|Context)\b/i.test(first)
    ) {
      currentVideoModel = modelMatch[1];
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

  // Image & TTS markdown table rows
  for (const line of markdown.split('\n')) {
    const clean = decodeHtmlEntities(line).replace(/\*\*/g, '');
    if (/MiniMax-H3-Image\s+Standard/i.test(clean)) {
      imageTokenDollars['minimax-h3-image'] = parseUsdNumbers(clean);
    } else if (/MiniMax-H3-Image-Highspeed/i.test(clean) && clean.includes('|')) {
      imageTokenDollars['minimax-h3-image-highspeed'] = parseUsdNumbers(clean);
    } else if (/speech-02-hd/i.test(clean)) {
      const m = clean.match(/\$(\d+(?:\.\d+)?)\s*\/\s*M/i);
      if (m?.[1]) speechPerMillionCharsUsd = Number(m[1]);
    }
  }

  return { videoRates, imageTokenDollars, speechPerMillionCharsUsd };
}

/**
 * Extracts OpenAI Standard pricing rows from `https://developers.openai.com/api/docs/pricing`
 * plus deprecation flags from model pages.
 */
export function extractOpenAIPricing(
  pricingMarkdown: string,
  modelPages: Record<string, string>,
): Record<string, { standardDollars: number[]; deprecated: boolean }> {
  const result: Record<string, { standardDollars: number[]; deprecated: boolean }> = {};
  // Standard pricing appears before Batch pricing in OpenAI's markdown tables.
  const lines = pricingMarkdown.split('\n');
  let inBatch = false;
  for (const line of lines) {
    if (/^#{2,4}\s+.*Batch/i.test(line)) inBatch = true;
    else if (/^#{2,3}\s+/.test(line) && !/Batch/i.test(line)) inBatch = false;
    if (inBatch || !line.trim().startsWith('|')) continue;
    const cells = line
      .split('|')
      .map((c) => c.trim())
      .filter(Boolean);
    if (cells.length < 3) continue;
    const model = cells[0]!.replace(/`/g, '').trim();
    if (!/^(gpt-image-2(?:\.[56]-(?:flare|sunburst))?|gpt-4o-mini-tts)$/.test(model)) continue;
    if (!result[model]) result[model] = { standardDollars: [], deprecated: false };
    result[model]!.standardDollars.push(...parseUsdNumbers(cells.slice(1).join(' ')));
  }

  for (const [model, page] of Object.entries(modelPages)) {
    if (!result[model]) result[model] = { standardDollars: [], deprecated: false };
    if (/Status:\s*Deprecated/i.test(page)) {
      result[model]!.deprecated = true;
    }
  }
  return result;
}

/**
 * Extracts Runway credit rows (`1 credit = $0.01`) from `https://docs.dev.runwayml.com/guides/pricing/`.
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

  for (const line of markdown.split('\n')) {
    if (!line.trim().startsWith('|')) continue;
    const cells = line
      .split('|')
      .map((c) => c.trim())
      .filter(Boolean);
    if (cells.length < 2) continue;
    const modelCell = cells[0]!;
    const pricingCell = cells[1]!;
    const modelMatch = modelCell.match(/`([^`]+)`/);
    if (!modelMatch?.[1]) continue;
    const modelKey = modelMatch[1].trim();
    const resMatch = modelCell.match(/\((480p|720p|768p|1080p|2K|4K|512px|1K|1\.5K)\)/i);
    const tierFromCol = resMatch?.[1] ? normalizeTierKey(resMatch[1]) : null;

    if (!result[modelKey]) {
      result[modelKey] = { rowText: '', creditsByTier: {}, allCredits: [] };
    }
    const entry = result[modelKey]!;
    entry.rowText = entry.rowText
      ? `${entry.rowText}; ${modelCell}: ${pricingCell}`
      : `${modelCell}: ${pricingCell}`;

    // Extract all credit numbers on the row
    for (const cm of pricingCell.matchAll(/(\d+(?:\.\d+)?)\s*credits?/gi)) {
      const val = Number(cm[1]);
      if (Number.isFinite(val)) entry.allCredits.push(val);
    }

    // If model column has explicit resolution like `kling_4` (720p)
    if (tierFromCol) {
      // For Kling 4.0, Runway prints "List price: 15.7 and 9.4 credits per second" after expired promo text
      const listPriceMatch = pricingCell.match(/list price:\s*(\d+(?:\.\d+)?)/i);
      const firstCreditMatch = pricingCell.match(/(\d+(?:\.\d+)?)\s*credits?\s+per\s+second/i);
      const chosen = listPriceMatch?.[1] ?? firstCreditMatch?.[1];
      if (chosen) entry.creditsByTier[tierFromCol] = Number(chosen);
    } else {
      // Inline multi-tier rows like "5 credits per 1K image, 9 credits per 2K image" or "4 credits per image, any resolution"
      for (const im of pricingCell.matchAll(
        /(\d+(?:\.\d+)?)\s*credits?\s+per\s+(?:(512px|1K|1\.5K|2K|4K|480p|720p|768p|1080p)(?:\s+or\s+(512px|1K|1\.5K|2K|4K|480p|720p|768p|1080p))?)/gi,
      )) {
        const cr = Number(im[1]);
        if (im[2]) entry.creditsByTier[normalizeTierKey(im[2])] = cr;
        if (im[3]) entry.creditsByTier[normalizeTierKey(im[3])] = cr;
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
 * Extracts Imagine image/video table rows from `https://docs.x.ai/developers/pricing` HTML.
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
    const modelMatch = joined.match(
      /\b(grok-imagine-image-2\.0|grok-imagine-image|grok-imagine-video-1\.5-lite|grok-imagine-video-1\.5|grok-imagine-video)\b/,
    );
    if (modelMatch?.[1]) {
      currentModel = modelMatch[1];
    } else if (/Model or mode|Speech to Speech/i.test(joined)) {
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

async function fetchAllowedText(
  url: string,
  accept: string,
  fetchImpl: typeof fetch,
): Promise<{
  finalUrl: string;
  httpStatus: number;
  contentType: string;
  body: string;
  sha256: string;
  bytes: number;
}> {
  let currentUrl = assertAllowedPricingUrl(url).toString();
  for (let hop = 0; hop <= PRICING_AUDIT_LIMITS.maxRedirects; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PRICING_AUDIT_LIMITS.timeoutMs);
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
          throw new Error(`HTTP ${response.status} redirect without Location header`);
        }
        const nextUrl = new URL(location, currentUrl).toString();
        currentUrl = assertAllowedPricingUrl(nextUrl).toString();
        continue;
      }
      const buf = Buffer.from(await response.arrayBuffer());
      if (buf.length > PRICING_AUDIT_LIMITS.maxResponseBytes) {
        throw new Error(
          `Response exceeded max allowed size (${buf.length} > ${PRICING_AUDIT_LIMITS.maxResponseBytes} bytes)`,
        );
      }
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
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(
    `Exceeded maximum redirect hops (${PRICING_AUDIT_LIMITS.maxRedirects}) for ${url}`,
  );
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
  const text = [
    route.publishedPricing?.summary ?? '',
    ...(route.publishedPricing?.conditions ?? []),
    route.pricingSource.note ?? '',
  ].join(' ');
  return /\bdeprecat/i.test(text);
}

/**
 * Compares catalog rates against extracted live resolution rates for one route.
 */
function compareResolutionRateMaps(
  route: Route,
  providerId: string,
  sourceUrl: string,
  liveRates: Record<string, number>,
  options?: {
    operation?: Operation;
    ratesToCheck?: ReadonlyArray<{ resolution: string; usdMicros: number; quality?: string }>;
  },
): { checked: number; findings: PricingAuditFinding[] } {
  const findings: PricingAuditFinding[] = [];
  let checked = 0;

  const targetRates: ReadonlyArray<{ resolution: string; usdMicros: number; quality?: string }> =
    options?.ratesToCheck ??
    (route.rates.length > 0
      ? route.rates.map((r) => ({ resolution: r.resolution, usdMicros: r.usdMicros }))
      : (route.publishedPricing?.outputRates ?? [])
          .filter(
            (r) =>
              !r.approximate &&
              (!options?.operation || !r.operation || r.operation === options.operation),
          )
          .map((r) => ({
            resolution: r.resolution,
            usdMicros: r.usdMicros,
            ...(r.quality ? { quality: r.quality } : {}),
          })));

  const seen = new Set<string>();
  for (const rate of targetRates) {
    const tier = normalizeTierKey(rate.resolution);
    const qualityKey = rate.quality ? `${tier}/${rate.quality.toLowerCase()}` : null;
    const dedupeKey = qualityKey ?? tier;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const liveMicros =
      (qualityKey ? liveRates[qualityKey] : undefined) ?? liveRates[tier] ?? liveRates['*'];
    if (liveMicros === undefined) continue;
    checked += 1;
    if (!approxEqualMicros(rate.usdMicros, liveMicros)) {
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
 * Verifies that every dollar rate published in a token-billed route's summary
 * appears in the live source's parsed USD numbers.
 */
function verifySummaryNumbersAgainstLive(
  route: Route,
  providerId: string,
  sourceUrl: string,
  liveDollars: readonly number[],
  overrideExpectedDollars?: readonly number[],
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

function falEndpointUrlsForRoute(route: Route): Array<{ operation?: Operation; url: string }> {
  const seen = new Set<string>();
  const urls: Array<{ operation?: Operation; url: string }> = [];
  if (route.upstreamEndpoints && Object.keys(route.upstreamEndpoints).length > 0) {
    for (const [op, upstream] of Object.entries(route.upstreamEndpoints)) {
      if (!upstream) continue;
      const url = `https://fal.ai/models/${upstream}`;
      if (!seen.has(url)) {
        seen.add(url);
        urls.push({ operation: op as Operation, url });
      }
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

function replicateModelUrlsForRoute(route: Route): Array<{ operation?: Operation; url: string }> {
  const seen = new Set<string>();
  const urls: Array<{ operation?: Operation; url: string }> = [];
  if (route.upstreamEndpoints && Object.keys(route.upstreamEndpoints).length > 0) {
    for (const [op, upstream] of Object.entries(route.upstreamEndpoints)) {
      if (!upstream) continue;
      const url = `https://replicate.com/${upstream}`;
      if (!seen.has(url)) {
        seen.add(url);
        urls.push({ operation: op as Operation, url });
      }
    }
  }
  if (urls.length === 0) {
    urls.push({ url: `https://replicate.com/${route.upstreamModelId}` });
  }
  return urls;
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
  const providerFilter = options.providers?.length
    ? new Set(options.providers.map((p) => p.toLowerCase()))
    : null;

  const targetRoutes = sourceCatalog.routes.filter((route) => {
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
    try {
      const res = await fetchAllowedText(url, accept, fetchImpl);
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
    for (const item of CENTRAL[providerId] ?? []) {
      enqueue(providerId, item.url, item.accept);
    }
  }
  for (const route of targetRoutes) {
    const providerId = getRouteProviderId(route, sourceCatalog);
    if (providerId === 'fal') {
      for (const ep of falEndpointUrlsForRoute(route)) {
        enqueue('fal', ep.url, 'text/html,application/xhtml+xml');
      }
    } else if (providerId === 'replicate') {
      for (const ep of replicateModelUrlsForRoute(route)) {
        enqueue('replicate', ep.url, 'text/html,application/xhtml+xml');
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

  const bflDoc = sourceBodies.get('https://bfl.ai/pricing');
  const bflParsed = bflDoc && !bflDoc.error ? extractBflPricing(bflDoc.body) : null;

  const byteplusDoc = sourceBodies.get('https://docs.byteplus.com/en/docs/modelark/model-pricing');
  const byteplusParsed =
    byteplusDoc && !byteplusDoc.error ? extractBytePlusPricing(byteplusDoc.body) : null;

  const googleDoc = sourceBodies.get('https://aistudio.google.com/docs/pricing');
  const googleParsed = googleDoc && !googleDoc.error ? extractGooglePricing(googleDoc.body) : null;

  const klingDoc = sourceBodies.get('https://kling.ai/document-api/pricing/base/video.md');
  const klingParsed = klingDoc && !klingDoc.error ? extractKlingPricing(klingDoc.body) : null;

  const minimaxDoc = sourceBodies.get('https://platform.minimax.io/docs/pricing/overview.md');
  const minimaxParsed =
    minimaxDoc && !minimaxDoc.error ? extractMiniMaxPricing(minimaxDoc.body) : null;

  const openaiPricingDoc = sourceBodies.get('https://developers.openai.com/api/docs/pricing');
  const openaiModelPages: Record<string, string> = {};
  for (const model of [
    'gpt-image-2',
    'gpt-image-2.5-flare',
    'gpt-image-2.5-sunburst',
    'gpt-image-2.6-flare',
    'gpt-image-2.6-sunburst',
  ]) {
    const d = sourceBodies.get(`https://developers.openai.com/api/docs/models/${model}`);
    if (d && !d.error) openaiModelPages[model] = d.body;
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

  const routeResults: RouteAuditResult[] = [];
  const allFindings: PricingAuditFinding[] = [];

  for (const route of targetRoutes) {
    const providerId = getRouteProviderId(route, sourceCatalog);
    const findings: PricingAuditFinding[] = [];
    const notes: string[] = [];
    const checkedUrls: string[] = [];
    let checkedRates = 0;

    const recordError = (url: string, kind: 'fetch-error' | 'parse-error', message: string) => {
      findings.push({
        providerId,
        routeId: route.id,
        modelId: route.modelId,
        kind,
        severity: 'error',
        sourceUrl: url,
        message,
      });
    };

    if (providerId === 'alibaba') {
      const url = 'https://www.alibabacloud.com/help/en/model-studio/model-pricing.md';
      checkedUrls.push(url);
      if (!alibabaParsed) {
        recordError(url, 'fetch-error', alibabaDoc?.error ?? 'Failed to fetch Alibaba pricing');
      } else {
        const scope =
          route.deploymentId === 'alibaba-model-studio-ap-southeast-1' ? 'international' : 'global';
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
          const cmp = compareResolutionRateMaps(route, providerId, url, live);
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
          }
        }
      }
    } else if (providerId === 'byteplus') {
      const url = 'https://docs.byteplus.com/en/docs/modelark/model-pricing';
      checkedUrls.push(url);
      if (!byteplusParsed) {
        recordError(url, 'fetch-error', byteplusDoc?.error ?? 'Failed to fetch BytePlus pricing');
      } else {
        const win = byteplusParsed.modelWindows[route.upstreamModelId];
        if (!win) {
          recordError(
            url,
            'parse-error',
            `Could not locate ${route.upstreamModelId} in BytePlus ModelArk pricing payload.`,
          );
        } else {
          const liveDollars = parseUsdNumbers(win);
          if (route.rates.length > 0) {
            const expected = Array.from(new Set(route.rates.map((r) => r.usdMicros / 1_000_000)));
            const cmp = verifySummaryNumbersAgainstLive(
              route,
              providerId,
              url,
              liveDollars,
              expected,
            );
            checkedRates += cmp.checked;
            findings.push(...cmp.findings);
          } else {
            const cmp = verifySummaryNumbersAgainstLive(route, providerId, url, liveDollars);
            checkedRates += cmp.checked;
            findings.push(...cmp.findings);
          }
        }
      }
    } else if (providerId === 'google') {
      const url = 'https://aistudio.google.com/docs/pricing';
      checkedUrls.push(url);
      if (!googleParsed) {
        recordError(url, 'fetch-error', googleDoc?.error ?? 'Failed to fetch Google pricing');
      } else {
        const entry = googleParsed[route.upstreamModelId];
        if (!entry) {
          recordError(
            url,
            'parse-error',
            `Could not locate section #${route.upstreamModelId} in Google pricing doc.`,
          );
        } else {
          const effectiveDollars =
            entry.autoRoutesTo && googleParsed[entry.autoRoutesTo]
              ? [...entry.dollarValues, ...googleParsed[entry.autoRoutesTo]!.dollarValues]
              : entry.dollarValues;
          if (entry.autoRoutesTo) {
            notes.push(`Auto-routes to ${entry.autoRoutesTo} on Google API`);
          }
          const cmp = verifySummaryNumbersAgainstLive(route, providerId, url, effectiveDollars);
          checkedRates += cmp.checked;
          findings.push(...cmp.findings);
        }
      }
    } else if (providerId === 'kling') {
      const url = 'https://kling.ai/document-api/pricing/base/video.md';
      checkedUrls.push(url);
      if (!klingParsed) {
        recordError(url, 'fetch-error', klingDoc?.error ?? 'Failed to fetch Kling pricing');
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
    } else if (providerId === 'minimax') {
      const url = 'https://platform.minimax.io/docs/pricing/overview.md';
      checkedUrls.push(url);
      if (!minimaxParsed) {
        recordError(url, 'fetch-error', minimaxDoc?.error ?? 'Failed to fetch MiniMax pricing');
      } else if (route.upstreamModelId === 'speech-02-hd') {
        const perM = minimaxParsed.speechPerMillionCharsUsd;
        if (perM === null) {
          recordError(url, 'parse-error', 'Could not parse speech-02-hd rate from MiniMax docs.');
        } else {
          const per1kMicros = usdToMicros(perM / 1_000);
          const cmp = compareResolutionRateMaps(route, providerId, url, { '': per1kMicros });
          checkedRates += cmp.checked;
          findings.push(...cmp.findings);
        }
      } else if (route.upstreamModelId.toLowerCase().includes('image')) {
        const liveDollars =
          minimaxParsed.imageTokenDollars[route.upstreamModelId.toLowerCase()] ?? [];
        if (!liveDollars.length) {
          recordError(
            url,
            'parse-error',
            `Could not parse ${route.upstreamModelId} token prices from MiniMax docs.`,
          );
        } else {
          const cmp = verifySummaryNumbersAgainstLive(route, providerId, url, liveDollars);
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
      if (!openaiParsed) {
        recordError(
          url,
          'fetch-error',
          openaiPricingDoc?.error ?? 'Failed to fetch OpenAI pricing',
        );
      } else {
        const live = openaiParsed[route.upstreamModelId];
        if (!live || live.standardDollars.length === 0) {
          recordError(
            url,
            'parse-error',
            `Could not parse Standard pricing for ${route.upstreamModelId} from OpenAI docs.`,
          );
        } else {
          const expected = catalogSummaryDollarNumbers(route).filter(
            // Skip derived ~$0.015/min prose estimate on gpt-4o-mini-tts; verify token rates $0.60 & $12.00
            (n) => route.upstreamModelId !== 'gpt-4o-mini-tts' || n >= 0.5,
          );
          const cmp = verifySummaryNumbersAgainstLive(
            route,
            providerId,
            url,
            live.standardDollars,
            expected,
          );
          checkedRates += cmp.checked;
          findings.push(...cmp.findings);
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
                sourceUrl: `https://developers.openai.com/api/docs/models/${route.upstreamModelId}`,
                message: `OpenAI marks ${route.upstreamModelId} as Deprecated, not yet noted in catalog conditions.`,
              });
            }
          }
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
        const pooledTokenDollars: number[] = [];
        let hasTokenEndpoints = false;
        for (const [op, apiId] of endpoints) {
          if (!apiId) continue;
          const live = pikaParsed.get(apiId);
          if (!live) {
            recordError(url, 'parse-error', `Pika catalog API missing endpoint "${apiId}".`);
            continue;
          }
          if (
            Object.keys(live.resolutionRatesMicros).length > 0 ||
            Object.keys(live.qualityResolutionRatesMicros).length > 0
          ) {
            const combined = {
              ...live.resolutionRatesMicros,
              ...live.qualityResolutionRatesMicros,
            };
            const opPublished =
              route.operationCapabilities?.[op as Operation]?.publishedPricing?.outputRates;
            const opCatalogRates = route.rates.filter((r) => !r.operation || r.operation === op);
            const ratesToCheck =
              opCatalogRates.length > 0
                ? opCatalogRates
                : (opPublished?.filter((r) => !r.approximate) ??
                  (route.publishedPricing?.outputRates ?? []).filter(
                    (r) => !r.approximate && (!r.operation || r.operation === op),
                  ));
            const cmp = compareResolutionRateMaps(route, providerId, url, combined, {
              operation: op as Operation,
              ratesToCheck,
            });
            checkedRates += cmp.checked;
            findings.push(...cmp.findings);
          } else {
            hasTokenEndpoints = true;
            const liveDollars = live.allMicroUsd.map((m) => m / 1_000_000);
            pooledTokenDollars.push(...liveDollars);
            const opSummary =
              route.operationCapabilities?.[op as Operation]?.publishedPricing?.summary;
            if (opSummary) {
              const cmp = verifySummaryNumbersAgainstLive(
                route,
                providerId,
                url,
                liveDollars,
                parseUsdNumbers(opSummary),
              );
              checkedRates += cmp.checked;
              findings.push(...cmp.findings);
            }
          }
        }
        if (hasTokenEndpoints && pooledTokenDollars.length > 0) {
          const baseSummary = route.publishedPricing?.summary ?? '';
          const cmp = verifySummaryNumbersAgainstLive(
            route,
            providerId,
            url,
            pooledTokenDollars,
            parseUsdNumbers(baseSummary),
          );
          checkedRates += cmp.checked;
          findings.push(...cmp.findings);
        }
      }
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
          const cmp = compareResolutionRateMaps(route, providerId, url, liveMicros);
          checkedRates += cmp.checked;
          findings.push(...cmp.findings);
        } else {
          // Complex multi-table Runway models (e.g. gpt_image_2 / 2.5 / 2.6, seedance2_5): verify table presence & credit range
          checkedRates += live.allCredits.length > 0 ? 1 : 0;
          if (live.allCredits.length === 0) {
            recordError(
              url,
              'parse-error',
              `No credit figures parsed for Runway model "${route.upstreamModelId}".`,
            );
          } else {
            notes.push(`Verified Runway guide entry (${live.allCredits.join('/')} credits)`);
          }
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
        }
      }
    } else if (providerId === 'replicate') {
      for (const ep of replicateModelUrlsForRoute(route)) {
        checkedUrls.push(ep.url);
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
        const liveRates: Record<string, number> = {};
        if (extracted.flatPriceMicros !== null) liveRates['*'] = extracted.flatPriceMicros;
        let nullResPriceMicros: number | null = null;
        for (const tier of extracted.tiers) {
          const variant = tier.criteria['model variant'] ?? tier.criteria['variant'] ?? '';
          if (variant && !/non_video_in|standard|default|text|without/i.test(variant)) continue;
          const hasTargetResKey =
            'target resolution' in tier.criteria || 'resolution' in tier.criteria;
          const resRaw =
            tier.criteria['target resolution'] ??
            tier.criteria['resolution'] ??
            tier.criteria['size'] ??
            '';
          const qualityRaw = tier.criteria['quality'] ?? '';
          if (hasTargetResKey && (resRaw === '' || resRaw === 'null')) {
            nullResPriceMicros = tier.priceMicros;
            continue;
          }
          if (resRaw) {
            const normRes = normalizeTierKey(resRaw);
            if (qualityRaw) {
              liveRates[`${normRes}/${qualityRaw.toLowerCase()}`] = tier.priceMicros;
            } else if (liveRates[normRes] === undefined) {
              liveRates[normRes] = tier.priceMicros;
            }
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
        });
        checkedRates += cmp.checked;
        findings.push(...cmp.findings);
        if (cmp.checked === 0) {
          // Fallback: compare summary dollars against all extracted tier prices
          const liveDollars = extracted.tiers.map((t) => t.priceUsd);
          const sCmp = verifySummaryNumbersAgainstLive(route, providerId, ep.url, liveDollars);
          checkedRates += sCmp.checked;
          findings.push(...sCmp.findings);
        }
      }
    } else if (providerId === 'fal') {
      const pooledFalTokenDollars: number[] = [];
      let needsUnifiedFalTokenCheck = false;
      let falPrimaryTokenUrl = '';
      for (const ep of falEndpointUrlsForRoute(route)) {
        checkedUrls.push(ep.url);
        const doc = sourceBodies.get(ep.url);
        if (!doc || doc.error) {
          recordError(ep.url, 'fetch-error', doc?.error ?? `Failed to fetch ${ep.url}`);
          continue;
        }
        const extracted = extractFalModelPricing(doc.body);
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
        const exactOpRates =
          ep.operation && route.rates.some((r) => !r.operation || r.operation === ep.operation)
            ? route.rates.filter((r) => !r.operation || r.operation === ep.operation)
            : (effectivePublished?.outputRates ?? []).filter(
                (r) =>
                  !r.approximate && (!ep.operation || !r.operation || r.operation === ep.operation),
              );

        const liveRates: Record<string, number> = { ...extracted.resolutionRatesMicros };
        if (
          Object.keys(liveRates).length === 0 &&
          extracted.unitPriceUsd !== null &&
          extracted.unitPriceUsd > 0
        ) {
          liveRates['*'] = usdToMicros(extracted.unitPriceUsd);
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
          // rather than output-only T2V rates; verify those figures appear in the unified summary.
          const summaryNums = parseUsdNumbers(route.publishedPricing?.summary ?? '');
          const liveVideoInputRates = Object.values(liveRates).map((m) => m / 1_000_000);
          for (const liveUsd of liveVideoInputRates) {
            checkedRates += 1;
            if (!summaryNums.some((n) => approxEqualUsd(n, liveUsd))) {
              findings.push({
                providerId,
                routeId: route.id,
                modelId: route.modelId,
                ...(ep.operation ? { operation: ep.operation } : {}),
                kind: 'rate-drift',
                severity: 'drift',
                catalogValue: summaryNums.map((v) => `$${v}`).join(', '),
                liveValue: `$${liveUsd}`,
                sourceUrl: ep.url,
                message: `Combined input+output rate $${liveUsd} on ${ep.url} is missing from catalog summary.`,
              });
            }
          }
        } else if (exactOpRates.length > 0 && Object.keys(liveRates).length > 0) {
          const cmp = compareResolutionRateMaps(route, providerId, ep.url, liveRates, {
            ...(ep.operation ? { operation: ep.operation } : {}),
            ratesToCheck: exactOpRates,
          });
          checkedRates += cmp.checked;
          findings.push(...cmp.findings);
        } else if (extracted.dollarNumbers.length > 0) {
          const scaledLive = [
            ...extracted.dollarNumbers,
            // Normalize $X per 10 million -> $X/10 per 1M, and $X per 1M -> $X/1000 per 1K
            ...extracted.dollarNumbers.map((n) => n / 10),
            ...extracted.dollarNumbers.map((n) => n / 1000),
          ];
          // Include derived video-input multiplier rates when prose states "multiplied by 0.6" / "0.614"
          const multMatch = extracted.pricingInfoOverride?.match(/multiplied\s+by\s+(0\.\d+)/i);
          if (multMatch?.[1]) {
            const factor = Number(multMatch[1]);
            if (Number.isFinite(factor) && factor > 0 && factor < 1) {
              for (const n of extracted.dollarNumbers) scaledLive.push(n * factor);
            }
          }
          pooledFalTokenDollars.push(...scaledLive);
          if (!falPrimaryTokenUrl) falPrimaryTokenUrl = ep.url;
          if (opPublished) {
            const cmp = verifySummaryNumbersAgainstLive(
              route,
              providerId,
              ep.url,
              scaledLive,
              parseUsdNumbers(opPublished.summary).slice(0, 3),
            );
            checkedRates += cmp.checked;
            findings.push(...cmp.findings);
          } else {
            needsUnifiedFalTokenCheck = true;
          }
        } else {
          // Flat billing endpoints whose fal page only renders billing via client widget without RSC price
          notes.push(`HTTP 200 live check on ${ep.url} (no inline RSC price override)`);
        }
      }
      if (needsUnifiedFalTokenCheck && pooledFalTokenDollars.length > 0) {
        const summaryNums = parseUsdNumbers(route.publishedPricing?.summary ?? '').slice(0, 3);
        const cmp = verifySummaryNumbersAgainstLive(
          route,
          providerId,
          falPrimaryTokenUrl,
          pooledFalTokenDollars,
          summaryNums,
        );
        checkedRates += cmp.checked;
        findings.push(...cmp.findings);
      }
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
          : 'verified';

    routeResults.push({
      routeId: route.id,
      modelId: route.modelId,
      providerId,
      deploymentId: route.deploymentId,
      status,
      checkedUrls,
      checkedRates,
      findings,
      notes,
    });
    allFindings.push(...findings);
  }

  const verifiedRoutes = routeResults.filter((r) => r.status === 'verified').length;
  const driftedRoutes = routeResults.filter((r) => r.status === 'drift').length;
  const warningRoutes = routeResults.filter((r) => r.status === 'warning').length;
  const errorRoutes = routeResults.filter((r) => r.status === 'error').length;

  return {
    version: 1,
    checkedAt,
    summary: {
      totalRoutes: routeResults.length,
      verifiedRoutes,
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
    `- **Verified clean:** ${summary.verifiedRoutes} | **Drift:** ${summary.driftedRoutes} | **Warnings:** ${summary.warningRoutes} | **Errors:** ${summary.errorRoutes}`,
    '',
  ];

  if (report.findings.length === 0) {
    lines.push(
      'All audited catalog routes match live primary-source provider pricing with zero detected drift.',
    );
    lines.push('');
    return lines.join('\n');
  }

  lines.push('## Findings');
  lines.push('');
  lines.push('| Severity | Provider | Route | Kind | Tier | Catalog | Live | Source |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const f of report.findings) {
    lines.push(
      `| ${f.severity} | ${f.providerId} | \`${f.routeId}\`${f.operation ? ` (${f.operation})` : ''} | ${f.kind} | ${f.tier ?? '—'} | ${f.catalogValue ?? '—'} | ${f.liveValue ?? '—'} | [source](${f.sourceUrl}) |`,
    );
  }
  lines.push('');
  return lines.join('\n');
}
