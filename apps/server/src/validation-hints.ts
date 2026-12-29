import { canonicalModelId } from '@media-router/contracts';
import { capabilitiesForRequest } from '@media-router/contracts/generation';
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

function dryRunMediaHintForField(operationId: string, firstIssueField?: string): string {
  if (
    (operationId !== 'pricing.estimate' && operationId !== 'pricing.estimateBatch') ||
    !firstIssueField
  ) {
    return '';
  }
  const normalizedField = firstIssueField.replace(/^requests\[\d+\]\./, '');
  const tip = DRY_RUN_MEDIA_FIELD_HINTS[normalizedField];
  return tip ? ` ${tip}` : '';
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
  const rawModelId = typeof candidate?.modelId === 'string' ? candidate.modelId.trim() : '';
  const rawOperation = typeof candidate?.operation === 'string' ? candidate.operation.trim() : '';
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
        { modelId: canonicalId, operation: rawOperation, input: candidate?.input },
        matchedProfile.capabilities,
      );
      const allowedValues = buildAllowedValues(capabilities, acceptedInputFields);
      const allowedSummary = allowedValues ? formatAllowedValuesSummary(allowedValues) : '';
      const mediaTip = dryRunMediaHintForField(operationId, firstIssueField);
      return {
        hint:
          `Inspect "${canonicalId}" with get_model({ id: "${canonicalId}", operation: "${matchedProfile.operation}" }). Allowed input fields: ${acceptedInputFields.join(', ')}.` +
          (allowedSummary ? ` Allowed values — ${allowedSummary}.` : '') +
          mediaTip,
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
