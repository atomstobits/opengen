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
import { mkdir, writeFile } from 'node:fs/promises';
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
  status: 'planned' | 'skipped-unexecutable' | 'skipped-over-budget' | 'skipped-unpriced';
  reason: string | null;
  request: GenerateInput;
}

export interface PreviewGenerationPlan {
  budgetMicros: number;
  totalEstimatedMicros: number;
  items: PreviewPlanItem[];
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

export function buildPreviewGenerationPlan({
  budgetMicros = MAX_PREVIEW_BUDGET_MICROS,
  sourceCatalog = catalog,
}: {
  budgetMicros?: number;
  sourceCatalog?: Catalog;
} = {}): PreviewGenerationPlan {
  const cappedBudget = Math.min(Math.max(0, Math.round(budgetMicros)), MAX_PREVIEW_BUDGET_MICROS);
  let totalEstimatedMicros = 0;
  const items: PreviewPlanItem[] = [];

  for (const spec of FLAGSHIP_PREVIEW_REQUESTS) {
    if (SKIPPED_DOCUMENTED_OR_WEIGHTS_ONLY_MODELS.has(spec.modelId)) {
      items.push({
        modelId: spec.modelId,
        operation: spec.operation,
        outputSlug: spec.outputSlug,
        routeId: null,
        estimatedCostMicros: null,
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

    if (!plan.selectedRouteId || cost === null) {
      items.push({
        modelId: spec.modelId,
        operation: spec.operation,
        outputSlug: spec.outputSlug,
        routeId: plan.selectedRouteId,
        estimatedCostMicros: null,
        status: 'skipped-unpriced',
        reason: selected?.reason ?? 'No catalog-qualified price for preview configuration.',
        request,
      });
      continue;
    }

    if (totalEstimatedMicros + cost > cappedBudget) {
      items.push({
        modelId: spec.modelId,
        operation: spec.operation,
        outputSlug: spec.outputSlug,
        routeId: plan.selectedRouteId,
        estimatedCostMicros: cost,
        status: 'skipped-over-budget',
        reason: `Exceeds confirmed budget cap ($${(cappedBudget / 1_000_000).toFixed(2)} USD).`,
        request: { ...request, routeId: plan.selectedRouteId },
      });
      continue;
    }

    totalEstimatedMicros += cost;
    items.push({
      modelId: spec.modelId,
      operation: spec.operation,
      outputSlug: spec.outputSlug,
      routeId: plan.selectedRouteId,
      estimatedCostMicros: cost,
      status: 'planned',
      reason: null,
      request: { ...request, routeId: plan.selectedRouteId },
    });
  }

  return {
    budgetMicros: cappedBudget,
    totalEstimatedMicros,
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

async function runLivePreviewGeneration(plan: PreviewGenerationPlan) {
  const origin = process.env.OPENGEN_GATEWAY_ORIGIN?.replace(/\/$/, '');
  const apiKey = process.env.OPENGEN_API_KEY?.trim();
  if (!origin || !apiKey) {
    throw new Error(
      'OPENGEN_GATEWAY_ORIGIN and OPENGEN_API_KEY are required when running live preview generation.',
    );
  }
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const outDir = resolve(scriptDir, '../apps/web/public/playground-examples');
  await mkdir(outDir, { recursive: true });

  let spentMicros = 0;
  for (const item of plan.items) {
    if (item.status !== 'planned' || item.estimatedCostMicros === null) continue;
    if (spentMicros + item.estimatedCostMicros > plan.budgetMicros) {
      console.warn(`Stopping before ${item.modelId}: would exceed budget cap.`);
      break;
    }
    const submitRes = await fetch(`${origin}/v1/generations`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
        'idempotency-key': `preview-${item.outputSlug}-${randomUUID()}`,
      },
      body: JSON.stringify({
        ...item.request,
        maxCostMicros: item.estimatedCostMicros,
      }),
    });
    if (!submitRes.ok) {
      console.warn(`Skipped ${item.modelId}: gateway returned ${submitRes.status}`);
      continue;
    }
    let job = (await submitRes.json()) as Job;
    for (let attempt = 0; attempt < 90; attempt++) {
      if (
        ['succeeded', 'failed', 'cancelled'].includes(job.status) &&
        (job.status !== 'succeeded' || job.deliveryStatus === 'available')
      ) {
        break;
      }
      await new Promise((r) => setTimeout(r, 2000));
      const pollRes = await fetch(`${origin}/v1/generations/${encodeURIComponent(job.id)}`, {
        headers: { authorization: `Bearer ${apiKey}` },
      });
      if (pollRes.ok) job = (await pollRes.json()) as Job;
    }
    spentMicros += job.settledMicros ?? item.estimatedCostMicros;
    if (job.status === 'succeeded' && job.outputs[0]?.url) {
      const output = job.outputs[0]!;
      const mediaRes = await fetch(output.url);
      if (mediaRes.ok) {
        const bytes = new Uint8Array(await mediaRes.arrayBuffer());
        const ext = extensionFromMediaType(output.mediaType);
        const dest = resolve(outDir, `${item.outputSlug}.${ext}`);
        await writeFile(dest, bytes);
        console.log(`Saved verified preview: ${dest}`);
      }
    }
  }
  console.log(`Total live preview spend: $${(spentMicros / 1_000_000).toFixed(4)} USD`);
}

async function main() {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const confirmedMicros = parseBudgetConfirmUsd(argv);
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
          items: plan.items.map((item) => ({
            modelId: item.modelId,
            operation: item.operation,
            routeId: item.routeId,
            estimatedUsd:
              item.estimatedCostMicros !== null
                ? Number((item.estimatedCostMicros / 1_000_000).toFixed(6))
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

  await runLivePreviewGeneration(plan);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
