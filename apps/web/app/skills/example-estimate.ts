import type { InspectVideoResult } from '@media-router/contracts';
import type { SkillShowcaseExample } from '../edition-contract';

export interface BatchEstimateRequestItem {
  modelId: string;
  operation: string;
  billing: 'managed';
  input: Record<string, unknown>;
}

export interface LiveWorkflowEstimateItem {
  modelId: string;
  operation: string;
  count: number;
  unitCostMicros: number | null;
  subtotalMicros: number | null;
}

export interface LiveWorkflowEstimate {
  totalEstimatedMicros: number | null;
  recommendedMaxMicros: number | null;
  unknownCount: number;
  shotCount: number;
  videoSegmentCount: number;
  quotedDurationSeconds: number;
  totalDurationSeconds: number;
  items: LiveWorkflowEstimateItem[];
}

export interface WorkflowEstimatePlan {
  requests: BatchEstimateRequestItem[];
  shotCount: number;
  videoSegmentCount: number;
  quotedDurationSeconds: number;
  totalDurationSeconds: number;
}

const DEFAULT_IMAGE_MODEL_ID = 'openai/gpt-image-2.5-flare';

const IMAGE_MODEL_IDS = new Set([
  DEFAULT_IMAGE_MODEL_ID,
  'openai/gpt-image-2.6-sunburst',
  'google/nano-banana-3',
  'kling/kling-image-4.0',
  'bytedance/seedream-5.5',
]);

const AUDIO_MODEL_IDS = new Set([
  'bytedance/seed-audio-1.5',
  'elevenlabs/eleven-v4-turbo',
  'alibaba/cosyvoice-v3-flash',
]);

const MIN_VIDEO_SEGMENT_SECONDS = 4;
const MAX_VIDEO_SEGMENT_SECONDS = 30;
const MAX_ESTIMATE_BATCH_SIZE = 20;

/**
 * Splits a shot duration into valid catalog video generation lengths (`4..30s`)
 * whose sum preserves the full duration instead of truncating long shots.
 */
export function splitShotDurationSeconds(rawSeconds: number): number[] {
  const target =
    Number.isFinite(rawSeconds) && rawSeconds > 0
      ? Math.max(MIN_VIDEO_SEGMENT_SECONDS, Math.ceil(rawSeconds))
      : 5;
  if (target <= MAX_VIDEO_SEGMENT_SECONDS) return [target];
  const segments: number[] = [];
  let remaining = target;
  while (remaining > MAX_VIDEO_SEGMENT_SECONDS) {
    // Keep the trailing segment at least MIN_VIDEO_SEGMENT_SECONDS so every chunk is catalog-valid.
    if (remaining - MAX_VIDEO_SEGMENT_SECONDS < MIN_VIDEO_SEGMENT_SECONDS) {
      const first = remaining - MIN_VIDEO_SEGMENT_SECONDS;
      segments.push(first, MIN_VIDEO_SEGMENT_SECONDS);
      remaining = 0;
    } else {
      segments.push(MAX_VIDEO_SEGMENT_SECONDS);
      remaining -= MAX_VIDEO_SEGMENT_SECONDS;
    }
  }
  if (remaining > 0) {
    segments.push(Math.max(MIN_VIDEO_SEGMENT_SECONDS, remaining));
  }
  return segments;
}

/**
 * Builds canonical batch pricing requests for a Reverse Video workflow so both
 * example dialogs and live browser clip inspections display full catalog-sourced
 * managed estimates rather than hardcoded or truncated rates.
 */
export function buildWorkflowEstimatePlan(params: {
  shotDurationsSeconds: readonly number[];
  totalDurationSeconds: number;
  hasAudio?: boolean;
  preferredModels?: readonly string[];
}): WorkflowEstimatePlan {
  const shots =
    params.shotDurationsSeconds.length > 0
      ? params.shotDurationsSeconds
      : [params.totalDurationSeconds > 0 ? params.totalDurationSeconds : 5];
  const models = params.preferredModels ?? [];
  const imageModel = models.find((id) => IMAGE_MODEL_IDS.has(id)) ?? DEFAULT_IMAGE_MODEL_ID;
  const audioModel = models.find((id) => AUDIO_MODEL_IDS.has(id));
  const includeAudio = params.hasAudio !== false || Boolean(audioModel);

  const requests: BatchEstimateRequestItem[] = [
    {
      modelId: imageModel,
      operation: 'text-to-image',
      billing: 'managed',
      input:
        imageModel === DEFAULT_IMAGE_MODEL_ID
          ? { prompt: 'Clean anchor frame plate', quality: 'low', resolution: '1K' }
          : { prompt: 'Clean anchor frame plate' },
    },
  ];

  let videoSegmentCount = 0;
  let quotedDurationSeconds = 0;
  for (let i = 0; i < shots.length; i++) {
    const segments = splitShotDurationSeconds(shots[i]!);
    for (let part = 0; part < segments.length; part++) {
      const duration = segments[part]!;
      videoSegmentCount += 1;
      quotedDurationSeconds += duration;
      requests.push({
        modelId: 'bytedance/seedance-2.5',
        operation: 'image-to-video',
        billing: 'managed',
        input: {
          firstFrame: { assetKey: 'REPLACE_WITH_GENERATED_IMAGE_KEY' },
          audio: includeAudio,
          prompt:
            segments.length > 1
              ? `Recreated shot ${i + 1} (part ${part + 1}/${segments.length})`
              : `Recreated shot ${i + 1}`,
          duration,
          resolution: '720p',
        },
      });
    }
  }

  if (includeAudio) {
    requests.push({
      modelId: 'bytedance/seed-audio-1.5',
      operation: 'text-to-audio',
      billing: 'managed',
      input: {
        prompt: '[Original instrumental score matching clip pacing.]',
        outputFormat: 'mp3',
      },
    });
  }

  const totalDurationSeconds =
    Number.isFinite(params.totalDurationSeconds) && params.totalDurationSeconds > 0
      ? params.totalDurationSeconds
      : quotedDurationSeconds;

  return {
    requests,
    shotCount: shots.length,
    videoSegmentCount,
    quotedDurationSeconds,
    totalDurationSeconds,
  };
}

