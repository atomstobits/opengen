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
  items: LiveWorkflowEstimateItem[];
}

const IMAGE_MODEL_IDS = new Set([
  'openai/gpt-image-2',
  'openai/gpt-image-2.6-sunburst',
  'google/nano-banana-3',
  'kling/kling-image-4.0',
  'bytedance/seedream-5.5',
]);

const AUDIO_MODEL_IDS = new Set([
  'bytedance/seed-audio-1.5',
  'elevenlabs/eleven-v4-turbo',
  'alibaba/cosyvoice-v3-flash',
  'alibaba/cosyvoice-v3-plus',
]);

function clampShotDurationSeconds(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 5;
  return Math.max(4, Math.min(12, Math.round(seconds)));
}

/**
 * Builds canonical batch pricing requests for a Reverse Video workflow so both
 * example dialogs and live browser clip inspections display catalog-sourced
 * managed estimates rather than hardcoded rates.
 */
export function buildWorkflowEstimateRequests(params: {
  shotCount: number;
  totalDurationSeconds: number;
  hasAudio?: boolean;
  preferredModels?: readonly string[];
}): BatchEstimateRequestItem[] {
  const safeShots = Math.max(1, Math.min(18, Math.round(params.shotCount || 1)));
  const perShotSeconds = clampShotDurationSeconds(
    params.totalDurationSeconds > 0 ? params.totalDurationSeconds / safeShots : 5,
  );
  const models = params.preferredModels ?? [];
  const imageModel = models.find((id) => IMAGE_MODEL_IDS.has(id)) ?? 'openai/gpt-image-2';
  const audioModel = models.find((id) => AUDIO_MODEL_IDS.has(id));
  const includeAudio = params.hasAudio !== false || Boolean(audioModel);

  // Use reliable canonical catalog video route (Seedance 2.5 720p with native audio)
  // when estimating generic clips, since it accepts 4-30s image-to-video uniformly.
  const requests: BatchEstimateRequestItem[] = [
    {
      modelId: imageModel,
      operation: 'text-to-image',
      billing: 'managed',
      input:
        imageModel === 'openai/gpt-image-2'
          ? { prompt: 'Clean anchor frame plate', quality: 'low', resolution: '1K' }
          : { prompt: 'Clean anchor frame plate' },
    },
  ];

  for (let i = 0; i < safeShots; i++) {
    requests.push({
      modelId: 'bytedance/seedance-2.5',
      operation: 'image-to-video',
      billing: 'managed',
      input: {
        firstFrame: { assetKey: 'REPLACE_WITH_GENERATED_IMAGE_KEY' },
        audio: includeAudio,
        prompt: `Recreated shot ${i + 1}`,
        duration: perShotSeconds,
        resolution: '720p',
      },
    });
  }

  if (includeAudio && requests.length < 20) {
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

  return requests;
}

export function buildExampleEstimateRequests(
  example: SkillShowcaseExample,
): BatchEstimateRequestItem[] {
  return buildWorkflowEstimateRequests({
    shotCount: example.workflow.shotCount,
    totalDurationSeconds: example.media.replicaDurationSeconds ?? example.source.durationSeconds,
    hasAudio: true,
    preferredModels: example.workflow.models,
  });
}

export function buildInspectedClipEstimateRequests(
  result: InspectVideoResult,
): BatchEstimateRequestItem[] {
  const shotCount = Math.max(1, result.shots.length);
  const requests: BatchEstimateRequestItem[] = [
    {
      modelId: 'openai/gpt-image-2',
      operation: 'text-to-image',
      billing: 'managed',
      input: {
        prompt: 'Clean anchor frame plate without burned-in text',
        quality: 'low',
        resolution: '1K',
      },
    },
  ];

  const shotsToQuote =
    result.shots.length > 0
      ? result.shots.slice(0, 18)
      : [
          {
            index: 0,
            startSeconds: 0,
            endSeconds: result.probe.durationSeconds,
            durationSeconds: result.probe.durationSeconds,
            midSeconds: result.probe.durationSeconds / 2,
          },
        ];

  for (const shot of shotsToQuote) {
    requests.push({
      modelId: 'bytedance/seedance-2.5',
      operation: 'image-to-video',
      billing: 'managed',
      input: {
        firstFrame: { assetKey: 'REPLACE_WITH_GENERATED_IMAGE_KEY' },
        audio: result.probe.hasAudio,
        prompt: `Recreated shot ${shot.index + 1}`,
        duration: clampShotDurationSeconds(shot.durationSeconds),
        resolution: '720p',
      },
    });
  }

  if (result.probe.hasAudio && requests.length < 20) {
    requests.push({
      modelId: 'bytedance/seed-audio-1.5',
      operation: 'text-to-audio',
      billing: 'managed',
      input: {
        prompt: '[Original instrumental score matching inspected video pacing.]',
        outputFormat: 'mp3',
      },
    });
  }

  return requests;
}

export async function fetchWorkflowBatchEstimate(
  requests: readonly BatchEstimateRequestItem[],
  shotCount: number,
  options: { signal?: AbortSignal; fetchFn?: typeof fetch } = {},
): Promise<LiveWorkflowEstimate> {
  const fetchFn = options.fetchFn ?? fetch;
  const response = await fetchFn('/v1/pricing/estimate/batch', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({ requests }),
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

  const grouped = new Map<string, LiveWorkflowEstimateItem>();
  for (let i = 0; i < (json.estimates ?? []).length; i++) {
    const entry = json.estimates![i]!;
    const req = requests[i];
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

  return {
    totalEstimatedMicros:
      json.totalEstimatedCostMicros ?? json.totalLowestEstimatedCostMicros ?? null,
    recommendedMaxMicros: json.totalRecommendedMaxCostMicros ?? null,
    unknownCount: json.unknownEstimateCount ?? 0,
    shotCount,
    items: [...grouped.values()],
  };
}
