import { canonicalModelId } from '@media-router/contracts';
import {
  closestModelIds,
  findRetiredModel,
  generationProfiles,
  modelLifecycleNotice,
} from '@media-router/catalog';

export interface GenerationValidationHint {
  hint: string;
  supportedOperations?: string[];
  acceptedInputFields?: string[];
  example?: unknown;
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
  const canonicalId = rawModelId ? canonicalModelId(rawModelId) : '';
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
      return {
        hint: `Inspect "${canonicalId}" with get_model({ id: "${canonicalId}", operation: "${matchedProfile.operation}" }). Allowed input fields: ${acceptedInputFields.join(', ')}.`,
        acceptedInputFields,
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
