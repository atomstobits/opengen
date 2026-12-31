import { createHash, randomUUID } from 'node:crypto';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import type { Pool } from 'pg';
import {
  DEFAULT_MEDIA_TASK_DAILY_QUOTA,
  DEFAULT_MEDIA_TASK_DAILY_QUOTA_MAX,
  DEFAULT_MEDIA_TASK_DAILY_QUOTA_PER_USD,
  DEFAULT_MEDIA_TASK_MAX_ACTIVE,
  DEFAULT_MEDIA_TASK_SPEND_WINDOW_DAYS,
  DEFAULT_SCRIPT_CHECK_DAILY_LIMIT,
  DEFAULT_UNFUNDED_INSPECT_LIMIT,
  DEFAULT_UNFUNDED_INSPECT_MAX_ACTIVE,
  DEFAULT_UNFUNDED_INSPECT_MAX_DURATION_SECONDS,
  DEFAULT_UNFUNDED_INSPECT_MAX_FRAMES,
  DEFAULT_UNFUNDED_SCRIPT_CHECK_LIMIT,
  CODE_VIDEO_MAX_SCRIPT_CHARS,
  CODE_VIDEO_MAX_SECONDS,
  codeVideoRatios,
  codeVideoResolutions,
  MAX_COMPOSITION_HTML_BYTES,
  MAX_INSPECT_DURATION_SECONDS,
  MAX_MEDIA_AUDIO_TRACKS,
  MAX_MEDIA_OVERLAYS,
  MAX_MEDIA_RENDER_CLIPS,
  MAX_RENDER_DURATION_SECONDS,
  type CheckScriptRequest,
  type CheckScriptResult,
  type DiffVideoRequest,
  type InspectVideoRequest,
  type MediaAssetRef,
  type MediaTask,
  type MediaTaskError,
  type MediaTaskInput,
  type MediaTaskKind,
  type MediaTaskOutputAsset,
  type MediaTaskResult,
  type MediaTaskStatus,
  type PrepareVideoClipRequest,
  type QuotaExceededDetails,
  type RenderCompositionRequest,
  type SpendScaledDailyQuotaPolicy,
} from '@media-router/contracts';
import {
  createMediaCapabilityToken,
  resolveMediaCapabilityOrigin,
  validateMediaCapabilityTtlSeconds,
} from './media-capability.js';
import {
  MediaRunnerError,
  validateMediaRunnerOutput,
  type MediaRunner,
  type MediaRunnerResolvedAsset,
} from './media-runner.js';
import { collectOutputBytes } from './output.js';
import type { OwnedAssetService } from './owned-assets.js';
import type { OwnedOutputAccess } from './owned-output-access.js';
import type { AssetStore } from './storage.js';
import { detectInputMediaType } from './input-media.js';
import { reverseVideoSchema } from '@media-router/contracts/generation';
import { renderReuseIssue } from './reverse-video.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_LEASE_MS = 360_000;
const STORAGE_CAPABILITY_TTL_SECONDS = 3600;
/** Assistants get a larger sheet as a link: some refuse a reply of 1 MB, and base64 adds a third. */
const MAX_CONTACT_SHEET_BYTES = 512 * 1024;

/**
 * Script checks wait on a machine elsewhere, the other tasks keep this one busy. Each has workers
 * and limits of its own, so that neither can hold up or use up the other.
 */
export type MediaTaskLane = 'media' | 'scripts';
const laneOf = (kind: MediaTaskKind): MediaTaskLane =>
  kind === 'check-script' ? 'scripts' : 'media';

interface StoredMediaOutputRecord {
  kind: MediaTaskOutputAsset['kind'];
  label?: string;
  storageKey: string;
  assetKey?: string;
  mediaType: string;
  byteLength: number;
  sha256: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
}

interface MediaTaskRow {
  id: string;
  workspace_id: string;
  idempotency_key: string;
  request_hash: string;
  kind: MediaTaskKind;
  status: MediaTaskStatus;
  input: MediaTaskInput;
  result: MediaTaskResult | null;
  outputs: StoredMediaOutputRecord[] | null;
  error: MediaTaskError | null;
  wall_ms: number | null;
  output_seconds: number | null;
  mode: string | null;
  upstream_cost_micros: string | number | null;
  lease_owner: string | null;
  lease_until: Date | null;
  attempt_count: number;
  created_at: Date;
  updated_at: Date;
  completed_at: Date | null;
}

export class MediaTaskErrorResponse extends Error {
  public readonly retryAfterSeconds?: number;
  public readonly quota?: QuotaExceededDetails;
  /** The message also names a way that costs nothing, so adding credit is only one of two. */
  public readonly freeAlternative?: true;

  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode = 400,
    details?: { retryAfterSeconds?: number; quota?: QuotaExceededDetails; freeAlternative?: true },
  ) {
    super(message);
    this.name = 'MediaTaskErrorResponse';
    this.retryAfterSeconds = details?.retryAfterSeconds;
    this.quota = details?.quota;
    this.freeAlternative = details?.freeAlternative;
  }
}

export interface ResolvedSpendScaledDailyQuota {
  limit: number;
  baseLimit: number;
  spendBonus: number;
  hardCap: number;
  spendWindowDays: number;
  qualifyingSpendMicros: number;
}

export interface MediaTaskQuotaConfiguration {
  maxActivePerWorkspace?: number;
  maxDailyPerWorkspace?: number;
  dailyQuotaPerUsd?: number;
  maxDailyCapPerWorkspace?: number;
  spendWindowDays?: number;
  unfundedInspectLimit?: number;
  unfundedInspectMaxActive?: number;
  unfundedInspectMaxDurationSeconds?: number;
  unfundedInspectMaxFrames?: number;
  unfundedScriptCheckLimit?: number;
  maxDailyScriptChecks?: number;
}

const MICROS_PER_USD = 1_000_000n;
const ROLLING_DAILY_WINDOW_MS = 24 * 60 * 60 * 1000;

function normalizeBoundedInt(value: number | undefined, fallback: number, min: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.floor(value));
}

export function computeSpendScaledDailyQuota(
  qualifyingSpendMicros: number,
  policy: SpendScaledDailyQuotaPolicy,
): ResolvedSpendScaledDailyQuota {
  const baseLimit = normalizeBoundedInt(policy.baseDaily, DEFAULT_MEDIA_TASK_DAILY_QUOTA, 1);
  const hardCap = Math.max(
    baseLimit,
    normalizeBoundedInt(policy.maxDailyCap, DEFAULT_MEDIA_TASK_DAILY_QUOTA_MAX, 1),
  );
  const extraPerUsd = normalizeBoundedInt(
    policy.extraDailyPerUsd,
    DEFAULT_MEDIA_TASK_DAILY_QUOTA_PER_USD,
    0,
  );
  const spendWindowDays = normalizeBoundedInt(
    policy.spendWindowDays,
    DEFAULT_MEDIA_TASK_SPEND_WINDOW_DAYS,
    1,
  );
  const safeSpendMicros =
    Number.isFinite(qualifyingSpendMicros) && qualifyingSpendMicros > 0
      ? Math.min(Number.MAX_SAFE_INTEGER, Math.floor(qualifyingSpendMicros))
      : 0;
  const rawBonus =
    extraPerUsd > 0 && safeSpendMicros > 0
      ? Number((BigInt(safeSpendMicros) * BigInt(extraPerUsd)) / MICROS_PER_USD)
      : 0;
  const limit = Math.min(hardCap, baseLimit + rawBonus);
  const spendBonus = Math.max(0, limit - baseLimit);
  return {
    limit,
    baseLimit,
    spendBonus,
    hardCap,
    spendWindowDays,
    qualifyingSpendMicros: safeSpendMicros,
  };
}

export async function queryWorkspaceSettledSpendMicros(
  db: Pick<Pool, 'query'>,
  workspaceId: string,
  spendWindowDays: number,
): Promise<number> {
  const windowDays = Math.max(1, Math.floor(spendWindowDays));
  const res = await db.query<{ settled_micros: string | number | null }>(
    `SELECT COALESCE(SUM(amount_micros), 0)::bigint AS settled_micros
     FROM mr_ledger
     WHERE workspace_id = $1
       AND kind = 'settle'
       AND amount_micros > 0
       AND created_at >= now() - ($2::int * interval '1 day')`,
    [workspaceId, windowDays],
  );
  const parsed = Number(res.rows[0]?.settled_micros ?? 0);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.floor(parsed));
}

export async function resolveSpendScaledDailyQuota(
  db: Pick<Pool, 'query'>,
  workspaceId: string,
  policy: SpendScaledDailyQuotaPolicy,
): Promise<ResolvedSpendScaledDailyQuota> {
  const baseLimit = normalizeBoundedInt(policy.baseDaily, DEFAULT_MEDIA_TASK_DAILY_QUOTA, 1);
  const hardCap = Math.max(
    baseLimit,
    normalizeBoundedInt(policy.maxDailyCap, DEFAULT_MEDIA_TASK_DAILY_QUOTA_MAX, 1),
  );
  const extraPerUsd = normalizeBoundedInt(
    policy.extraDailyPerUsd,
    DEFAULT_MEDIA_TASK_DAILY_QUOTA_PER_USD,
    0,
  );
  const spendWindowDays = normalizeBoundedInt(
    policy.spendWindowDays,
    DEFAULT_MEDIA_TASK_SPEND_WINDOW_DAYS,
    1,
  );
  if (extraPerUsd === 0 || hardCap <= baseLimit) {
    return {
      limit: baseLimit,
      baseLimit,
      spendBonus: 0,
      hardCap,
      spendWindowDays,
      qualifyingSpendMicros: 0,
    };
  }
  const qualifyingSpendMicros = await queryWorkspaceSettledSpendMicros(
    db,
    workspaceId,
    spendWindowDays,
  );
  return computeSpendScaledDailyQuota(qualifyingSpendMicros, {
    baseDaily: baseLimit,
    extraDailyPerUsd: extraPerUsd,
    maxDailyCap: hardCap,
    spendWindowDays,
  });
}

export function computeRollingWindowReset(
  oldestCreatedAt: Date | string | number | null | undefined,
  windowMs = ROLLING_DAILY_WINDOW_MS,
  nowMs = Date.now(),
): { resetAt?: string; retryAfterSeconds?: number } {
  if (oldestCreatedAt === null || oldestCreatedAt === undefined) return {};
  const oldestMs =
    oldestCreatedAt instanceof Date
      ? oldestCreatedAt.getTime()
      : typeof oldestCreatedAt === 'number'
        ? oldestCreatedAt
        : Date.parse(String(oldestCreatedAt));
  if (!Number.isFinite(oldestMs)) return {};
  const resetAtMs = oldestMs + windowMs;
  const retryAfterSeconds = Math.max(1, Math.ceil((resetAtMs - nowMs) / 1000));
  return {
    resetAt: new Date(resetAtMs).toISOString(),
    retryAfterSeconds,
  };
}

