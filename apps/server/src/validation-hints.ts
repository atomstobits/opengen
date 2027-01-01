import { canonicalModelId, type GenerationIssue } from '@media-router/contracts';
import {
  capabilitiesForRequest,
  normalizeGenerationInputRaw,
} from '@media-router/contracts/generation';
import {
  closestModelIds,
  findRetiredModel,
  generationProfiles,
  getModel,
  modelLifecycleNotice,
} from '@media-router/catalog';

export interface GenerationAllowedValues {
  resolution?: string[];
  aspectRatio?: string[];
  duration?: string;
  quality?: string[];
}

export interface GenerationValidationHint {
  hint: string;
  suggestedFix?: string;
  supportedOperations?: string[];
  acceptedInputFields?: string[];
  allowedValues?: GenerationAllowedValues;
  example?: unknown;
}

const DRY_RUN_MEDIA_FIELD_HINTS: Readonly<Record<string, string>> = {
  'input.firstFrame':
    'For a dry-run price check before uploading media, pass a placeholder HTTPS URL like { "url": "https://example.com/frame.png" } in input.firstFrame.',
  'input.references':
    'For a dry-run price check before uploading media, pass a placeholder HTTPS asset like [{ "type": "image", "asset": { "url": "https://example.com/input.png" } }] in input.references.',
  'input.sourceVideo':
    'For a dry-run price check before uploading media, pass a placeholder HTTPS URL like { "url": "https://example.com/clip.mp4" } in input.sourceVideo.',
  'input.sourceMesh':
    'For a dry-run price check before uploading media, pass a placeholder HTTPS URL like { "url": "https://example.com/mesh.glb" } in input.sourceMesh.',
};

const UNKNOWN_FIELD_SUGGESTIONS: Readonly<Record<string, readonly string[]>> = {
  width: ['size', 'resolution', 'aspectRatio'],
  height: ['size', 'resolution', 'aspectRatio'],
  dimensions: ['size', 'resolution', 'aspectRatio'],
  image: ['firstFrame', 'references'],
  image_url: ['firstFrame', 'references'],
  imageurl: ['firstFrame', 'references'],
  input_image: ['firstFrame', 'references'],
  images: ['references', 'firstFrame'],
  reference_image: ['references', 'firstFrame'],
  reference_images: ['references'],
  video: ['sourceVideo'],
  video_url: ['sourceVideo'],
  videourl: ['sourceVideo'],
  input_video: ['sourceVideo'],
  mesh: ['sourceMesh'],
  mesh_url: ['sourceMesh'],
  model_url: ['sourceMesh'],
  n: ['count'],
  num_outputs: ['count'],
  batch_size: ['count'],
  length: ['duration'],
  time: ['duration'],
  ratio: ['aspectRatio'],
  format: ['outputFormat'],
  end_frame: ['lastFrame'],
  start_frame: ['firstFrame'],
};

function sampleReferenceMedia(refType: string | undefined): {
  readonly type: string;
  readonly url: string;
} {
  if (refType === 'audio') return { type: 'audio', url: 'https://example.com/voice.mp3' };
  if (refType === 'video') return { type: 'video', url: 'https://example.com/clip.mp4' };
  return { type: 'image', url: 'https://example.com/input.png' };
}

function dryRunMediaHintForField(
  operationId: string,
  firstIssueField?: string,
  preferredRefType?: string,
): string {
  if (
    (operationId !== 'pricing.estimate' && operationId !== 'pricing.estimateBatch') ||
    !firstIssueField
  ) {
    return '';
  }
  const normalizedField = firstIssueField.replace(/^requests\[\d+\]\./, '');
  if (normalizedField === 'input.references') {
    const sample = sampleReferenceMedia(preferredRefType);
    return ` For a dry-run price check before uploading media, pass a placeholder HTTPS asset like [{ "type": "${sample.type}", "asset": { "url": "${sample.url}" } }] in input.references.`;
  }
  const tip = DRY_RUN_MEDIA_FIELD_HINTS[normalizedField];
  return tip ? ` ${tip}` : '';
}

function resolutionScore(value: string): number | null {
  const kMatch = /^(\d+(?:\.\d+)?)k$/i.exec(value.trim());
  if (kMatch) return Number(kMatch[1]) * 1000;
  const pMatch = /^(\d{3,4})p?$/i.exec(value.trim());
  if (pMatch) return Number(pMatch[1]);
  return null;
}

function closestResolution(
  received: string | undefined,
  allowed: readonly string[],
): string | undefined {
  if (!allowed.length) return undefined;
  if (!received) return allowed[0];
  const target = resolutionScore(received);
  if (target === null) return allowed[0];
  let best = allowed[0]!;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const candidate of allowed) {
    const score = resolutionScore(candidate);
    if (score === null) continue;
    const dist = Math.abs(score - target);
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }
  return best;
}