export function buildExampleEstimatePlan(example: SkillShowcaseExample): WorkflowEstimatePlan {
  const safeShots = Math.max(1, Math.round(example.workflow.shotCount || 1));
  const totalDuration = example.media.replicaDurationSeconds ?? example.source.durationSeconds;
  const perShot = totalDuration > 0 ? totalDuration / safeShots : 5;
  return buildWorkflowEstimatePlan({
    shotDurationsSeconds: Array.from({ length: safeShots }, () => perShot),
    totalDurationSeconds: totalDuration,
    hasAudio: true,
    preferredModels: example.workflow.models,
  });
}

export function buildExampleEstimateRequests(
  example: SkillShowcaseExample,
): BatchEstimateRequestItem[] {
  return buildExampleEstimatePlan(example).requests;
}

export function buildInspectedClipEstimatePlan(result: InspectVideoResult): WorkflowEstimatePlan {
  const shotDurationsSeconds =
    result.shots.length > 0
      ? result.shots.map((shot) => shot.durationSeconds)
      : [result.probe.durationSeconds];
  return buildWorkflowEstimatePlan({
    shotDurationsSeconds,
    totalDurationSeconds: result.probe.durationSeconds,
    hasAudio: result.probe.hasAudio,
  });
}

export function buildInspectedClipEstimateRequests(
  result: InspectVideoResult,
): BatchEstimateRequestItem[] {
  return buildInspectedClipEstimatePlan(result).requests;
}

export async function fetchWorkflowBatchEstimate(
  plan: WorkflowEstimatePlan,
  options: { signal?: AbortSignal; fetchFn?: typeof fetch } = {},
): Promise<LiveWorkflowEstimate> {
  const fetchFn = options.fetchFn ?? fetch;
  const grouped = new Map<string, LiveWorkflowEstimateItem>();
  let totalEstimatedMicros: number | null = 0;
  let recommendedMaxMicros: number | null = 0;
  let unknownCount = 0;

  for (let offset = 0; offset < plan.requests.length; offset += MAX_ESTIMATE_BATCH_SIZE) {
    const chunk = plan.requests.slice(offset, offset + MAX_ESTIMATE_BATCH_SIZE);
    const response = await fetchFn('/v1/pricing/estimate/batch', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({ requests: chunk }),
      signal: options.signal,
    });
    if (!response.ok) {
      throw new Error(`Estimate unavailable (HTTP ${response.status}).`);
    }
    const json = (await response.json()) as {
      totalEstimatedCostMicros?: number | null;
      totalLowestEstimatedCostMicros?: number | null;
      totalRecommendedMaxCostMicros?: number | null;
      unknownEstimateCount?: number;
      estimates?: Array<{
        modelId?: string;
        operation?: string;
        selectedRouteId?: string;
        selected?: { routeId?: string; estimatedCostMicros?: number | null } | null;
        lowestEstimatedCostMicros?: number | null;
        candidates?: Array<{
          routeId?: string;
          executable?: boolean;
          estimatedCostMicros?: number | null;
        }>;
      }>;
    };

    const chunkTotal = json.totalEstimatedCostMicros ?? json.totalLowestEstimatedCostMicros ?? null;
    totalEstimatedMicros =
      totalEstimatedMicros !== null && chunkTotal !== null
        ? totalEstimatedMicros + chunkTotal
        : null;
    const chunkMax = json.totalRecommendedMaxCostMicros ?? null;
    recommendedMaxMicros =
      recommendedMaxMicros !== null && chunkMax !== null ? recommendedMaxMicros + chunkMax : null;
    unknownCount += json.unknownEstimateCount ?? 0;

    for (let i = 0; i < (json.estimates ?? []).length; i++) {
      const entry = json.estimates![i]!;
      const req = chunk[i];
      const modelId = entry.modelId ?? req?.modelId ?? 'unknown';
      const operation = entry.operation ?? req?.operation ?? 'unknown';
      const routeId = entry.selectedRouteId ?? entry.selected?.routeId;
      const chosen = entry.candidates?.find(
        (c) => routeId && c.routeId === routeId && c.executable !== false,
      );
      const cost =
        chosen?.estimatedCostMicros ??
        entry.selected?.estimatedCostMicros ??
        entry.lowestEstimatedCostMicros ??
        null;
      const groupKey = `${modelId}::${operation}`;
      const existing = grouped.get(groupKey);
      if (!existing) {
        grouped.set(groupKey, {
          modelId,
          operation,
          count: 1,
          unitCostMicros: cost,
          subtotalMicros: cost,
        });
      } else {
        existing.count += 1;
        existing.subtotalMicros =
          existing.subtotalMicros !== null && cost !== null ? existing.subtotalMicros + cost : null;
      }
    }
  }

  return {
    totalEstimatedMicros,
    recommendedMaxMicros,
    unknownCount,
    shotCount: plan.shotCount,
    videoSegmentCount: plan.videoSegmentCount,
    quotedDurationSeconds: plan.quotedDurationSeconds,
    totalDurationSeconds: plan.totalDurationSeconds,
    items: [...grouped.values()],
  };
}