function parseOptionalQuotaIntEnv(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
  min: number,
  max: number,
): number | undefined {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new MediaTaskErrorResponse(
      'media_quota_configuration',
      `${name} must be an integer between ${min} and ${max}.`,
      503,
    );
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new MediaTaskErrorResponse(
      'media_quota_configuration',
      `${name} must be an integer between ${min} and ${max}.`,
      503,
    );
  }
  return parsed;
}

/** How many of its free inspections a workspace has used. One that never ran does not count. */
export async function countInspections(
  db: Pick<Pool, 'query'>,
  workspaceId: string,
): Promise<number> {
  const used = await db.query<{ count: string | number }>(
    `SELECT COUNT(*)::int AS count
     FROM mr_media_tasks
     WHERE workspace_id=$1
       AND kind='inspect'
       AND NOT (status = 'cancelled' AND attempt_count = 0)
       AND NOT (status = 'failed' AND COALESCE(error->>'code', '') = 'video_too_long')`,
    [workspaceId],
  );
  return Number(used.rows[0]?.count ?? 0);
}

export function readMediaTaskQuotaConfiguration(
  env: Readonly<Record<string, string | undefined>> = process.env,
): MediaTaskQuotaConfiguration {
  const maxActivePerWorkspace = parseOptionalQuotaIntEnv(env, 'OPENGEN_MEDIA_MAX_ACTIVE', 1, 64);
  const maxDailyPerWorkspace = parseOptionalQuotaIntEnv(
    env,
    'OPENGEN_MEDIA_DAILY_QUOTA_BASE',
    1,
    100_000,
  );
  const dailyQuotaPerUsd = parseOptionalQuotaIntEnv(
    env,
    'OPENGEN_MEDIA_DAILY_QUOTA_PER_USD',
    0,
    10_000,
  );
  const maxDailyCapPerWorkspace = parseOptionalQuotaIntEnv(
    env,
    'OPENGEN_MEDIA_DAILY_QUOTA_MAX',
    1,
    100_000,
  );
  const spendWindowDays = parseOptionalQuotaIntEnv(env, 'OPENGEN_MEDIA_SPEND_WINDOW_DAYS', 1, 365);
  const unfundedInspectLimit = parseOptionalQuotaIntEnv(
    env,
    'OPENGEN_MEDIA_UNFUNDED_INSPECT_LIMIT',
    0,
    10_000,
  );
  const unfundedInspectMaxDurationSeconds = parseOptionalQuotaIntEnv(
    env,
    'OPENGEN_MEDIA_UNFUNDED_INSPECT_MAX_DURATION_SECONDS',
    1,
    MAX_INSPECT_DURATION_SECONDS,
  );
  const unfundedInspectMaxFrames = parseOptionalQuotaIntEnv(
    env,
    'OPENGEN_MEDIA_UNFUNDED_INSPECT_MAX_FRAMES',
    1,
    24,
  );
  const unfundedScriptCheckLimit = parseOptionalQuotaIntEnv(
    env,
    'OPENGEN_MEDIA_UNFUNDED_SCRIPT_CHECK_LIMIT',
    0,
    10_000,
  );
  const maxDailyScriptChecks = parseOptionalQuotaIntEnv(
    env,
    'OPENGEN_MEDIA_DAILY_SCRIPT_CHECKS',
    1,
    100_000,
  );
  const effectiveBase = maxDailyPerWorkspace ?? DEFAULT_MEDIA_TASK_DAILY_QUOTA;
  if (maxDailyCapPerWorkspace !== undefined && maxDailyCapPerWorkspace < effectiveBase) {
    throw new MediaTaskErrorResponse(
      'media_quota_configuration',
      `OPENGEN_MEDIA_DAILY_QUOTA_MAX must be greater than or equal to the base daily quota (${effectiveBase}).`,
      503,
    );
  }
  return {
    ...(maxActivePerWorkspace !== undefined ? { maxActivePerWorkspace } : {}),
    ...(maxDailyPerWorkspace !== undefined ? { maxDailyPerWorkspace } : {}),
    ...(dailyQuotaPerUsd !== undefined ? { dailyQuotaPerUsd } : {}),
    ...(maxDailyCapPerWorkspace !== undefined ? { maxDailyCapPerWorkspace } : {}),
    ...(spendWindowDays !== undefined ? { spendWindowDays } : {}),
    ...(unfundedInspectLimit !== undefined ? { unfundedInspectLimit } : {}),
    ...(unfundedInspectMaxDurationSeconds !== undefined
      ? { unfundedInspectMaxDurationSeconds }
      : {}),
    ...(unfundedInspectMaxFrames !== undefined ? { unfundedInspectMaxFrames } : {}),
    ...(unfundedScriptCheckLimit !== undefined ? { unfundedScriptCheckLimit } : {}),
    ...(maxDailyScriptChecks !== undefined ? { maxDailyScriptChecks } : {}),
  };
}

export type MediaTaskPool = Pick<Pool, 'query'> & Partial<Pick<Pool, 'connect'>>;

export interface MediaTaskServiceOptions {
  pool: MediaTaskPool;
  storage?: AssetStore;
  ownedAssets?: OwnedAssetService;
  ownedOutputAccess?: OwnedOutputAccess;
  runner?: MediaRunner;
  /** True when the server/deployment is wired to execute media tasks (even if runner runs on worker). */
  runnerConfigured?: boolean;
  /** Tries Blender scripts. A gateway can have this without a media runner, and the other way round. */
  scriptChecker?: MediaRunner;
  publicUrl?: string;
  mediaSigningSecret?: string;
  mediaCapabilityTtlSeconds?: number;
  /** Option A v1 guardrail: require a funded workspace (balance > 0 or prior top-up/activity) for free utility compute. */
  requireFundedWorkspace?: boolean;
  /** Lifetime free `inspect_video` preview allowance for unfunded workspaces when `requireFundedWorkspace` is enabled (default 10; 0 disables previews). */
  unfundedInspectLimit?: number;
  /** Max concurrent active `inspect_video` tasks for an unfunded workspace (default 1). */
  unfundedInspectMaxActive?: number;
  /** Max video duration in seconds allowed for unfunded `inspect_video` previews (default 120). */
  unfundedInspectMaxDurationSeconds?: number;
  /** Max contact-sheet frames allowed for unfunded `inspect_video` previews (default 12). */
  unfundedInspectMaxFrames?: number;
  /** Free `check_blender_script` checks of an unfunded workspace, ever (default 10; 0 disables them). */
  unfundedScriptCheckLimit?: number;
  /** Script checks of a funded workspace in 24 hours (default 50). */
  maxDailyScriptChecks?: number;
  maxActivePerWorkspace?: number;
  /** Base 24h media utility allowance before spend scaling (default 50). */
  maxDailyPerWorkspace?: number;
  /** Extra 24h media tasks earned per $1.00 of settled managed credit spend in the rolling spend window (default 50; 0 disables scaling). */
  dailyQuotaPerUsd?: number;
  /** Hard 24h media utility cap per workspace (default max(base, 2000)). */
  maxDailyCapPerWorkspace?: number;
  /** Rolling lookback window in days for settled managed credit spend (default 30). */
  spendWindowDays?: number;
  leaseMs?: number;
  workerId?: string;
  /** Optional predicate checked before claiming new media tasks (e.g. operator worker drain). */
  shouldPauseNewClaims?: () => Promise<boolean>;
}

function stableHash(value: unknown): string {
  const canonical = JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.keys(item as Record<string, unknown>)
            .sort()
            .map((k) => [k, (item as Record<string, unknown>)[k]]),
        )
      : item,
  );
  return createHash('sha256').update(canonical).digest('hex');
}

function validateIdempotencyKey(key: string): string {
  if (
    typeof key !== 'string' ||
    key.length < 1 ||
    key.length > 200 ||
    /[\u0000-\u001f\u007f]/.test(key)
  ) {
    throw new MediaTaskErrorResponse(
      'idempotency_required',
      'Provide an Idempotency-Key header of 1–200 printable characters.',
      400,
    );
  }
  return key;
}

function validateAssetRef(ref: unknown, label: string): MediaAssetRef {
  if (!ref || typeof ref !== 'object' || Array.isArray(ref)) {
    throw new MediaTaskErrorResponse(
      'invalid_input',
      `${label} must be an owned asset reference.`,
      400,
    );
  }
  const obj = ref as Record<string, unknown>;
  if ('assetKey' in obj && typeof obj.assetKey === 'string' && obj.assetKey.trim()) {
    if ('jobId' in obj) {
      throw new MediaTaskErrorResponse(
        'invalid_input',
        `${label} cannot specify both assetKey and jobId.`,
        400,
      );
    }
    return { assetKey: obj.assetKey.trim() };
  }
  if ('jobId' in obj && typeof obj.jobId === 'string' && UUID_PATTERN.test(obj.jobId)) {
    const outputIndex = obj.outputIndex ?? 0;
    if (
      !Number.isInteger(outputIndex) ||
      (outputIndex as number) < 0 ||
      (outputIndex as number) > 63
    ) {
      throw new MediaTaskErrorResponse('invalid_input', `${label}.outputIndex must be 0–63.`, 400);
    }
    return { jobId: obj.jobId, outputIndex: outputIndex as number };
  }
  throw new MediaTaskErrorResponse(
    'invalid_input',
    `${label} must provide either { assetKey } or { jobId, outputIndex? } referencing a workspace-owned asset.`,
    400,
  );
}

/**
 * Validate composition HTML strictly against external network loads and disallowed GSAP imports.
 * The media runner enforces Chromium `noNetwork: true` at runtime as defense-in-depth.
 */
const DISALLOWED_EXTERNAL_TAGS = new Set(['script', 'link', 'iframe', 'object', 'embed']);

function isAsciiWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';
}

