#!/usr/bin/env node
/**
 * Opt-in, strictly budget-capped (<= $25.00 USD) verified preview clip generator
 * for `oss/apps/web/public/playground-examples/`.
 *
 * Non-billable by default:
 *   Requires BOTH `OPEN_GEN_LIVE_PREVIEWS=1` AND `--confirm-budget-usd <N>` (0 < N <= 25)
 *   to execute any live provider call. Never imported or executed by `npm test` or CI.
 *
 * Usage:
 *   tsx scripts/generate-playground-previews.ts --dry-run
 *   OPEN_GEN_LIVE_PREVIEWS=1 OPENGEN_GATEWAY_ORIGIN=http://127.0.0.1:4100 OPENGEN_API_KEY=... \
 *     tsx scripts/generate-playground-previews.ts --confirm-budget-usd 15
 */
import { randomUUID } from 'node:crypto';
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { catalog, planGeneration } from '@media-router/catalog';
import type { Catalog, GenerateInput, Job, Operation } from '@media-router/contracts';

export const MAX_PREVIEW_BUDGET_USD = 25;
export const MAX_PREVIEW_BUDGET_MICROS = 25_000_000;

export const SKIPPED_DOCUMENTED_OR_WEIGHTS_ONLY_MODELS = new Set<string>([
  'qwen/image-2.1',
  'openai/gpt-4o-mini-tts',
  'minimax/speech-02-hd',
]);

export interface PreviewPlanItem {
  modelId: string;
  operation: Operation;
  outputSlug: string;
  routeId: string | null;
  estimatedCostMicros: number | null;
  reservationMicros: number | null;
  status: 'planned' | 'skipped-unexecutable' | 'skipped-over-budget' | 'skipped-unpriced';
  reason: string | null;
  request: GenerateInput;
}

export interface PreviewGenerationPlan {
  budgetMicros: number;
  totalEstimatedMicros: number;
  totalReservationMicros: number;
  items: PreviewPlanItem[];
}

export type PreviewReceiptStatus =
  'submitted_unknown' | 'submitted' | 'completed' | 'failed' | 'cancelled' | 'rejected';

export interface PreviewReceipt {
  outputSlug: string;
  modelId: string;
  operation: Operation;
  routeId: string | null;
  idempotencyKey: string;
  jobId: string | null;
  status: PreviewReceiptStatus;
  outputFile: string | null;
  estimatedCostMicros: number | null;
  reservationMicros?: number | null;
  settledMicros: number | null;
  updatedAt: string;
}

export interface PreviewStateFile {
  version: 1;
  origin: string;
  receipts: Record<string, PreviewReceipt>;
}

export interface LivePreviewRunOptions {
  origin?: string;
  apiKey?: string;
  outDir?: string;
  statePath?: string;
  fetchImpl?: typeof fetch;
  pollIntervalMs?: number;
  maxPollAttempts?: number;
}

export interface LivePreviewRunSummary {
  statePath: string;
  committedMicros: number;
  completedSlugs: string[];
  recoveredSlugs: string[];
  skippedSlugs: string[];
  uncertainSlugs: string[];
}