function buildIssueSuggestedFix(
  issues: readonly GenerationIssue[] | undefined,
  capabilities: ReturnType<typeof generationProfiles>[number]['capabilities'],
  acceptedInputFields: readonly string[],
): string | undefined {
  const first = issues?.[0];
  if (!first) return undefined;
  const bareField = first.field.replace(/^requests\[\d+\]\./, '');
  const inputKey = bareField.startsWith('input.') ? bareField.slice('input.'.length) : bareField;

  if (first.code === 'unsupported_duration' && capabilities.duration) {
    const rawNum = first.received !== undefined ? Number(first.received) : Number.NaN;
    const { minimum, maximum, integer } = capabilities.duration;
    let suggested = Number.isFinite(rawNum)
      ? Math.min(maximum, Math.max(minimum, rawNum))
      : minimum;
    if (integer) suggested = Math.round(suggested);
    return `Set input.duration to ${suggested} (allowed: ${formatDurationRange(capabilities.duration)}).`;
  }
  if (first.code === 'unsupported_resolution' && capabilities.resolutions.length > 0) {
    const pick = closestResolution(
      first.received !== undefined ? String(first.received) : undefined,
      capabilities.resolutions,
    );
    if (pick) {
      return `Set input.resolution to "${pick}" (allowed: ${capabilities.resolutions.join(', ')}).`;
    }
  }
  if (first.code === 'unsupported_aspect_ratio' && capabilities.aspectRatios.length > 0) {
    return `Set input.aspectRatio to "${capabilities.aspectRatios[0]}" (allowed: ${capabilities.aspectRatios.join(', ')}).`;
  }
  if (
    first.code === 'invalid_value' &&
    bareField === 'input.quality' &&
    capabilities.quality?.length
  ) {
    return `Set input.quality to "${capabilities.quality[0]}" (allowed: ${capabilities.quality.join(', ')}).`;
  }
  if (first.code === 'unsupported_argument' && bareField.startsWith('input.')) {
    const loweredKey = inputKey.toLowerCase();
    const candidates = Object.hasOwn(UNKNOWN_FIELD_SUGGESTIONS, loweredKey)
      ? UNKNOWN_FIELD_SUGGESTIONS[loweredKey]
      : undefined;
    const matched = candidates?.filter((field) => acceptedInputFields.includes(field)) ?? [];
    if (matched.length > 0) {
      return `Remove input.${inputKey} and use ${matched.map((field) => `input.${field}`).join(' or ')} instead.`;
    }
    return `Remove unsupported field input.${inputKey}.`;
  }
  if (first.code === 'invalid_value' && bareField === 'input.references') {
    const sample = sampleReferenceMedia(capabilities.references?.types?.[0]);
    return `Pass input.references as an array of { "type": "${sample.type}", "asset": { "url": "${sample.url}" } } (or assetKey) entries.`;
  }
  return undefined;
}

function formatDurationRange(duration: {
  minimum: number;
  maximum: number;
  integer: boolean;
  auto: boolean;
}): string {
  const range =
    duration.minimum === duration.maximum
      ? `${duration.minimum}s`
      : `${duration.minimum}–${duration.maximum}s`;
  const parts = [range];
  if (duration.auto) parts.push('auto');
  return parts.join(', ');
}

function buildAllowedValues(
  capabilities: ReturnType<typeof generationProfiles>[number]['capabilities'],
  acceptedInputFields: readonly string[],
): GenerationAllowedValues | undefined {
  const allowed: GenerationAllowedValues = {};
  if (capabilities.resolutions.length > 0 && acceptedInputFields.includes('resolution')) {
    allowed.resolution = [...capabilities.resolutions];
  }
  if (capabilities.aspectRatios.length > 0 && acceptedInputFields.includes('aspectRatio')) {
    allowed.aspectRatio = [...capabilities.aspectRatios];
  }
  if (capabilities.duration && acceptedInputFields.includes('duration')) {
    allowed.duration = formatDurationRange(capabilities.duration);
  }
  if (capabilities.quality?.length && acceptedInputFields.includes('quality')) {
    allowed.quality = [...capabilities.quality];
  }
  return Object.keys(allowed).length > 0 ? allowed : undefined;
}

function formatAllowedValuesSummary(allowed: GenerationAllowedValues): string {
  const parts: string[] = [];
  if (allowed.resolution?.length) parts.push(`resolution: ${allowed.resolution.join(', ')}`);
  if (allowed.aspectRatio?.length) parts.push(`aspectRatio: ${allowed.aspectRatio.join(', ')}`);
  if (allowed.duration) parts.push(`duration: ${allowed.duration}`);
  if (allowed.quality?.length) parts.push(`quality: ${allowed.quality.join(', ')}`);
  return parts.join('; ');
}