function hasExternalUrlAttribute(tagSlice: string): boolean {
  const lower = tagSlice.toLowerCase();
  for (const attr of ['src', 'href'] as const) {
    let idx = 0;
    while ((idx = lower.indexOf(attr, idx)) !== -1) {
      const prev = idx > 0 ? lower[idx - 1]! : ' ';
      const afterName = idx + attr.length;
      if (/[a-z0-9_-]/.test(prev)) {
        idx = afterName;
        continue;
      }
      let p = afterName;
      while (p < lower.length && isAsciiWhitespace(lower[p]!)) p += 1;
      if (lower[p] !== '=') {
        idx = afterName;
        continue;
      }
      p += 1;
      while (p < lower.length && isAsciiWhitespace(lower[p]!)) p += 1;
      if (lower[p] === '"' || lower[p] === "'") p += 1;
      while (p < lower.length && isAsciiWhitespace(lower[p]!)) p += 1;
      if (
        lower.startsWith('http:', p) ||
        lower.startsWith('https:', p) ||
        lower.startsWith('//', p)
      ) {
        return true;
      }
      idx = p;
    }
  }
  return false;
}

function findTagEnd(lower: string, fromIndex: number): number {
  let quote: '"' | "'" | null = null;
  for (let i = fromIndex; i < lower.length; i += 1) {
    const ch = lower[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '>') return i;
  }
  return -1;
}

function hasDisallowedExternalNetworkReference(html: string): boolean {
  const lower = html.toLowerCase();
  let pos = 0;
  while ((pos = lower.indexOf('<', pos)) !== -1) {
    let nameStart = pos + 1;
    while (nameStart < lower.length && isAsciiWhitespace(lower[nameStart]!)) nameStart += 1;
    let nameEnd = nameStart;
    while (nameEnd < lower.length && /[a-z0-9]/.test(lower[nameEnd]!)) nameEnd += 1;
    const tagName = lower.slice(nameStart, nameEnd);
    const closeIdx = findTagEnd(lower, nameEnd);
    if (closeIdx === -1) break;
    if (
      DISALLOWED_EXTERNAL_TAGS.has(tagName) &&
      hasExternalUrlAttribute(html.slice(nameEnd, closeIdx))
    ) {
      return true;
    }
    pos = closeIdx + 1;
  }

  let importIdx = 0;
  while ((importIdx = lower.indexOf('@import', importIdx)) !== -1) {
    const semiIdx = lower.indexOf(';', importIdx);
    const tagIdx = lower.indexOf('<', importIdx);
    const endIdx = Math.min(lower.length, ...[semiIdx, tagIdx].filter((i) => i !== -1));
    const clause = lower.slice(importIdx + '@import'.length, endIdx);
    if (clause.includes('http:') || clause.includes('https:') || clause.includes('//')) {
      return true;
    }
    importIdx = endIdx > importIdx ? endIdx : importIdx + '@import'.length;
  }
  return false;
}

export function assertSafeCompositionHtml(html: string): void {
  if (typeof html !== 'string' || !html.trim()) {
    throw new MediaTaskErrorResponse(
      'invalid_composition_html',
      'compositionHtml must be a non-empty HTML document when mode is "composition".',
      400,
    );
  }
  if (Buffer.byteLength(html, 'utf8') > MAX_COMPOSITION_HTML_BYTES) {
    throw new MediaTaskErrorResponse(
      'composition_html_too_large',
      `compositionHtml exceeds the ${MAX_COMPOSITION_HTML_BYTES} byte limit.`,
      400,
    );
  }
  if (/\b(?:gsap|ScrollTrigger|MotionPathPlugin|SplitText)\b/i.test(html)) {
    throw new MediaTaskErrorResponse(
      'disallowed_composition_library',
      'GSAP is not permitted in server-side compositions. Use pure CSS Animations, Web Animations API (WAAPI), or SVG.',
      400,
    );
  }
  // Reject external script/stylesheet/iframe/object/embed/@import references in O(n) time.
  if (hasDisallowedExternalNetworkReference(html)) {
    throw new MediaTaskErrorResponse(
      'external_network_disallowed',
      'compositionHtml cannot load external scripts, stylesheets, or embeds. Reference local ./assets/<id>.<ext> files only.',
      400,
    );
  }
}

export function validateMediaTaskInput(kind: MediaTaskKind, input: unknown): MediaTaskInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new MediaTaskErrorResponse('invalid_input', 'Request body must be a JSON object.', 400);
  }
  const body = input as Record<string, unknown>;
  if (kind === 'inspect') {
    const asset = validateAssetRef(body.asset, 'asset');
    const maxFrames = body.maxFrames ?? 12;
    const maxDurationSeconds = body.maxDurationSeconds ?? MAX_INSPECT_DURATION_SECONDS;
    if (!Number.isInteger(maxFrames) || (maxFrames as number) < 1 || (maxFrames as number) > 24) {
      throw new MediaTaskErrorResponse(
        'invalid_input',
        'maxFrames must be an integer between 1 and 24.',
        400,
      );
    }
    if (
      typeof maxDurationSeconds !== 'number' ||
      !Number.isFinite(maxDurationSeconds) ||
      maxDurationSeconds < 1 ||
      maxDurationSeconds > MAX_INSPECT_DURATION_SECONDS
    ) {
      throw new MediaTaskErrorResponse(
        'invalid_input',
        `maxDurationSeconds must be between 1 and ${MAX_INSPECT_DURATION_SECONDS}.`,
        400,
      );
    }
    return {
      asset,
      includeTranscript: body.includeTranscript !== false,
      includeBeats: body.includeBeats !== false,
      includeContactSheet: body.includeContactSheet !== false,
      maxFrames: maxFrames as number,
      maxDurationSeconds,
    } satisfies InspectVideoRequest;
  }

  if (kind === 'prepare-clip') {
    const asset = validateAssetRef(body.asset, 'asset');
    const operation = body.operation;
    if (
      operation !== 'trim' &&
      operation !== 'extract-frame' &&
      operation !== 'extract-audio' &&
      operation !== 'remove-background' &&
      operation !== 'normalize-audio'
    ) {
      throw new MediaTaskErrorResponse(
        'invalid_input',
        'operation must be trim, extract-frame, extract-audio, remove-background, or normalize-audio.',
        400,
      );
    }
    if (operation === 'trim') {
      const start = body.startSeconds ?? 0;
      const end = body.endSeconds;
      if (typeof start !== 'number' || !Number.isFinite(start) || start < 0) {
        throw new MediaTaskErrorResponse(
          'invalid_input',
          'startSeconds must be a non-negative number.',
          400,
        );
      }
      if (
        typeof end !== 'number' ||
        !Number.isFinite(end) ||
        end <= start ||
        end - start > MAX_RENDER_DURATION_SECONDS
      ) {
        throw new MediaTaskErrorResponse(
          'invalid_input',
          `endSeconds must be greater than startSeconds and span at most ${MAX_RENDER_DURATION_SECONDS} seconds.`,
          400,
        );
      }
    }
    if (operation === 'extract-frame') {
      const ts = body.timestampSeconds ?? 0;
      if (typeof ts !== 'number' || !Number.isFinite(ts) || ts < 0) {
        throw new MediaTaskErrorResponse('invalid_input', 'timestampSeconds must be >= 0.', 400);
      }
    }
    return {
      asset,
      operation,
      ...(typeof body.startSeconds === 'number' ? { startSeconds: body.startSeconds } : {}),
      ...(typeof body.endSeconds === 'number' ? { endSeconds: body.endSeconds } : {}),
      ...(typeof body.timestampSeconds === 'number'
        ? { timestampSeconds: body.timestampSeconds }
        : {}),
      ...(typeof body.outputFormat === 'string'
        ? { outputFormat: body.outputFormat as PrepareVideoClipRequest['outputFormat'] }
        : {}),
      registerAsAsset: body.registerAsAsset !== false,
    } satisfies PrepareVideoClipRequest;
  }

  if (kind === 'render') {
    const policy = reverseVideoSchema.optional().safeParse(body.reverseVideo);
    if (!policy.success)
      throw new MediaTaskErrorResponse(
        'invalid_input',
        'Invalid Reverse Video project or asset reuse list.',
        400,
      );
    const mode = body.mode;
    if (mode !== 'timeline' && mode !== 'composition') {
      throw new MediaTaskErrorResponse(
        'invalid_input',
        'mode must be "timeline" or "composition".',
        400,
      );
    }
    const width = body.width;
    const height = body.height;
    const fps = body.fps ?? 30;
    const durationSeconds = body.durationSeconds;
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      (width as number) < 256 ||
      (width as number) > 3840 ||
      (height as number) < 256 ||
      (height as number) > 3840 ||
      (width as number) % 2 !== 0 ||
      (height as number) % 2 !== 0
    ) {
      throw new MediaTaskErrorResponse(
        'invalid_input',
        'width and height must be even integers between 256 and 3840.',
        400,
      );
    }
    if (!Number.isInteger(fps) || (fps as number) < 12 || (fps as number) > 60) {
      throw new MediaTaskErrorResponse(
        'invalid_input',
        'fps must be an integer between 12 and 60.',
        400,
      );
    }
    if (
      typeof durationSeconds !== 'number' ||
      !Number.isFinite(durationSeconds) ||
      durationSeconds < 0.5 ||
      durationSeconds > MAX_RENDER_DURATION_SECONDS
    ) {
      throw new MediaTaskErrorResponse(
        'invalid_input',
        `durationSeconds must be between 0.5 and ${MAX_RENDER_DURATION_SECONDS}.`,
        400,
      );
    }
    if (!Array.isArray(body.clips) || body.clips.length > MAX_MEDIA_RENDER_CLIPS) {
      throw new MediaTaskErrorResponse(
        'invalid_input',
        `clips must be an array of up to ${MAX_MEDIA_RENDER_CLIPS} entries.`,
        400,
      );
    }
    if (mode === 'timeline' && body.clips.length < 1) {
      throw new MediaTaskErrorResponse(
        'invalid_input',
        'mode "timeline" requires at least 1 clip.',
        400,
      );
    }
    const seenIds = new Set<string>();
    const clips = body.clips.map((raw, idx) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new MediaTaskErrorResponse('invalid_input', `clips[${idx}] must be an object.`, 400);
      }
      const c = raw as Record<string, unknown>;
      const id = typeof c.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(c.id) ? c.id : null;
      if (!id || seenIds.has(id)) {
        throw new MediaTaskErrorResponse(
          'invalid_input',
          `clips[${idx}].id must be a unique 1–64 character slug ([a-zA-Z0-9_-]).`,
          400,
        );
      }
      seenIds.add(id);
      return {
        id,
        asset: validateAssetRef(c.asset, `clips[${idx}].asset`),
        ...(typeof c.startSeconds === 'number' ? { startSeconds: c.startSeconds } : {}),
        ...(typeof c.trimStartSeconds === 'number' ? { trimStartSeconds: c.trimStartSeconds } : {}),
        ...(typeof c.trimEndSeconds === 'number' ? { trimEndSeconds: c.trimEndSeconds } : {}),
        ...(typeof c.durationSeconds === 'number' ? { durationSeconds: c.durationSeconds } : {}),
        ...(typeof c.volume === 'number' ? { volume: c.volume } : {}),
        ...(c.fit === 'cover' || c.fit === 'contain' ? { fit: c.fit as 'cover' | 'contain' } : {}),
      };
    });
    const audioTracksRaw = body.audioTracks ?? [];
    if (!Array.isArray(audioTracksRaw) || audioTracksRaw.length > MAX_MEDIA_AUDIO_TRACKS) {
      throw new MediaTaskErrorResponse(
        'invalid_input',
        `audioTracks accepts at most ${MAX_MEDIA_AUDIO_TRACKS} entries.`,
        400,
      );
    }
    const audioTracks = audioTracksRaw.map((raw, idx) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new MediaTaskErrorResponse(
          'invalid_input',
          `audioTracks[${idx}] must be an object.`,
          400,
        );
      }
      const t = raw as Record<string, unknown>;
      const id = typeof t.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(t.id) ? t.id : null;
      if (!id || seenIds.has(id)) {
        throw new MediaTaskErrorResponse(
          'invalid_input',
          `audioTracks[${idx}].id must be a unique 1–64 character slug.`,
          400,
        );
      }
      seenIds.add(id);
      return {
        id,
        asset: validateAssetRef(t.asset, `audioTracks[${idx}].asset`),
        ...(typeof t.startSeconds === 'number' ? { startSeconds: t.startSeconds } : {}),
        ...(typeof t.trimStartSeconds === 'number' ? { trimStartSeconds: t.trimStartSeconds } : {}),
        ...(typeof t.trimEndSeconds === 'number' ? { trimEndSeconds: t.trimEndSeconds } : {}),
        ...(typeof t.volume === 'number' ? { volume: t.volume } : {}),
        ...(typeof t.loop === 'boolean' ? { loop: t.loop } : {}),
      };
    });
    const overlaysRaw = body.overlays ?? [];
    if (!Array.isArray(overlaysRaw) || overlaysRaw.length > MAX_MEDIA_OVERLAYS) {
      throw new MediaTaskErrorResponse(
        'invalid_input',
        `overlays accepts at most ${MAX_MEDIA_OVERLAYS} entries.`,
        400,
      );
    }
    const overlays = overlaysRaw.map((raw, idx) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new MediaTaskErrorResponse(
          'invalid_input',
          `overlays[${idx}] must be an object.`,
          400,
        );
      }
      const o = raw as Record<string, unknown>;
      let style: Record<string, string | number> | undefined;
      if (o.style !== undefined) {
        if (!o.style || typeof o.style !== 'object' || Array.isArray(o.style)) {
          throw new MediaTaskErrorResponse(
            'invalid_input',
            `overlays[${idx}].style must be a flat object of string/number CSS values.`,
            400,
          );
        }
        const entries = Object.entries(o.style as Record<string, unknown>);
        if (entries.length > 32) {
          throw new MediaTaskErrorResponse(
            'invalid_input',
            `overlays[${idx}].style accepts at most 32 properties.`,
            400,
          );
        }
        style = {};
        for (const [key, val] of entries) {
          if (key.length < 1 || key.length > 64) {
            throw new MediaTaskErrorResponse(
              'invalid_input',
              `overlays[${idx}].style key is invalid.`,
              400,
            );
          }
          if (
            (typeof val !== 'string' || val.length > 256) &&
            (typeof val !== 'number' || !Number.isFinite(val))
          ) {
            throw new MediaTaskErrorResponse(
              'invalid_input',
              `overlays[${idx}].style.${key} must be a short string or finite number.`,
              400,
            );
          }
          style[key] = val;
        }
      }
      return {
        ...(o as unknown as NonNullable<RenderCompositionRequest['overlays']>[number]),
        ...(style ? { style } : {}),
      };
    });
    if (mode === 'composition') {
      assertSafeCompositionHtml(body.compositionHtml as string);
    }
    return {
      ...(policy.data ? { reverseVideo: policy.data } : {}),
      mode,
      width: width as number,
      height: height as number,
      fps: fps as number,
      durationSeconds,
      clips,
      ...(audioTracks.length ? { audioTracks } : {}),
      ...(overlays.length ? { overlays } : {}),
      ...(typeof body.compositionHtml === 'string'
        ? { compositionHtml: body.compositionHtml }
        : {}),
      registerAsAsset: body.registerAsAsset !== false,
    } satisfies RenderCompositionRequest;
  }

  if (kind === 'check-script') {
    const { script, duration = 5, resolution = '1080p', aspectRatio = '16:9', ...rest } = body;
    const invalid = (message: string) => new MediaTaskErrorResponse('invalid_input', message, 400);
    const [unknown] = Object.keys(rest);
    if (unknown) throw invalid(`Unknown field "${unknown.slice(0, 60)}".`);
    if (typeof script !== 'string' || !script.trim())
      throw invalid('Provide the Blender Python script in script.');
    if (script.length > CODE_VIDEO_MAX_SCRIPT_CHARS)
      throw invalid(`script can have up to ${CODE_VIDEO_MAX_SCRIPT_CHARS} characters.`);
    if (script.includes('\u0000')) throw invalid('script must not contain null characters.');
    if (
      !Number.isInteger(duration) ||
      (duration as number) < 1 ||
      (duration as number) > CODE_VIDEO_MAX_SECONDS
    )
      throw invalid(`duration must be whole seconds from 1 to ${CODE_VIDEO_MAX_SECONDS}.`);
    if (!codeVideoResolutions.some((item) => item === resolution))
      throw invalid(`resolution must be one of ${codeVideoResolutions.join(', ')}.`);
    if (!codeVideoRatios.some((item) => item === aspectRatio))
      throw invalid(`aspectRatio must be one of ${codeVideoRatios.join(', ')}.`);
    return { script, duration, resolution, aspectRatio } as CheckScriptRequest;
  }

  // kind === 'diff'
  const referenceAsset = validateAssetRef(body.referenceAsset, 'referenceAsset');
  const candidateAsset = validateAssetRef(body.candidateAsset, 'candidateAsset');
  const maxFrames = body.maxFrames ?? 8;
  if (!Number.isInteger(maxFrames) || (maxFrames as number) < 2 || (maxFrames as number) > 16) {
    throw new MediaTaskErrorResponse(
      'invalid_input',
      'maxFrames must be an integer between 2 and 16.',
      400,
    );
  }
  return {
    referenceAsset,
    candidateAsset,
    maxFrames: maxFrames as number,
  } satisfies DiffVideoRequest;
}