const FLAGSHIP_PREVIEW_REQUESTS: ReadonlyArray<{
  modelId: string;
  operation: Operation;
  outputSlug: string;
  input: GenerateInput['input'];
}> = [
  // Tier 1: Fast/low-cost image presets
  {
    modelId: 'bfl/flux-3-klein',
    operation: 'text-to-image',
    outputSlug: 'flux-3-klein-apothecary',
    input: {
      prompt:
        "Shot on Hasselblad X2D, 90mm macro lens at f/4, soft overcast window daylight. Amber apothecary bottle with crisp cream paper label reading 'LUMEN' resting on raw unbleached linen.",
      resolution: '1K',
      aspectRatio: '4:3',
      count: 1,
    },
  },
  {
    modelId: 'bytedance/seedream-5.0-flash',
    operation: 'text-to-image',
    outputSlug: 'seedream-5-0-flash-solstice',
    input: {
      prompt:
        "Clean studio product shot of a debossed matte forest-green skincare box labeled 'SOLSTICE 05' on brushed travertine, crisp key lighting, medium-format sharpness.",
      resolution: '1K',
      aspectRatio: '1:1',
      count: 1,
    },
  },
  {
    modelId: 'bytedance/seedream-5.5',
    operation: 'text-to-image',
    outputSlug: 'seedream-5-5-atelier',
    input: {
      prompt:
        "Editorial fashion studio portrait against seamless warm cream paper, tailored olive linen jacket, crisp studio key light with soft reflector fill, subtle woven label reading 'ATELIER 09', medium-format film clarity.",
      resolution: '1K',
      aspectRatio: '3:4',
      count: 1,
    },
  },
  {
    modelId: 'qwen/image-2.1-turbo',
    operation: 'text-to-image',
    outputSlug: 'qwen-image-2-1-turbo-monograph',
    input: {
      prompt:
        "Independent design bookstore corner window display with stacked linen monographs, 85mm lens f/4, crisp gold-leaf window lettering reading 'MONOGRAPH', warm morning light.",
      resolution: '1K',
      aspectRatio: '1:1',
      count: 1,
    },
  },
  {
    modelId: 'fal/qwen-image-3',
    operation: 'text-to-image',
    outputSlug: 'fal-qwen-image-3-atelier-mer',
    input: {
      prompt:
        "Minimalist coastal cafe exterior in bleached oak and limestone, clean enamel fascia sign reading 'ATELIER MER', 85mm lens, crisp natural daylight, realistic stucco and timber textures.",
      resolution: '1K',
      aspectRatio: '16:9',
      count: 1,
    },
  },
  {
    modelId: 'xai/grok-imagine-image-2.0',
    operation: 'text-to-image',
    outputSlug: 'grok-imagine-image-2-ceramic',
    input: {
      prompt:
        'Subject: matte sage-green ceramic pour-over dripper with hand-glazed rim. Setting: warm oak counter against plaster wall. Light: hard afternoon sun paired with subtle on-camera fill flash. Composition: clean 3/4 hero framing.',
      resolution: '1K',
      aspectRatio: '1:1',
      quality: 'low',
      count: 1,
    },
  },
  {
    modelId: 'google/nano-banana-2-lite',
    operation: 'text-to-image',
    outputSlug: 'nano-banana-2-lite-librairie',
    input: {
      prompt:
        "35mm street photograph of wooden crates of vintage art books outside a Paris bookshop, crisp painted fascia reading 'LIBRAIRIE', dappled morning plane-tree shadows.",
      resolution: '1K',
      aspectRatio: '4:3',
      count: 1,
    },
  },
  // Tier 2: Short 4s-5s 480p/720p video presets
  {
    modelId: 'alibaba/wan-3.0',
    operation: 'text-to-video',
    outputSlug: 'wan-3-0-espresso',
    input: {
      prompt:
        'Close-up macro shot of rich espresso pouring into a warm stoneware cup in soft morning cafe light, delicate crema forming and steam rising slowly.',
      resolution: '480p',
      duration: 2,
      aspectRatio: '16:9',
      count: 1,
    },
  },
  {
    modelId: 'bytedance/seedance-2.5-flash',
    operation: 'text-to-video',
    outputSlug: 'seedance-2-5-flash-bridge',
    input: {
      prompt:
        '0-2s: Wide establishing shot of a river valley at dusk with mist curling over steel trusses. 2-4s: An express passenger train glides smoothly across the bridge.',
      resolution: '480p',
      duration: 4,
      aspectRatio: '16:9',
      audio: false,
      count: 1,
    },
  },
  {
    modelId: 'kling/kling-4.0-flash',
    operation: 'text-to-video',
    outputSlug: 'kling-4-0-flash-greenhouse',
    input: {
      prompt:
        'Slow dolly-in over 4 seconds, 50mm lens, crisp droplets clinging to warm greenhouse glass with lush fern fronds swaying gently behind, soft rain patter.',
      resolution: '720p',
      duration: 4,
      aspectRatio: '16:9',
      count: 1,
    },
  },
  {
    modelId: 'minimax/h3-lite',
    operation: 'text-to-video',
    outputSlug: 'minimax-h3-lite-harbor',
    input: {
      prompt:
        'Two white wooden sailboats glide past a weathered stone breakwater into open sea. [Pan left, steady drone shot] Crisp morning coastal daylight and gentle water ripples, natural cinema look.',
      resolution: '480p',
      duration: 4,
      aspectRatio: '16:9',
      count: 1,
    },
  },
  {
    modelId: 'google/gemini-omni-1.1-flash',
    operation: 'text-to-video',
    outputSlug: 'gemini-omni-1-1-flash-cafe',
    input: {
      prompt:
        'Handheld medium shot across an outdoor bistro table as dappled sunlight shifts over a porcelain cup and folded newspaper. Subtle morning street tone and soft breeze.',
      resolution: '360p',
      duration: 4,
      aspectRatio: '16:9',
      count: 1,
    },
  },
  {
    modelId: 'xai/grok-imagine-video-1.5-lite',
    operation: 'text-to-video',
    outputSlug: 'grok-imagine-video-1-5-lite-tea',
    input: {
      prompt:
        'Smooth low-altitude tracking glide over terraced emerald tea slopes at dawn as thin valley clouds lift cleanly between ridges, soft morning wind.',
      resolution: '480p',
      duration: 4,
      aspectRatio: '16:9',
      audio: true,
      count: 1,
    },
  },
];