export function buildGenerationValidationHint(
  operationId: string,
  rawInput: unknown,
  firstIssueField?: string,
  issues?: readonly GenerationIssue[],
): GenerationValidationHint {
  const record =
    rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput)
      ? (rawInput as Record<string, unknown>)
      : undefined;
  let candidate = record;
  if (operationId === 'pricing.estimateBatch' && Array.isArray(record?.requests)) {
    const indexMatch = firstIssueField ? /^requests\[(\d+)\]/.exec(firstIssueField) : null;
    const itemIndex = indexMatch ? Number(indexMatch[1]) : 0;
    const item = record.requests[itemIndex] ?? record.requests[0];
    candidate =
      item && typeof item === 'object' && !Array.isArray(item)
        ? (item as Record<string, unknown>)
        : undefined;
  }
  const normalizedRaw = candidate ? normalizeGenerationInputRaw(candidate) : undefined;
  const effectiveCandidate =
    normalizedRaw && typeof normalizedRaw === 'object' && !Array.isArray(normalizedRaw)
      ? (normalizedRaw as Record<string, unknown>)
      : candidate;
  const rawModelId =
    typeof effectiveCandidate?.modelId === 'string' ? effectiveCandidate.modelId.trim() : '';
  const rawOperation =
    typeof effectiveCandidate?.operation === 'string' ? effectiveCandidate.operation.trim() : '';
  const matchedModel = rawModelId ? getModel(rawModelId) : undefined;
  const canonicalId = matchedModel?.id ?? (rawModelId ? canonicalModelId(rawModelId) : '');
  const exampleOf = (modelId: string) => {
    const offered = generationProfiles(modelId);
    return (offered.find(({ operation }) => operation === rawOperation) ?? offered[0])?.examples
      .request;
  };
  const retired = findRetiredModel(rawModelId.slice(0, 160));
  if (retired)
    return {
      hint: modelLifecycleNotice(retired),
      example: exampleOf(retired.lifecycle?.replacements?.[0] ?? ''),
    };
  const profiles = canonicalId ? generationProfiles(canonicalId) : [];
  if (profiles.length > 0) {
    const matchedProfile = profiles.find((profile) => profile.operation === rawOperation);
    if (matchedProfile) {
      const acceptedInputFields = [
        ...matchedProfile.commonArguments,
        ...matchedProfile.modelSpecificArguments,
      ];
      const { capabilities } = capabilitiesForRequest(
        { modelId: canonicalId, operation: rawOperation, input: effectiveCandidate?.input },
        matchedProfile.capabilities,
      );
      const allowedValues = buildAllowedValues(capabilities, acceptedInputFields);
      const allowedSummary = allowedValues ? formatAllowedValuesSummary(allowedValues) : '';
      const mediaTip = dryRunMediaHintForField(
        operationId,
        firstIssueField,
        capabilities.references?.types?.[0],
      );
      const suggestedFix = buildIssueSuggestedFix(issues, capabilities, acceptedInputFields);
      return {
        hint:
          (suggestedFix ? `${suggestedFix} ` : '') +
          `Inspect "${canonicalId}" with get_model({ id: "${canonicalId}", operation: "${matchedProfile.operation}" }). Allowed input fields: ${acceptedInputFields.join(', ')}.` +
          (allowedSummary ? ` Allowed values — ${allowedSummary}.` : '') +
          mediaTip,
        ...(suggestedFix ? { suggestedFix } : {}),
        acceptedInputFields,
        ...(allowedValues ? { allowedValues } : {}),
        ...(matchedProfile.examples.request ? { example: matchedProfile.examples.request } : {}),
      };
    }
    const supportedOperations = profiles.map((profile) => profile.operation);
    return {
      hint: `Model "${canonicalId}" supports operations: ${supportedOperations.join(', ')}. Pass one of those in "operation" and inspect fields via get_model({ id: "${canonicalId}" }).`,
      supportedOperations,
      ...(profiles[0]?.examples.request ? { example: profiles[0].examples.request } : {}),
    };
  }
  const closest = closestModelIds(rawModelId.slice(0, 160));
  if (closest.length)
    return {
      hint: `No model has this exact ID. Closest: ${closest.join(', ')}. Inspect one with get_model({ id }).`,
      example: exampleOf(closest[0]!),
    };
  return {
    hint:
      operationId === 'pricing.estimateBatch'
        ? 'Pass { requests: [{ modelId, operation, input }] } with 1–20 valid generation requests. Call find_models then get_model({ id }) first to confirm exact modelId, operation, and input fields.'
        : 'Pass { modelId, operation, input } (plus idempotencyKey for generate). Call find_models then get_model({ id }) first to confirm exact modelId, operation, and input fields.',
    example: {
      modelId: 'openai/gpt-image-2.5-flare',
      operation: 'text-to-image',
      input: { prompt: 'Studio photo of a ceramic mug on warm linen', resolution: '1K' },
    },
  };
}