/**
 * Durable workspace-private media utility service backing `/v1/media/*` and MCP media tools.
 * Enforces Option A funded-workspace & quota guardrails while persisting Option B-ready telemetry.
 */
export class MediaTaskService {
  private readonly pool: MediaTaskPool;
  private readonly storage?: AssetStore;
  private readonly ownedAssets?: OwnedAssetService;
  private readonly ownedOutputAccess?: OwnedOutputAccess;
  private readonly runner?: MediaRunner;
  private readonly runnerConfigured: boolean;
  private readonly scriptChecker?: MediaRunner;
  private readonly mediaOrigin?: string;
  private readonly mediaSigningSecret?: string;
  private readonly mediaCapabilityTtlSeconds: number;
  private readonly requireFundedWorkspace: boolean;
  private readonly queueTurns = { media: 0, scripts: 0 };
  private readonly unfundedInspectLimit: number;
  private readonly unfundedInspectMaxActive: number;
  private readonly unfundedInspectMaxDurationSeconds: number;
  private readonly unfundedInspectMaxFrames: number;
  private readonly unfundedScriptCheckLimit: number;
  private readonly maxDailyScriptChecks: number;
  private readonly maxActivePerWorkspace: number;
  private readonly maxDailyPerWorkspace: number;
  private readonly dailyQuotaPerUsd: number;
  private readonly maxDailyCapPerWorkspace: number;
  private readonly spendWindowDays: number;
  private readonly leaseMs: number;
  private readonly workerId: string;
  private readonly shouldPauseNewClaims?: () => Promise<boolean>;

  constructor(options: MediaTaskServiceOptions) {
    this.pool = options.pool;
    this.storage = options.storage;
    this.ownedAssets = options.ownedAssets;
    this.ownedOutputAccess = options.ownedOutputAccess;
    this.runner = options.runner;
    this.runnerConfigured = options.runnerConfigured ?? Boolean(options.runner);
    this.scriptChecker = options.scriptChecker;
    this.shouldPauseNewClaims = options.shouldPauseNewClaims;
    this.mediaOrigin = resolveMediaCapabilityOrigin(options.publicUrl);
    this.mediaSigningSecret = options.mediaSigningSecret;
    this.mediaCapabilityTtlSeconds = validateMediaCapabilityTtlSeconds(
      options.mediaCapabilityTtlSeconds,
    );
    this.requireFundedWorkspace = options.requireFundedWorkspace ?? false;
    this.unfundedInspectLimit = normalizeBoundedInt(
      options.unfundedInspectLimit,
      DEFAULT_UNFUNDED_INSPECT_LIMIT,
      0,
    );
    this.unfundedInspectMaxActive = normalizeBoundedInt(
      options.unfundedInspectMaxActive,
      DEFAULT_UNFUNDED_INSPECT_MAX_ACTIVE,
      1,
    );
    this.unfundedInspectMaxDurationSeconds = Math.min(
      MAX_INSPECT_DURATION_SECONDS,
      normalizeBoundedInt(
        options.unfundedInspectMaxDurationSeconds,
        DEFAULT_UNFUNDED_INSPECT_MAX_DURATION_SECONDS,
        1,
      ),
    );
    this.unfundedInspectMaxFrames = Math.min(
      24,
      normalizeBoundedInt(options.unfundedInspectMaxFrames, DEFAULT_UNFUNDED_INSPECT_MAX_FRAMES, 1),
    );
    this.unfundedScriptCheckLimit = normalizeBoundedInt(
      options.unfundedScriptCheckLimit,
      DEFAULT_UNFUNDED_SCRIPT_CHECK_LIMIT,
      0,
    );
    this.maxDailyScriptChecks = normalizeBoundedInt(
      options.maxDailyScriptChecks,
      DEFAULT_SCRIPT_CHECK_DAILY_LIMIT,
      1,
    );
    this.maxActivePerWorkspace = normalizeBoundedInt(
      options.maxActivePerWorkspace,
      DEFAULT_MEDIA_TASK_MAX_ACTIVE,
      1,
    );
    this.maxDailyPerWorkspace = normalizeBoundedInt(
      options.maxDailyPerWorkspace,
      DEFAULT_MEDIA_TASK_DAILY_QUOTA,
      1,
    );
    this.dailyQuotaPerUsd = normalizeBoundedInt(
      options.dailyQuotaPerUsd,
      DEFAULT_MEDIA_TASK_DAILY_QUOTA_PER_USD,
      0,
    );
    this.maxDailyCapPerWorkspace = Math.max(
      this.maxDailyPerWorkspace,
      normalizeBoundedInt(options.maxDailyCapPerWorkspace, DEFAULT_MEDIA_TASK_DAILY_QUOTA_MAX, 1),
    );
    this.spendWindowDays = normalizeBoundedInt(
      options.spendWindowDays,
      DEFAULT_MEDIA_TASK_SPEND_WINDOW_DAYS,
      1,
    );
    this.leaseMs = options.leaseMs ?? DEFAULT_LEASE_MS;
    this.workerId = options.workerId ?? `worker-${randomUUID().slice(0, 8)}`;
  }