export function parseBudgetConfirmUsd(argv: readonly string[]): number | null {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    let rawValue: string | undefined;
    if (arg === '--confirm-budget-usd') {
      rawValue = argv[i + 1];
    } else if (arg.startsWith('--confirm-budget-usd=')) {
      rawValue = arg.slice('--confirm-budget-usd='.length);
    }
    if (rawValue !== undefined) {
      const parsed = Number(rawValue);
      if (!Number.isFinite(parsed) || parsed <= 0 || parsed > MAX_PREVIEW_BUDGET_USD) {
        throw new Error(
          `--confirm-budget-usd must be strictly > 0 and <= ${MAX_PREVIEW_BUDGET_USD} USD.`,
        );
      }
      return Math.round(parsed * 1_000_000);
    }
  }
  return null;
}

export function parseStateFileArg(argv: readonly string[]): string | null {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--state-file' && argv[i + 1]) {
      return resolve(argv[i + 1]!);
    }
    if (arg.startsWith('--state-file=')) {
      const value = arg.slice('--state-file='.length).trim();
      if (value) return resolve(value);
    }
  }
  return null;
}

export function buildPreviewGenerationPlan({
  budgetMicros = MAX_PREVIEW_BUDGET_MICROS,
  sourceCatalog = catalog,
}: {
  budgetMicros?: number;
  sourceCatalog?: Catalog;
} = {}): PreviewGenerationPlan {
  const cappedBudget = Math.min(Math.max(0, Math.round(budgetMicros)), MAX_PREVIEW_BUDGET_MICROS);
  let totalEstimatedMicros = 0;
  let totalReservationMicros = 0;
  const items: PreviewPlanItem[] = [];

  for (const spec of FLAGSHIP_PREVIEW_REQUESTS) {
    if (SKIPPED_DOCUMENTED_OR_WEIGHTS_ONLY_MODELS.has(spec.modelId)) {
      items.push({
        modelId: spec.modelId,
        operation: spec.operation,
        outputSlug: spec.outputSlug,
        routeId: null,
        estimatedCostMicros: null,
        reservationMicros: null,
        status: 'skipped-unexecutable',
        reason: 'Model is documented/weights-only without an executable adapter.',
        request: {
          modelId: spec.modelId,
          operation: spec.operation,
          input: spec.input,
        },
      });
      continue;
    }

    const activeRoutes = sourceCatalog.routes.filter(
      (route) =>
        route.modelId === spec.modelId &&
        route.status !== 'retired' &&
        route.adapter !== null &&
        route.operations.includes(spec.operation),
    );
    const request: GenerateInput = {
      modelId: spec.modelId,
      operation: spec.operation,
      input: spec.input,
      routing: { preference: 'cost', fallback: false },
      billing: 'managed',
    };

    if (!activeRoutes.length) {
      items.push({
        modelId: spec.modelId,
        operation: spec.operation,
        outputSlug: spec.outputSlug,
        routeId: null,
        estimatedCostMicros: null,
        reservationMicros: null,
        status: 'skipped-unexecutable',
        reason: 'No active executable route available.',
        request,
      });
      continue;
    }

    const plan = planGeneration(request, {
      executableRouteIds: activeRoutes.map((route) => route.id),
    });
    const selected = plan.candidates.find((c) => c.routeId === plan.selectedRouteId);
    const cost = selected?.estimatedCostMicros ?? null;
    const reserve =
      plan.reservationMicros ??
      (plan.selectedRouteId
        ? (plan.candidateReservationMicros?.[plan.selectedRouteId] ?? cost)
        : null);

    if (!plan.selectedRouteId || cost === null || reserve === null) {
      items.push({
        modelId: spec.modelId,
        operation: spec.operation,
        outputSlug: spec.outputSlug,
        routeId: plan.selectedRouteId,
        estimatedCostMicros: null,
        reservationMicros: null,
        status: 'skipped-unpriced',
        reason: selected?.reason ?? 'No catalog-qualified price for preview configuration.',
        request,
      });
      continue;
    }

    if (totalReservationMicros + reserve > cappedBudget) {
      items.push({
        modelId: spec.modelId,
        operation: spec.operation,
        outputSlug: spec.outputSlug,
        routeId: plan.selectedRouteId,
        estimatedCostMicros: cost,
        reservationMicros: reserve,
        status: 'skipped-over-budget',
        reason: `Exceeds confirmed budget cap ($${(cappedBudget / 1_000_000).toFixed(2)} USD).`,
        request: { ...request, routeId: plan.selectedRouteId },
      });
      continue;
    }

    totalEstimatedMicros += cost;
    totalReservationMicros += reserve;
    items.push({
      modelId: spec.modelId,
      operation: spec.operation,
      outputSlug: spec.outputSlug,
      routeId: plan.selectedRouteId,
      estimatedCostMicros: cost,
      reservationMicros: reserve,
      status: 'planned',
      reason: null,
      request: { ...request, routeId: plan.selectedRouteId },
    });
  }

  return {
    budgetMicros: cappedBudget,
    totalEstimatedMicros,
    totalReservationMicros,
    items,
  };
}