  isConfigured(kind: MediaTaskKind = 'inspect'): boolean {
    const runs = laneOf(kind) === 'scripts' ? Boolean(this.scriptChecker) : this.runnerConfigured;
    return runs && Boolean(this.storage);
  }

  private async assertWorkspaceEligible(
    workspaceId: string,
    kind: MediaTaskKind,
    inspectOverrides: {
      explicitMaxDurationSeconds?: number;
      explicitMaxFrames?: number;
    },
    db: Pick<Pool, 'query'> = this.pool,
    workspaceRow?: { available_micros: string | number; reserved_micros: string | number } | null,
  ): Promise<{ isUnfundedPreview: boolean }> {
    const scripts = kind === 'check-script';
    if (!this.isConfigured(kind)) {
      throw new MediaTaskErrorResponse(
        'media_runner_not_configured',
        scripts
          ? 'This gateway cannot check Blender scripts. Configure OPENGEN_CODE_VIDEO_URL and private object storage to enable /v1/media/check-script.'
          : 'Server-side media processing is not configured on this gateway. Configure OPENGEN_MEDIA_RUNNER_URL and private object storage to enable /v1/media/* tasks.',
        503,
      );
    }

    let isUnfundedPreview = false;
    if (this.requireFundedWorkspace) {
      if (!(await this.workspaceHasCredit(workspaceId, db, workspaceRow))) {
        if (scripts) await this.assertFreeScriptChecksLeft(workspaceId, db);
        else {
          if (kind !== 'inspect') {
            throw new MediaTaskErrorResponse(
              'funded_workspace_required',
              'Included media processing tasks (prepare_video_clip, render_composition, diff_video) require a funded workspace. Add workspace credit (call create_topup_link in MCP, or open Billing in the web app) before running this operation.',
              402,
            );
          }
          if (this.unfundedInspectLimit <= 0) {
            throw new MediaTaskErrorResponse(
              'funded_workspace_required',
              'Included media utility tasks (inspect_video, prepare_video_clip, render_composition, diff_video) require a funded workspace. Add workspace credit (call create_topup_link in MCP, or open Billing in the web app) before running media processing.',
              402,
            );
          }
          // First, because with no free check left a smaller request does not help either.
          if ((await countInspections(db, workspaceId)) >= this.unfundedInspectLimit) {
            throw new MediaTaskErrorResponse(
              'funded_workspace_required',
              `Free inspect_video preview limit reached (${this.unfundedInspectLimit}/${this.unfundedInspectLimit} used on an unfunded workspace). Add workspace credit (call create_topup_link in MCP, or open Billing in the web app) to unlock spend-scaled inspect_video, prepare_video_clip, render_composition, and diff_video quotas.`,
              402,
            );
          }
          if (
            inspectOverrides.explicitMaxDurationSeconds !== undefined &&
            inspectOverrides.explicitMaxDurationSeconds > this.unfundedInspectMaxDurationSeconds
          ) {
            throw new MediaTaskErrorResponse(
              'funded_workspace_required',
              `Free inspect_video previews on unfunded workspaces support maxDurationSeconds up to ${this.unfundedInspectMaxDurationSeconds}s. Lower maxDurationSeconds or add workspace credit (call create_topup_link in MCP, or open Billing in the web app) to inspect longer videos up to ${MAX_INSPECT_DURATION_SECONDS}s.`,
              402,
              { freeAlternative: true },
            );
          }
          if (
            inspectOverrides.explicitMaxFrames !== undefined &&
            inspectOverrides.explicitMaxFrames > this.unfundedInspectMaxFrames
          ) {
            throw new MediaTaskErrorResponse(
              'funded_workspace_required',
              `Free inspect_video previews on unfunded workspaces support maxFrames up to ${this.unfundedInspectMaxFrames}. Lower maxFrames or add workspace credit (call create_topup_link in MCP, or open Billing in the web app) to request up to 24 frames.`,
              402,
              { freeAlternative: true },
            );
          }
        }
        isUnfundedPreview = true;
      }
    }

    const effectiveMaxActive = isUnfundedPreview
      ? Math.min(this.maxActivePerWorkspace, this.unfundedInspectMaxActive)
      : this.maxActivePerWorkspace;
    const active = await db.query<{ count: string | number }>(
      "SELECT COUNT(*)::int AS count FROM mr_media_tasks WHERE workspace_id=$1 AND status IN ('queued','running') AND (kind='check-script')=$2",
      [workspaceId, scripts],
    );
    if (Number(active.rows[0]?.count ?? 0) >= effectiveMaxActive) {
      throw new MediaTaskErrorResponse(
        'media_concurrency_limit_exceeded',
        `Workspace already has ${effectiveMaxActive} active media ${effectiveMaxActive === 1 ? 'task' : 'tasks'}. Wait for one to complete before submitting another.`,
        429,
      );
    }

    const daily = await db.query<{ count: string | number }>(
      `SELECT COUNT(*)::int AS count
       FROM mr_media_tasks
       WHERE workspace_id=$1
         AND created_at >= now() - interval '24 hours'
         AND NOT (status = 'cancelled' AND attempt_count = 0)
         AND NOT (kind = 'check-script' AND status = 'failed')
         AND (kind='check-script')=$2`,
      [workspaceId, scripts],
    );
    const used = Number(daily.rows[0]?.count ?? 0);
    if (scripts) {
      if (used >= this.maxDailyScriptChecks)
        throw new MediaTaskErrorResponse(
          'media_daily_quota_exceeded',
          `This workspace has made its ${this.maxDailyScriptChecks} free script checks of the last 24 hours. A render still works: estimate it, then generate with modelId opengen/blender-render.`,
          429,
          { retryAfterSeconds: 3600 },
        );
    } else if (used >= this.maxDailyPerWorkspace) {
      const quota = await resolveSpendScaledDailyQuota(db, workspaceId, {
        baseDaily: this.maxDailyPerWorkspace,
        extraDailyPerUsd: this.dailyQuotaPerUsd,
        maxDailyCap: this.maxDailyCapPerWorkspace,
        spendWindowDays: this.spendWindowDays,
      });
      if (used >= quota.limit) {
        // Compute when enough counted tasks expire to drop usage strictly below quota.limit
        // (handles shrinking spend-derived allowances where used > quota.limit).
        const expiring = await db.query<{ created_at: Date | string }>(
          `SELECT created_at
           FROM mr_media_tasks
           WHERE workspace_id=$1
             AND created_at >= now() - interval '24 hours'
             AND NOT (status = 'cancelled' AND attempt_count = 0)
             AND kind <> 'check-script'
           ORDER BY created_at ASC
           OFFSET $2 LIMIT 1`,
          [workspaceId, Math.max(0, used - quota.limit)],
        );
        const { resetAt, retryAfterSeconds } = computeRollingWindowReset(
          expiring.rows[0]?.created_at,
        );
        const canScaleFurther = this.dailyQuotaPerUsd > 0 && quota.limit < quota.hardCap;
        const detailSuffix = canScaleFurther
          ? ` (${quota.baseLimit} base + ${quota.spendBonus} from ${quota.spendWindowDays}d credit spend; scales by +${this.dailyQuotaPerUsd}/$1 up to ${quota.hardCap}).`
          : '.';
        throw new MediaTaskErrorResponse(
          'media_daily_quota_exceeded',
          `Workspace reached its included daily media utility limit (${quota.limit} tasks / 24h)${detailSuffix}`,
          429,
          {
            retryAfterSeconds,
            quota: {
              used,
              ...quota,
              windowHours: 24,
              ...(resetAt ? { resetAt } : {}),
            },
          },
        );
      }
    }
    return { isUnfundedPreview };
  }

  /** A check that broke on our side does not count. A script with an error does: it was checked. */
  private async assertFreeScriptChecksLeft(
    workspaceId: string,
    db: Pick<Pool, 'query'>,
  ): Promise<void> {
    const { rows } = await db.query<{ count: string | number }>(
      `SELECT COUNT(*)::int AS count FROM mr_media_tasks
       WHERE workspace_id=$1 AND kind='check-script' AND status NOT IN ('failed','cancelled')`,
      [workspaceId],
    );
    const limit = this.unfundedScriptCheckLimit;
    if (Number(rows[0]?.count ?? 0) >= limit)
      throw new MediaTaskErrorResponse(
        'funded_workspace_required',
        `check_blender_script is free, and a workspace that never had credit gets ${limit} checks (${limit}/${limit} used). Add workspace credit (call create_topup_link in MCP, or open Billing in the web app) for ${this.maxDailyScriptChecks} checks a day.`,
        402,
      );
  }

  /** A balance, a hold or any earlier credit. Without one of them a workspace gets free checks only. */
  private async workspaceHasCredit(
    workspaceId: string,
    db: Pick<Pool, 'query'> = this.pool,
    workspaceRow?: { available_micros: string | number; reserved_micros: string | number } | null,
  ): Promise<boolean> {
    const ws =
      workspaceRow !== undefined
        ? workspaceRow
        : (
            await db.query<{
              available_micros: string | number;
              reserved_micros: string | number;
            }>('SELECT available_micros, reserved_micros FROM mr_workspaces WHERE id=$1', [
              workspaceId,
            ])
          ).rows[0];
    if (ws && (Number(ws.available_micros) > 0 || Number(ws.reserved_micros) > 0)) return true;
    const priorCredit = await db.query(
      'SELECT 1 FROM mr_ledger WHERE workspace_id=$1 AND available_delta_micros > 0 LIMIT 1',
      [workspaceId],
    );
    return Boolean(priorCredit.rowCount);
  }