function extensionFromMediaType(mediaType: string): string {
  const clean = mediaType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (clean === 'image/png') return 'png';
  if (clean === 'image/jpeg') return 'jpg';
  if (clean === 'image/webp') return 'webp';
  if (clean === 'video/mp4') return 'mp4';
  if (clean === 'video/webm') return 'webm';
  return 'bin';
}

const DEFINITIVE_REJECTION_STATUSES = new Set([400, 401, 403, 404, 422]);

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function loadPreviewState(statePath: string, origin: string): Promise<PreviewStateFile> {
  try {
    const raw = await readFile(statePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PreviewStateFile>;
    if (
      parsed.version !== 1 ||
      typeof parsed.origin !== 'string' ||
      !parsed.receipts ||
      typeof parsed.receipts !== 'object' ||
      Array.isArray(parsed.receipts)
    ) {
      throw new Error(`Invalid preview receipt state file at ${statePath}.`);
    }
    if (parsed.origin !== origin) {
      throw new Error(
        `Preview receipt state file ${statePath} belongs to gateway origin ${parsed.origin}, not ${origin}.`,
      );
    }
    return {
      version: 1,
      origin: parsed.origin,
      receipts: { ...parsed.receipts },
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return { version: 1, origin, receipts: {} };
    }
    throw error;
  }
}

async function persistPreviewState(statePath: string, state: PreviewStateFile): Promise<void> {
  await mkdir(dirname(statePath), { recursive: true });
  const tmpPath = `${statePath}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(tmpPath, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  await rename(tmpPath, statePath);
}

function committedReceiptMicros(state: PreviewStateFile): number {
  let total = 0;
  for (const receipt of Object.values(state.receipts)) {
    if (receipt.status === 'rejected') continue;
    total += receipt.settledMicros ?? receipt.reservationMicros ?? receipt.estimatedCostMicros ?? 0;
  }
  return total;
}

function isValidJobPayload(value: unknown): value is Job {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { id?: unknown }).id === 'string' &&
    (value as { id: string }).id.trim().length > 0 &&
    typeof (value as { status?: unknown }).status === 'string'
  );
}

export async function runLivePreviewGeneration(
  plan: PreviewGenerationPlan,
  options: LivePreviewRunOptions = {},
): Promise<LivePreviewRunSummary> {
  const origin = (options.origin ?? process.env.OPENGEN_GATEWAY_ORIGIN)?.replace(/\/$/, '');
  const apiKey = (options.apiKey ?? process.env.OPENGEN_API_KEY)?.trim();
  if (!origin || !apiKey) {
    throw new Error(
      'OPENGEN_GATEWAY_ORIGIN and OPENGEN_API_KEY are required when running live preview generation.',
    );
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const pollIntervalMs = options.pollIntervalMs ?? 2000;
  const maxPollAttempts = options.maxPollAttempts ?? 90;
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const outDir = options.outDir ?? resolve(scriptDir, '../apps/web/public/playground-examples');
  const statePath =
    options.statePath ?? resolve(scriptDir, '../.local/playground-preview-receipts.json');

  await mkdir(outDir, { recursive: true });
  const state = await loadPreviewState(statePath, origin);

  const completedSlugs: string[] = [];
  const recoveredSlugs: string[] = [];
  const skippedSlugs: string[] = [];
  const uncertainSlugs: string[] = [];

  for (const item of plan.items) {
    const itemCapMicros = item.reservationMicros ?? item.estimatedCostMicros;
    if (item.status !== 'planned' || item.estimatedCostMicros === null || itemCapMicros === null)
      continue;
    if (!/^[a-z0-9-]+$/i.test(item.outputSlug)) {
      throw new Error(`Invalid preview outputSlug: ${item.outputSlug}`);
    }

    const existing = state.receipts[item.outputSlug];
    let job: Job | null = null;
    let recovered = false;

    if (existing) {
      if (existing.status === 'completed') {
        if (existing.outputFile && (await fileExists(resolve(outDir, existing.outputFile)))) {
          skippedSlugs.push(item.outputSlug);
          continue;
        }
        if (!existing.jobId) {
          console.warn(
            `Skipping ${item.outputSlug}: receipt is marked completed without a jobId; refusing to re-submit.`,
          );
          skippedSlugs.push(item.outputSlug);
          continue;
        }
        try {
          const getRes = await fetchImpl(
            `${origin}/v1/generations/${encodeURIComponent(existing.jobId)}`,
            { headers: { authorization: `Bearer ${apiKey}` } },
          );
          if (getRes.ok) {
            const parsed = (await getRes.json()) as unknown;
            if (isValidJobPayload(parsed)) {
              job = parsed;
              recovered = true;
            }
          }
        } catch {
          // Leave receipt untouched for future read-only recovery.
        }
        if (!job) {
          console.warn(
            `Unable to re-read completed job ${existing.jobId} for ${item.outputSlug}; refusing to submit a replacement.`,
          );
          uncertainSlugs.push(item.outputSlug);
          continue;
        }
      } else if (
        existing.status === 'failed' ||
        existing.status === 'cancelled' ||
        existing.status === 'rejected'
      ) {
        console.warn(
          `Skipping ${item.outputSlug}: prior receipt ended with status=${existing.status} (key=${existing.idempotencyKey}); clear this receipt explicitly after review before retrying.`,
        );
        skippedSlugs.push(item.outputSlug);
        continue;
      } else if (existing.jobId) {
        try {
          const getRes = await fetchImpl(
            `${origin}/v1/generations/${encodeURIComponent(existing.jobId)}`,
            { headers: { authorization: `Bearer ${apiKey}` } },
          );
          if (getRes.ok) {
            const parsed = (await getRes.json()) as unknown;
            if (isValidJobPayload(parsed)) {
              job = parsed;
              recovered = true;
            }
          }
        } catch {
          // Keep receipt with persisted jobId for subsequent resume.
        }
        if (!job) {
          console.warn(
            `Could not resume job ${existing.jobId} for ${item.outputSlug}; keeping persisted receipt without submitting a replacement.`,
          );
          uncertainSlugs.push(item.outputSlug);
          continue;
        }
      } else {
        // Prior submission acceptance is unknown: perform read-only lookup using the persisted key.
        let lookupStatus: number | null = null;
        try {
          const lookupRes = await fetchImpl(
            `${origin}/v1/generations/lookup?${new URLSearchParams({ idempotencyKey: existing.idempotencyKey })}`,
            { headers: { authorization: `Bearer ${apiKey}` } },
          );
          lookupStatus = lookupRes.status;
          if (lookupRes.ok) {
            const parsed = (await lookupRes.json()) as unknown;
            if (isValidJobPayload(parsed)) {
              job = parsed;
              recovered = true;
              existing.jobId = parsed.id;
              existing.status = 'submitted';
              existing.settledMicros = parsed.settledMicros ?? existing.settledMicros;
              existing.updatedAt = new Date().toISOString();
              await persistPreviewState(statePath, state);
            }
          }
        } catch {
          lookupStatus = null;
        }
        if (!job) {
          console.warn(
            `Submission acceptance for ${item.outputSlug} (key=${existing.idempotencyKey}) remains unknown (lookup status=${lookupStatus ?? 'network-error'}). Repeat read-only lookup later or reconcile with the operator; refusing to submit a replacement.`,
          );
          uncertainSlugs.push(item.outputSlug);
          continue;
        }
      }
    } else {
      if (committedReceiptMicros(state) + itemCapMicros > plan.budgetMicros) {
        console.warn(`Stopping before ${item.modelId}: would exceed budget cap.`);
        break;
      }
      const idempotencyKey = `preview-${item.outputSlug}-${randomUUID()}`;
      const receipt: PreviewReceipt = {
        outputSlug: item.outputSlug,
        modelId: item.modelId,
        operation: item.operation,
        routeId: item.routeId,
        idempotencyKey,
        jobId: null,
        status: 'submitted_unknown',
        outputFile: null,
        estimatedCostMicros: item.estimatedCostMicros,
        reservationMicros: itemCapMicros,
        settledMicros: null,
        updatedAt: new Date().toISOString(),
      };
      state.receipts[item.outputSlug] = receipt;
      // Persist the idempotency key durably BEFORE issuing the paid submission.
      await persistPreviewState(statePath, state);

      try {
        const submitRes = await fetchImpl(`${origin}/v1/generations`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${apiKey}`,
            'content-type': 'application/json',
            'idempotency-key': idempotencyKey,
          },
          body: JSON.stringify({
            ...item.request,
            maxCostMicros: itemCapMicros,
          }),
        });
        if (!submitRes.ok) {
          if (DEFINITIVE_REJECTION_STATUSES.has(submitRes.status)) {
            receipt.status = 'rejected';
            receipt.updatedAt = new Date().toISOString();
            await persistPreviewState(statePath, state);
            console.warn(`Rejected ${item.modelId}: gateway returned ${submitRes.status}`);
            skippedSlugs.push(item.outputSlug);
          } else {
            console.warn(
              `Submission status uncertain for ${item.modelId} (HTTP ${submitRes.status}); retained persisted key ${idempotencyKey} in ${statePath} for read-only recovery.`,
            );
            uncertainSlugs.push(item.outputSlug);
          }
          continue;
        }
        const parsed = (await submitRes.json()) as unknown;
        if (!isValidJobPayload(parsed)) {
          console.warn(
            `Malformed submission response for ${item.modelId}; retained persisted key ${idempotencyKey} in ${statePath} for read-only recovery.`,
          );
          uncertainSlugs.push(item.outputSlug);
          continue;
        }
        job = parsed;
        receipt.jobId = parsed.id;
        receipt.status = 'submitted';
        receipt.settledMicros = parsed.settledMicros ?? null;
        receipt.updatedAt = new Date().toISOString();
        await persistPreviewState(statePath, state);
      } catch (error) {
        console.warn(
          `Lost response submitting ${item.modelId} (${error instanceof Error ? error.message : String(error)}); retained persisted key ${idempotencyKey} in ${statePath} for read-only recovery.`,
        );
        uncertainSlugs.push(item.outputSlug);
        continue;
      }
    }

    const receipt = state.receipts[item.outputSlug]!;
    for (let attempt = 0; attempt < maxPollAttempts; attempt++) {
      if (
        ['succeeded', 'failed', 'cancelled', 'submission-unknown'].includes(job.status) &&
        (job.status !== 'succeeded' || job.deliveryStatus === 'available')
      ) {
        break;
      }
      if (pollIntervalMs > 0) {
        await new Promise((r) => setTimeout(r, pollIntervalMs));
      }
      try {
        const pollRes = await fetchImpl(`${origin}/v1/generations/${encodeURIComponent(job.id)}`, {
          headers: { authorization: `Bearer ${apiKey}` },
        });
        if (pollRes.ok) {
          const parsed = (await pollRes.json()) as unknown;
          if (isValidJobPayload(parsed)) job = parsed;
        }
      } catch {
        // Transient poll failure; keep polling with the same persisted jobId.
      }
    }

    if (job.settledMicros !== undefined && job.settledMicros !== null) {
      receipt.settledMicros = job.settledMicros;
    }

    if (job.status === 'failed' || job.status === 'cancelled') {
      receipt.status = job.status;
      receipt.updatedAt = new Date().toISOString();
      await persistPreviewState(statePath, state);
      skippedSlugs.push(item.outputSlug);
      continue;
    }

    if (job.status === 'succeeded' && job.deliveryStatus === 'available' && job.outputs[0]?.url) {
      const output = job.outputs[0]!;
      try {
        const mediaRes = await fetchImpl(output.url);
        if (mediaRes.ok) {
          const bytes = new Uint8Array(await mediaRes.arrayBuffer());
          const ext = extensionFromMediaType(output.mediaType);
          const filename = `${item.outputSlug}.${ext}`;
          const dest = resolve(outDir, filename);
          await writeFile(dest, bytes);
          receipt.status = 'completed';
          receipt.outputFile = filename;
          receipt.updatedAt = new Date().toISOString();
          await persistPreviewState(statePath, state);
          completedSlugs.push(item.outputSlug);
          if (recovered) recoveredSlugs.push(item.outputSlug);
          console.log(`Saved verified preview: ${dest}`);
          continue;
        }
      } catch {
        // Keep receipt in 'submitted' state with jobId so next run downloads without re-submitting.
      }
    }

    receipt.updatedAt = new Date().toISOString();
    await persistPreviewState(statePath, state);
    uncertainSlugs.push(item.outputSlug);
  }

  const committedMicros = committedReceiptMicros(state);
  console.log(`Total committed preview spend: $${(committedMicros / 1_000_000).toFixed(4)} USD`);
  return {
    statePath,
    committedMicros,
    completedSlugs,
    recoveredSlugs,
    skippedSlugs,
    uncertainSlugs,
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const confirmedMicros = parseBudgetConfirmUsd(argv);
  const statePath = parseStateFileArg(argv) ?? undefined;
  const plan = buildPreviewGenerationPlan({
    budgetMicros: confirmedMicros ?? MAX_PREVIEW_BUDGET_MICROS,
  });

  if (dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          budgetUsd: plan.budgetMicros / 1_000_000,
          totalEstimatedUsd: Number((plan.totalEstimatedMicros / 1_000_000).toFixed(6)),
          totalReservationUsd: Number((plan.totalReservationMicros / 1_000_000).toFixed(6)),
          items: plan.items.map((item) => ({
            modelId: item.modelId,
            operation: item.operation,
            routeId: item.routeId,
            estimatedUsd:
              item.estimatedCostMicros !== null
                ? Number((item.estimatedCostMicros / 1_000_000).toFixed(6))
                : null,
            maxCostUsd:
              item.reservationMicros !== null
                ? Number((item.reservationMicros / 1_000_000).toFixed(6))
                : null,
            status: item.status,
            reason: item.reason,
          })),
        },
        null,
        2,
      ),
    );
    return;
  }

  if (process.env.OPEN_GEN_LIVE_PREVIEWS !== '1' || confirmedMicros === null) {
    console.error(
      'Refusing to execute live billable provider calls without BOTH OPEN_GEN_LIVE_PREVIEWS=1 and --confirm-budget-usd <N> (0 < N <= 25). Pass --dry-run to inspect the catalog cost plan.',
    );
    process.exitCode = 1;
    return;
  }

  await runLivePreviewGeneration(plan, { statePath });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