  /** The runner knows the limit of a task, not its reason. Only here is it known what lifts it. */
  private async explainInspectLimit(
    task: MediaTaskRow,
    error: MediaTaskError,
  ): Promise<MediaTaskError> {
    const freeLimit = this.unfundedInspectMaxDurationSeconds;
    if (
      !this.requireFundedWorkspace ||
      task.kind !== 'inspect' ||
      error.code !== 'video_too_long' ||
      freeLimit >= MAX_INSPECT_DURATION_SECONDS ||
      (task.input as InspectVideoRequest).maxDurationSeconds !== freeLimit
    ) {
      return error;
    }
    const advice = (await this.workspaceHasCredit(task.workspace_id))
      ? `This check ran with a limit of ${freeLimit}s. To check a video of up to ${MAX_INSPECT_DURATION_SECONDS}s, call inspect_video again without maxDurationSeconds and with a new idempotencyKey.`
      : `Free checks cover videos of up to ${freeLimit}s, and this one did not use up a free check. Upload a shorter version, or add workspace credit (call create_topup_link in MCP, or open Billing in the web app) to raise the limit to ${MAX_INSPECT_DURATION_SECONDS}s. Then call inspect_video without maxDurationSeconds and with a new idempotencyKey.`;
    return { ...error, message: `${error.message} ${advice}` };
  }

  private async resolveSingleAssetRef(
    workspaceId: string,
    slotId: string,
    ref: MediaAssetRef,
    options: { pinnedTaskId?: string } = {},
  ): Promise<MediaRunnerResolvedAsset> {
    if (!this.storage) {
      throw new MediaTaskErrorResponse(
        'storage_not_configured',
        'Private object storage is required.',
        503,
      );
    }
    if ('assetKey' in ref) {
      if (options.pinnedTaskId) {
        const pinned = (
          await this.pool.query<{
            asset_key: string;
            media_type: string | null;
            byte_length: string | number | null;
            sha256: string | null;
            purged_at: Date | null;
          }>(
            `SELECT a.asset_key, a.media_type, a.byte_length, a.sha256, a.purged_at
             FROM mr_owned_assets a
             JOIN mr_media_task_asset_pins p
               ON p.workspace_id = a.workspace_id AND p.asset_key = a.asset_key
             WHERE p.workspace_id = $1 AND p.task_id = $2 AND p.asset_key = $3`,
            [workspaceId, options.pinnedTaskId, ref.assetKey],
          )
        ).rows[0];
        if (
          pinned &&
          !pinned.purged_at &&
          pinned.media_type &&
          pinned.byte_length !== null &&
          pinned.sha256
        ) {
          const signed = await this.storage.sign(pinned.asset_key, pinned.media_type, 900);
          return {
            id: slotId,
            url: signed.url,
            mediaType: pinned.media_type,
            byteLength: Number(pinned.byte_length),
            sha256: pinned.sha256,
          };
        }
      }
      if (!this.ownedAssets) {
        throw new MediaTaskErrorResponse(
          'owned_assets_not_configured',
          'Owned asset service is unavailable.',
          503,
        );
      }
      const asset = await this.ownedAssets.get(workspaceId, ref.assetKey);
      if (asset.state !== 'ready' || !asset.mediaType || !asset.byteLength || !asset.sha256) {
        throw new MediaTaskErrorResponse(
          'asset_not_ready',
          `Referenced asset ${ref.assetKey} is not in a ready state.`,
          409,
        );
      }
      const signed = await this.storage.sign(asset.assetKey, asset.mediaType, 900);
      return {
        id: slotId,
        url: signed.url,
        mediaType: asset.mediaType,
        byteLength: asset.byteLength,
        sha256: asset.sha256,
      };
    }

    if (!this.ownedOutputAccess) {
      throw new MediaTaskErrorResponse(
        'owned_outputs_not_configured',
        'Owned job output lookup is unavailable.',
        503,
      );
    }
    const job = await this.ownedOutputAccess.getOwnedOutputJob(workspaceId, ref.jobId);
    const index = ref.outputIndex ?? 0;
    const output = job?.outputs[index];
    if (!job || !output) {
      throw new MediaTaskErrorResponse(
        'asset_not_found',
        `Referenced generation output (${ref.jobId}[${index}]) was not found or is unavailable in this workspace.`,
        404,
      );
    }
    const signed = await this.storage.sign(output.storageKey, output.mediaType, 900);
    return {
      id: slotId,
      url: signed.url,
      mediaType: output.mediaType,
      byteLength: output.byteLength ?? 0,
      sha256: '',
    };
  }

  private collectAssetSlots(
    kind: MediaTaskKind,
    input: MediaTaskInput,
  ): Array<{ id: string; ref: MediaAssetRef }> {
    if (kind === 'check-script') return [];
    if (kind === 'inspect') {
      return [{ id: 'source', ref: (input as InspectVideoRequest).asset }];
    }
    if (kind === 'prepare-clip') {
      return [{ id: 'source', ref: (input as PrepareVideoClipRequest).asset }];
    }
    if (kind === 'diff') {
      const req = input as DiffVideoRequest;
      return [
        { id: 'reference', ref: req.referenceAsset },
        { id: 'candidate', ref: req.candidateAsset },
      ];
    }
    const req = input as RenderCompositionRequest;
    const slots: Array<{ id: string; ref: MediaAssetRef }> = req.clips.map((clip) => ({
      id: clip.id,
      ref: clip.asset,
    }));
    for (const track of req.audioTracks ?? []) {
      slots.push({ id: track.id, ref: track.asset });
    }
    return slots;
  }

  private async signOutputRecord(record: StoredMediaOutputRecord): Promise<MediaTaskOutputAsset> {
    let url: string;
    let downloadUrl: string | undefined;
    let expiresAt: string;

    if (this.mediaOrigin && this.mediaSigningSecret) {
      try {
        const cap = createMediaCapabilityToken({
          key: record.storageKey,
          mediaType: record.mediaType,
          secret: this.mediaSigningSecret,
          expiresInSeconds: this.mediaCapabilityTtlSeconds,
        });
        url = `${this.mediaOrigin}/media/${cap.token}`;
        downloadUrl = `${url}/download`;
        expiresAt = cap.expiresAt;
      } catch {
        if (!this.storage) {
          throw new MediaTaskErrorResponse('storage_not_configured', 'Storage unavailable.', 503);
        }
        const signed = await this.storage.sign(
          record.storageKey,
          record.mediaType,
          STORAGE_CAPABILITY_TTL_SECONDS,
        );
        url = signed.url;
        expiresAt =
          signed.expiresAt ??
          new Date(Date.now() + STORAGE_CAPABILITY_TTL_SECONDS * 1000).toISOString();
      }
    } else if (this.storage) {
      const signed = await this.storage.sign(
        record.storageKey,
        record.mediaType,
        STORAGE_CAPABILITY_TTL_SECONDS,
      );
      url = signed.url;
      expiresAt =
        signed.expiresAt ??
        new Date(Date.now() + STORAGE_CAPABILITY_TTL_SECONDS * 1000).toISOString();
    } else {
      throw new MediaTaskErrorResponse('storage_not_configured', 'Storage unavailable.', 503);
    }

    return {
      kind: record.kind,
      ...(record.label ? { label: record.label } : {}),
      mediaType: record.mediaType,
      byteLength: record.byteLength,
      sha256: record.sha256,
      ...(typeof record.width === 'number' ? { width: record.width } : {}),
      ...(typeof record.height === 'number' ? { height: record.height } : {}),
      ...(typeof record.durationSeconds === 'number'
        ? { durationSeconds: record.durationSeconds }
        : {}),
      ...(record.assetKey ? { assetKey: record.assetKey } : {}),
      url,
      ...(downloadUrl ? { downloadUrl } : {}),
      expiresAt,
    };
  }

  private async projectTask(row: MediaTaskRow): Promise<MediaTask> {
    const storedOutputs = Array.isArray(row.outputs) ? row.outputs : [];
    const outputs = await Promise.all(storedOutputs.map((rec) => this.signOutputRecord(rec)));
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      kind: row.kind,
      status: row.status,
      idempotencyKey: row.idempotency_key,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
      completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
      result: row.result ?? null,
      outputs,
      error: row.error ?? null,
      telemetry: {
        wallMs: row.wall_ms ?? null,
        outputSeconds: row.output_seconds ?? null,
        mode: row.mode ?? null,
        upstreamCostMicros:
          row.upstream_cost_micros === null || row.upstream_cost_micros === undefined
            ? null
            : Number(row.upstream_cost_micros),
        billingMode: 'included-utility',
      },
    };
  }

  /**
   * Idempotently enqueue a workspace-private media utility task.
   * Replaying the same `(workspaceId, idempotencyKey)` with matching input returns the existing task.
   */
  async submitTask(options: {
    workspaceId: string;
    idempotencyKey: string;
    kind: MediaTaskKind;
    input: unknown;
  }): Promise<MediaTask> {
    const idempotencyKey = validateIdempotencyKey(options.idempotencyKey);
    const validatedInput = validateMediaTaskInput(options.kind, options.input);
    const rawBody =
      options.input && typeof options.input === 'object' && !Array.isArray(options.input)
        ? (options.input as Record<string, unknown>)
        : {};
    const inspectOverrides =
      options.kind === 'inspect'
        ? {
            explicitMaxDurationSeconds:
              typeof rawBody.maxDurationSeconds === 'number'
                ? rawBody.maxDurationSeconds
                : undefined,
            explicitMaxFrames:
              typeof rawBody.maxFrames === 'number' ? rawBody.maxFrames : undefined,
          }
        : {};
    const requestHash = stableHash({ kind: options.kind, input: validatedInput });

    // Fast-path idempotent replay check before taking workspace admission lock.
    const existing = (
      await this.pool.query<MediaTaskRow>(
        'SELECT * FROM mr_media_tasks WHERE workspace_id=$1 AND idempotency_key=$2',
        [options.workspaceId, idempotencyKey],
      )
    ).rows[0];
    if (existing) {
      if (existing.request_hash !== requestHash) {
        throw new MediaTaskErrorResponse(
          'idempotency_conflict',
          'This Idempotency-Key already belongs to a different media task.',
          409,
        );
      }
      return this.projectTask(existing);
    }

    // Fail fast on missing runner/unfunded workspace before touching storage or locking.
    await this.assertWorkspaceEligible(options.workspaceId, options.kind, inspectOverrides);

    // Pre-verify all referenced assets belong to this workspace and are ready before locking.
    const slots = this.collectAssetSlots(options.kind, validatedInput);
    for (const slot of slots) {
      await this.resolveSingleAssetRef(options.workspaceId, slot.id, slot.ref);
    }

    if (options.kind === 'render') {
      const issue = await renderReuseIssue(
        this.pool,
        options.workspaceId,
        validatedInput as RenderCompositionRequest,
      );
      if (issue) throw new MediaTaskErrorResponse('reverse_video_reuse_denied', issue, 422);
    }

    const id = randomUUID();
    const mode =
      options.kind === 'render'
        ? (validatedInput as RenderCompositionRequest).mode
        : options.kind === 'prepare-clip'
          ? (validatedInput as PrepareVideoClipRequest).operation
          : options.kind;

    // Serialize workspace admission inside a single transaction when the pool supports
    // transactions so parallel submissions with distinct idempotency keys cannot bypass
    // concurrency or 24h daily quotas.
    const insertWithDb = async (
      db: Pick<Pool, 'query'>,
      wsLock?: { available_micros: string | number; reserved_micros: string | number } | null,
    ): Promise<MediaTaskRow> => {
      const lockedExisting = (
        await db.query<MediaTaskRow>(
          'SELECT * FROM mr_media_tasks WHERE workspace_id=$1 AND idempotency_key=$2',
          [options.workspaceId, idempotencyKey],
        )
      ).rows[0];
      if (lockedExisting) {
        if (lockedExisting.request_hash !== requestHash) {
          throw new MediaTaskErrorResponse(
            'idempotency_conflict',
            'This Idempotency-Key already belongs to a different media task.',
            409,
          );
        }
        return lockedExisting;
      }

      const { isUnfundedPreview } = await this.assertWorkspaceEligible(
        options.workspaceId,
        options.kind,
        inspectOverrides,
        db,
        wsLock,
      );
      const storedInput: MediaTaskInput =
        isUnfundedPreview && options.kind === 'inspect'
          ? {
              ...(validatedInput as InspectVideoRequest),
              maxDurationSeconds: Math.min(
                inspectOverrides.explicitMaxDurationSeconds ??
                  this.unfundedInspectMaxDurationSeconds,
                this.unfundedInspectMaxDurationSeconds,
              ),
              maxFrames: Math.min(
                inspectOverrides.explicitMaxFrames ?? this.unfundedInspectMaxFrames,
                this.unfundedInspectMaxFrames,
              ),
            }
          : validatedInput;

      // Lock and validate referenced owned assets before pinning so cleanup cannot expire/purge
      // them between admission and worker execution.
      const referencedAssetKeys = [
        ...new Set(
          slots
            .map((slot) => ('assetKey' in slot.ref ? slot.ref.assetKey : null))
            .filter((key): key is string => Boolean(key)),
        ),
      ].sort();
      for (const assetKey of referencedAssetKeys) {
        const assetRow = (
          await db.query<{
            state: string;
            delete_requested_at: Date | null;
            purged_at: Date | null;
            expires_at: Date | null;
          }>(
            `SELECT state, delete_requested_at, purged_at, expires_at
             FROM mr_owned_assets
             WHERE workspace_id=$1 AND asset_key=$2
             FOR UPDATE`,
            [options.workspaceId, assetKey],
          )
        ).rows[0];
        if (
          !assetRow ||
          assetRow.state !== 'ready' ||
          assetRow.delete_requested_at ||
          assetRow.purged_at ||
          (assetRow.expires_at && assetRow.expires_at.getTime() <= Date.now())
        ) {
          throw new MediaTaskErrorResponse(
            'asset_not_ready',
            `Referenced asset ${assetKey} is not in a ready state.`,
            409,
          );
        }
      }

      const inserted = await db.query<MediaTaskRow>(
        `INSERT INTO mr_media_tasks(id,workspace_id,idempotency_key,request_hash,kind,status,input,mode)
         VALUES($1,$2,$3,$4,$5,'queued',$6,$7)
         ON CONFLICT(workspace_id,idempotency_key) DO NOTHING
         RETURNING *`,
        [
          id,
          options.workspaceId,
          idempotencyKey,
          requestHash,
          options.kind,
          JSON.stringify(storedInput),
          mode,
        ],
      );
      if (inserted.rows[0]) {
        for (const assetKey of referencedAssetKeys) {
          await db.query(
            `INSERT INTO mr_media_task_asset_pins(asset_key,workspace_id,task_id)
             VALUES($1,$2,$3)
             ON CONFLICT DO NOTHING`,
            [assetKey, options.workspaceId, inserted.rows[0].id],
          );
        }
        return inserted.rows[0];
      }
      const raced = (
        await db.query<MediaTaskRow>(
          'SELECT * FROM mr_media_tasks WHERE workspace_id=$1 AND idempotency_key=$2',
          [options.workspaceId, idempotencyKey],
        )
      ).rows[0]!;
      if (raced.request_hash !== requestHash) {
        throw new MediaTaskErrorResponse(
          'idempotency_conflict',
          'This Idempotency-Key already belongs to a different media task.',
          409,
        );
      }
      return raced;
    };

    let row: MediaTaskRow;
    if (typeof this.pool.connect === 'function') {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const wsLock = (
          await client.query<{
            available_micros: string | number;
            reserved_micros: string | number;
          }>('SELECT available_micros, reserved_micros FROM mr_workspaces WHERE id=$1 FOR UPDATE', [
            options.workspaceId,
          ])
        ).rows[0];
        row = await insertWithDb(client, wsLock ?? null);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    } else {
      row = await insertWithDb(this.pool);
    }
    return this.projectTask(row);
  }

  async getTask(workspaceId: string, taskId: string): Promise<MediaTask | null> {
    if (!UUID_PATTERN.test(taskId)) return null;
    const row = (
      await this.pool.query<MediaTaskRow>(
        'SELECT * FROM mr_media_tasks WHERE workspace_id=$1 AND id=$2',
        [workspaceId, taskId],
      )
    ).rows[0];
    if (!row) return null;
    return this.projectTask(row);
  }

  async lookupTask(workspaceId: string, idempotencyKey: string): Promise<MediaTask | null> {
    const key = validateIdempotencyKey(idempotencyKey);
    const row = (
      await this.pool.query<MediaTaskRow>(
        'SELECT * FROM mr_media_tasks WHERE workspace_id=$1 AND idempotency_key=$2',
        [workspaceId, key],
      )
    ).rows[0];
    if (!row) return null;
    return this.projectTask(row);
  }

  /** The picture that an assistant looks at, straight from private storage. */
  async readContactSheet(
    workspaceId: string,
    taskId: string,
  ): Promise<{ mediaType: string; bytes: Buffer } | null> {
    const { rows } = await this.pool.query<Pick<MediaTaskRow, 'result' | 'outputs'>>(
      "SELECT result, outputs FROM mr_media_tasks WHERE workspace_id=$1 AND id=$2 AND status='succeeded'",
      [workspaceId, taskId],
    );
    const index = (rows[0]?.result as CheckScriptResult | undefined)?.contactSheetAssetIndex;
    const sheet = typeof index === 'number' ? rows[0]?.outputs?.[index] : undefined;
    if (!sheet || !this.storage || sheet.byteLength > MAX_CONTACT_SHEET_BYTES) return null;
    const object = await this.storage.client.send(
      new GetObjectCommand({ Bucket: this.storage.bucket, Key: sheet.storageKey }),
      { abortSignal: AbortSignal.timeout(10_000) },
    );
    if (!object.Body) return null;
    const bytes = await collectOutputBytes(
      object.Body as AsyncIterable<Uint8Array>,
      MAX_CONTACT_SHEET_BYTES,
    );
    if (createHash('sha256').update(bytes).digest('hex') !== sheet.sha256) return null;
    return { mediaType: sheet.mediaType, bytes };
  }

  private async releaseTaskPins(workspaceId: string, taskId: string): Promise<void> {
    await this.pool
      .query(
        `DELETE FROM mr_media_task_asset_pins p
         USING mr_media_tasks t
         WHERE p.workspace_id=$1 AND p.task_id=$2
           AND t.id=p.task_id AND t.workspace_id=p.workspace_id
           AND t.status IN ('succeeded','failed','cancelled')`,
        [workspaceId, taskId],
      )
      .catch(() => {});
  }

  async waitForTask(
    workspaceId: string,
    taskId: string,
    waitMs: number,
  ): Promise<MediaTask | null> {
    const clampedMs = Math.min(25_000, Math.max(0, Math.floor(waitMs)));
    const deadline = Date.now() + clampedMs;
    let task = await this.getTask(workspaceId, taskId);
    while (
      task &&
      (task.status === 'queued' || task.status === 'running') &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(250, deadline - Date.now())));
      task = await this.getTask(workspaceId, taskId);
    }
    return task;
  }

  /**
   * Claim and execute at most one due queued (or expired-lease) media task of a lane via its `MediaRunner`.
   * Safe to invoke from multiple concurrent worker instances via `FOR UPDATE SKIP LOCKED`.
   */
  async workOnce(signal?: AbortSignal, lane: MediaTaskLane = 'media'): Promise<boolean> {
    const runner = lane === 'scripts' ? this.scriptChecker : this.runner;
    if (!runner || !this.storage || signal?.aborted) return false;
    if (await this.shouldPauseNewClaims?.()) return false;

    const leaseSeconds = Math.max(30, Math.ceil(this.leaseMs / 1000));
    const attemptLeaseOwner = `${this.workerId}:${randomUUID()}`;
    // All workspaces share this queue. Tasks of workspaces with credit go before free checks, so
    // that many free workspaces cannot hold up paying ones. Every fourth turn takes the oldest
    // task of all, so that one busy paying workspace cannot hold up the free checks either.
    // Same rule as `workspaceHasCredit`, read when a task is taken, so credit added meanwhile counts.
    this.queueTurns[lane] += 1;
    const creditFirst = this.requireFundedWorkspace && this.queueTurns[lane] % 4 !== 0;
    const freeChecksLast = creditFirst
      ? `CASE
             WHEN t.kind NOT IN ('inspect', 'check-script') THEN 0
             WHEN EXISTS (
               SELECT 1 FROM mr_workspaces w
               WHERE w.id = t.workspace_id AND (w.available_micros > 0 OR w.reserved_micros > 0)
             ) THEN 0
             WHEN EXISTS (
               SELECT 1 FROM mr_ledger l
               WHERE l.workspace_id = t.workspace_id AND l.available_delta_micros > 0
             ) THEN 0
             ELSE 1
           END, `
      : '';
    const claimed = (
      await this.pool.query<MediaTaskRow>(
        `UPDATE mr_media_tasks
         SET status='running',
             lease_owner=$1,
             lease_until=now() + ($2 || ' seconds')::interval,
             attempt_count=attempt_count + 1,
             updated_at=now()
         WHERE id = (
           SELECT t.id FROM mr_media_tasks t
           WHERE ((t.status='queued') OR (t.status='running' AND t.lease_until < now()))
             AND (t.kind='check-script')=$3
           ORDER BY ${freeChecksLast}t.created_at ASC
           LIMIT 1
           FOR UPDATE OF t SKIP LOCKED
         )
         RETURNING *`,
        [attemptLeaseOwner, String(leaseSeconds), lane === 'scripts'],
      )
    ).rows[0];
    if (!claimed) return false;

    // If shutdown or operator drain arrived while the claim query was in flight (or the
    // drain check fails), release the lease cleanly so another worker can reclaim the task
    // immediately instead of holding a 6-minute lease or blocking drain.
    let pauseAfterClaim = Boolean(signal?.aborted);
    let pauseCheckError: unknown;
    if (!pauseAfterClaim && this.shouldPauseNewClaims) {
      try {
        pauseAfterClaim = await this.shouldPauseNewClaims();
      } catch (error) {
        pauseAfterClaim = true;
        pauseCheckError = error;
      }
    }
    if (pauseAfterClaim) {
      await this.pool
        .query(
          `UPDATE mr_media_tasks
           SET status='queued',
               lease_owner=NULL,
               lease_until=NULL,
               updated_at=now()
           WHERE id=$1 AND lease_owner=$2 AND status='running'`,
          [claimed.id, attemptLeaseOwner],
        )
        .catch(() => {});
      if (pauseCheckError) throw pauseCheckError;
      return false;
    }

    const startedAt = Date.now();
    const abortController = new AbortController();
    const onExternalAbort = () => abortController.abort(signal?.reason);
    signal?.addEventListener('abort', onExternalAbort, { once: true });
    if (signal?.aborted) {
      abortController.abort(signal.reason);
    }

    // Renew attempt-specific worker lease periodically throughout runner execution and
    // artifact archival so another worker cannot reclaim healthy work, and abort on lost ownership.
    let leaseLost = false;
    const renewIntervalMs = Math.max(10_000, Math.floor((leaseSeconds * 1000) / 3));
    const leaseTimer = setInterval(() => {
      void this.pool
        .query(
          `UPDATE mr_media_tasks
           SET lease_until=now() + ($3 || ' seconds')::interval,
               updated_at=now()
           WHERE id=$1 AND lease_owner=$2 AND status='running'`,
          [claimed.id, attemptLeaseOwner, String(leaseSeconds)],
        )
        .then((res) => {
          if (!res.rowCount) {
            leaseLost = true;
            abortController.abort(new Error('media_task_lease_lost'));
          }
        })
        .catch(() => {
          // Transient renewal error; next heartbeat will retry before lease_until expires.
        });
    }, renewIntervalMs);
    leaseTimer.unref?.();

    const writtenOutputKeys: string[] = [];
    const registeredAssetKeys: string[] = [];
    const cleanupAttemptWrites = async () => {
      for (const outputKey of writtenOutputKeys) {
        if (typeof this.storage?.removeOutputKey === 'function') {
          await this.storage.removeOutputKey(claimed.id, outputKey).catch(() => {});
        }
      }
      for (const assetKey of registeredAssetKeys) {
        if (this.ownedAssets && typeof this.ownedAssets.delete === 'function') {
          await this.ownedAssets.delete(claimed.workspace_id, assetKey).catch(() => {});
        }
      }
    };

    try {
      const slots = this.collectAssetSlots(claimed.kind, claimed.input);
      const resolvedAssets: MediaRunnerResolvedAsset[] = [];
      for (const slot of slots) {
        resolvedAssets.push(
          await this.resolveSingleAssetRef(claimed.workspace_id, slot.id, slot.ref, {
            pinnedTaskId: claimed.id,
          }),
        );
      }

      const execution = await runner.execute(
        {
          taskId: claimed.id,
          kind: claimed.kind,
          input: claimed.input,
          resolvedAssets,
          ...(lane === 'scripts' ? { workspaceId: claimed.workspace_id } : {}),
        },
        abortController.signal,
      );

      // Validate the full runner result and every artifact container BEFORE writing any storage
      // object or registering any derived workspace asset so a malformed artifact never leaves
      // partial unreferenced writes behind.
      validateMediaRunnerOutput(claimed.kind, execution.result, execution.artifacts);
      const validatedArtifacts = execution.artifacts.map((artifact) => {
        const buffer = Buffer.from(
          artifact.bytes.buffer,
          artifact.bytes.byteOffset,
          artifact.bytes.byteLength,
        );
        const detected = detectInputMediaType(buffer);
        if (!detected) {
          throw new MediaRunnerError(
            'invalid_runner_artifact',
            'Media runner produced bytes that do not match any supported media container.',
            502,
            false,
          );
        }
        return {
          artifact,
          buffer,
          detected,
          sha256: createHash('sha256').update(buffer).digest('hex'),
        };
      });

      const storedOutputs: StoredMediaOutputRecord[] = [];
      const shouldRegisterDefault =
        (claimed.kind === 'prepare-clip' &&
          (claimed.input as PrepareVideoClipRequest).registerAsAsset !== false) ||
        (claimed.kind === 'render' &&
          (claimed.input as RenderCompositionRequest).registerAsAsset !== false);

      for (const { artifact, buffer, detected, sha256 } of validatedArtifacts) {
        if (leaseLost || signal?.aborted) {
          throw new Error(leaseLost ? 'media_task_lease_lost' : 'media_task_shutdown_aborted');
        }
        const archived = await this.storage.putOutput({
          jobId: claimed.id,
          bytes: buffer,
          mediaType: detected,
        });
        if (!archived.storageKey) {
          throw new MediaRunnerError(
            'storage_key_missing',
            'Private object storage did not return a storage key for the archived artifact.',
            502,
            true,
          );
        }
        writtenOutputKeys.push(archived.storageKey);
        let registeredAssetKey: string | undefined;
        const shouldRegister = artifact.registerAsAsset ?? shouldRegisterDefault;
        if (shouldRegister && this.ownedAssets) {
          const owned = await this.ownedAssets.registerDerivedAsset(claimed.workspace_id, buffer, {
            mediaType: detected,
            preparedFrom:
              claimed.kind === 'prepare-clip'
                ? (claimed.input as PrepareVideoClipRequest).asset
                : undefined,
          });
          registeredAssetKey = owned.assetKey;
          registeredAssetKeys.push(owned.assetKey);
        }
        storedOutputs.push({
          kind: artifact.kind,
          ...(artifact.label ? { label: artifact.label } : {}),
          storageKey: archived.storageKey,
          ...(registeredAssetKey ? { assetKey: registeredAssetKey } : {}),
          mediaType: detected,
          byteLength: buffer.byteLength,
          sha256,
          ...(typeof artifact.width === 'number' ? { width: artifact.width } : {}),
          ...(typeof artifact.height === 'number' ? { height: artifact.height } : {}),
          ...(typeof artifact.durationSeconds === 'number'
            ? { durationSeconds: artifact.durationSeconds }
            : {}),
        });
      }

      // Attach registered assetKey directly onto prepare-clip / render result when available.
      const finalResult: Record<string, unknown> = {
        ...(execution.result as unknown as Record<string, unknown>),
      };
      if (
        (claimed.kind === 'prepare-clip' || claimed.kind === 'render') &&
        typeof finalResult.outputAssetIndex === 'number'
      ) {
        const primary = storedOutputs[finalResult.outputAssetIndex];
        if (primary?.assetKey) finalResult.assetKey = primary.assetKey;
      }

      const wallMs = execution.telemetry.wallMs ?? Date.now() - startedAt;
      const outputSeconds = execution.telemetry.outputSeconds ?? null;
      const mode = execution.telemetry.mode ?? claimed.mode;

      const updated = await this.pool.query(
        `UPDATE mr_media_tasks
         SET status='succeeded',
             result=$3,
             outputs=$4,
             error=NULL,
             wall_ms=$5,
             output_seconds=$6,
             mode=$7,
             lease_owner=NULL,
             lease_until=NULL,
             updated_at=now(),
             completed_at=now()
         WHERE id=$1 AND lease_owner=$2 AND status='running'`,
        [
          claimed.id,
          attemptLeaseOwner,
          JSON.stringify(finalResult),
          JSON.stringify(storedOutputs),
          wallMs,
          outputSeconds,
          mode,
        ],
      );
      if (!updated.rowCount) {
        leaseLost = true;
        await cleanupAttemptWrites();
        return true;
      }
      await this.releaseTaskPins(claimed.workspace_id, claimed.id);
      return true;
    } catch (error) {
      await cleanupAttemptWrites();
      if (leaseLost) return true;
      if (signal?.aborted) {
        // Worker shutdown interrupted this attempt; release the lease back to queued
        // so another healthy worker can reclaim it while keeping input pins intact.
        await this.pool
          .query(
            `UPDATE mr_media_tasks
             SET status='queued',
                 lease_owner=NULL,
                 lease_until=NULL,
                 updated_at=now()
             WHERE id=$1 AND lease_owner=$2 AND status='running'`,
            [claimed.id, attemptLeaseOwner],
          )
          .catch(() => {});
        return true;
      }
      const failure: MediaTaskError =
        error instanceof MediaRunnerError
          ? { code: error.code, message: error.message, retryable: error.retryable }
          : error instanceof MediaTaskErrorResponse
            ? { code: error.code, message: error.message, retryable: false }
            : {
                code: 'media_task_failed',
                message: 'Media processing task failed unexpectedly.',
                retryable: true,
              };
      const taskError = await this.explainInspectLimit(claimed, failure).catch(() => failure);
      const wallMs = Date.now() - startedAt;
      const failedUpdate = await this.pool.query(
        `UPDATE mr_media_tasks
         SET status='failed',
             error=$3,
             wall_ms=$4,
             lease_owner=NULL,
             lease_until=NULL,
             updated_at=now(),
             completed_at=now()
         WHERE id=$1 AND lease_owner=$2 AND status='running'`,
        [claimed.id, attemptLeaseOwner, JSON.stringify(taskError), wallMs],
      );
      if (failedUpdate.rowCount) {
        await this.releaseTaskPins(claimed.workspace_id, claimed.id);
      }
      return true;
    } finally {
      clearInterval(leaseTimer);
      signal?.removeEventListener('abort', onExternalAbort);
    }
  }
}
