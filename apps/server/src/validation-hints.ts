import { canonicalModelId, type GenerationIssue } from '@media-router/contracts';
import {
  capabilitiesForRequest,
  generationSchema,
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
  size?: string;
  duration?: string;
  quality?: string[];
}

export interface GenerationValidationHint {
  hint: string;
  suggestedFix?: string;
  suggestedRequest?: Record<string, unknown>;
  supportedOperations?: string[];
  acceptedInputFields?: string[];
  allowedValues?: GenerationAllowedValues;
  example?: unknown;
}

const MAX_SUGGESTED_REQUEST_BYTES = 4_096;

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
  size: ['resolution', 'aspectRatio'],
  width: ['size', 'resolution', 'aspectRatio'],
  height: ['size', 'resolution', 'aspectRatio'],
  dimensions: ['size', 'resolution', 'aspectRatio'],
  text: ['prompt'],
  script: ['prompt'],
  lyrics: ['prompt'],
  style: ['prompt', 'systemPrompt'],
  voice_id: ['voice'],
  voiceid: ['voice'],
  speaker: ['voice'],
  speaker_id: ['voice'],
  language: ['targetLanguage'],
  lang: ['targetLanguage'],
  image: ['firstFrame', 'references'],
  image_url: ['firstFrame', 'references'],
  imageurl: ['firstFrame', 'references'],
  input_image: ['firstFrame', 'references'],
  images: ['references', 'firstFrame'],
  reference_image: ['references', 'firstFrame'],
  reference_images: ['references'],
  reference_audio: ['references', 'targetAudio'],
  audio_url: ['references', 'targetAudio'],
  voice_sample: ['references'],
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
  duration_sec: ['duration'],
  duration_s: ['duration'],
  audio_duration: ['duration'],
  max_duration: ['duration', 'maxDurationSeconds'],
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

function aspectRatioNumber(value: string): number | null {
  const lowered = value.trim().toLowerCase();
  if (lowered === 'square') return 1;
  if (lowered === 'landscape' || lowered === 'widescreen' || lowered === 'horizontal') {
    return 16 / 9;
  }
  if (lowered === 'portrait' || lowered === 'vertical') return 9 / 16;
  const match = /^(\d+(?:\.\d+)?)\s*[:x×/]\s*(\d+(?:\.\d+)?)$/i.exec(lowered);
  if (!match) return null;
  const w = Number(match[1]);
  const h = Number(match[2]);
  return Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 ? w / h : null;
}

function closestAspectRatio(
  received: string | undefined,
  allowed: readonly string[],
): string | undefined {
  if (!allowed.length) return undefined;
  if (!received) return allowed[0];
  const target = aspectRatioNumber(received);
  if (target === null) return allowed[0];
  let best = allowed[0]!;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const candidate of allowed) {
    const ratio = aspectRatioNumber(candidate);
    if (ratio === null) continue;
    const dist = Math.abs(Math.log(ratio / target));
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }
  return best;
}

function sizeRuleForModel(canonicalId: string): string {
  if (canonicalId.startsWith('openai/gpt-image-')) {
    return '{ "width": 1024, "height": 1024 } (multiples of 16, edge <=3840, area 655360–8294400, aspect 1:3–3:1; mutually exclusive with resolution/aspectRatio)';
  }
  if (canonicalId.startsWith('minimax/h3-image')) {
    return '{ "width": 1024, "height": 1024 } (area 655360–20000000, aspect 1:3–3:1; mutually exclusive with resolution/aspectRatio)';
  }
  if (canonicalId === 'bfl/flux-3-klein') {
    return '{ "width": 1024, "height": 1024 } (width and height 256–4096; mutually exclusive with resolution/aspectRatio)';
  }
  return '{ "width": 1024, "height": 1024 } (mutually exclusive with resolution and aspectRatio)';
}

function buildIssueSuggestedFix(
  issues: readonly GenerationIssue[] | undefined,
  capabilities: ReturnType<typeof generationProfiles>[number]['capabilities'],
  acceptedInputFields: readonly string[],
  canonicalId: string,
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
    const pick = closestAspectRatio(
      first.received !== undefined ? String(first.received) : undefined,
      capabilities.aspectRatios,
    );
    if (pick) {
      return `Set input.aspectRatio to "${pick}" (allowed: ${capabilities.aspectRatios.join(', ')}).`;
    }
  }
  if (bareField === 'input.size') {
    if (first.code === 'incompatible_combination') {
      return 'input.size cannot be combined with input.resolution or input.aspectRatio; either omit input.size and keep resolution/aspectRatio, or remove resolution/aspectRatio and pass input.size as { "width": 1024, "height": 1024 }.';
    }
    if (!acceptedInputFields.includes('size')) {
      const matched = ['resolution', 'aspectRatio'].filter((field) =>
        acceptedInputFields.includes(field),
      );
      return matched.length > 0
        ? `Remove input.size and use ${matched.map((field) => `input.${field}`).join(' or ')} instead.`
        : 'Remove unsupported field input.size.';
    }
    if (first.code === 'invalid_value') {
      const alt =
        capabilities.resolutions.length > 0 && acceptedInputFields.includes('resolution')
          ? ` Or omit input.size and pass input.resolution ("${capabilities.resolutions[0]}")${capabilities.aspectRatios.length > 0 ? ` with input.aspectRatio ("${capabilities.aspectRatios[0]}")` : ''}.`
          : '';
      return `Pass input.size as ${sizeRuleForModel(canonicalId)}.${alt}`;
    }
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

const ENVELOPE_KEYS = Object.keys(generationSchema.shape).filter(
  (key) => key !== 'modelId' && key !== 'operation' && key !== 'input',
);

function buildEnvelopeWithInput(
  candidate: Record<string, unknown>,
  canonicalId: string,
  operation: string,
  input: Record<string, unknown>,
): Record<string, unknown> {
  const repaired: Record<string, unknown> = {
    modelId: canonicalId,
    operation,
  };
  for (const key of ENVELOPE_KEYS) {
    const val = candidate[key];
    if (val === undefined) continue;
    if (key === 'routeId' && typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed) repaired.routeId = trimmed;
      continue;
    }
    repaired[key] = val;
  }
  repaired.input = input;
  return repaired;
}

function repairSingleEstimateCandidate(
  rawCandidate: unknown,
  issues: readonly GenerationIssue[],
): Record<string, unknown> | undefined {
  if (!rawCandidate || typeof rawCandidate !== 'object' || Array.isArray(rawCandidate)) {
    return undefined;
  }
  const normalized = normalizeGenerationInputRaw(rawCandidate);
  const candidate =
    normalized && typeof normalized === 'object' && !Array.isArray(normalized)
      ? (normalized as Record<string, unknown>)
      : (rawCandidate as Record<string, unknown>);
  const rawModelId = typeof candidate.modelId === 'string' ? candidate.modelId.trim() : '';
  const rawOperation = typeof candidate.operation === 'string' ? candidate.operation.trim() : '';
  const matchedModel = rawModelId ? getModel(rawModelId) : undefined;
  const canonicalId = matchedModel?.id ?? (rawModelId ? canonicalModelId(rawModelId) : '');
  const matchedProfile = canonicalId
    ? generationProfiles(canonicalId).find((profile) => profile.operation === rawOperation)
    : undefined;
  if (!matchedProfile) return undefined;

  const acceptedInputFields = [
    ...matchedProfile.commonArguments,
    ...matchedProfile.modelSpecificArguments,
  ];
  const { capabilities } = capabilitiesForRequest(
    { modelId: canonicalId, operation: rawOperation, input: candidate.input },
    matchedProfile.capabilities,
  );
  const rawInput =
    candidate.input && typeof candidate.input === 'object' && !Array.isArray(candidate.input)
      ? (candidate.input as Record<string, unknown>)
      : {};
  const patchedInput: Record<string, unknown> = { ...rawInput };
  const acceptedSet = new Set<string>(acceptedInputFields);
  let changed = false;

  for (const issue of issues) {
    const bareField = issue.field.replace(/^requests\[\d+\]\./, '');
    if (!bareField.startsWith('input.')) continue;
    const inputKey = bareField.slice('input.'.length);

    if (issue.code === 'unsupported_argument') {
      const loweredKey = inputKey.toLowerCase();
      const rawVal = patchedInput[inputKey];
      if (
        (loweredKey === 'text' || loweredKey === 'script' || loweredKey === 'lyrics') &&
        typeof rawVal === 'string' &&
        rawVal.trim() &&
        acceptedSet.has('prompt') &&
        patchedInput.prompt === undefined
      ) {
        patchedInput.prompt = rawVal;
      }
      if (inputKey in patchedInput) {
        delete patchedInput[inputKey];
        changed = true;
      }
      continue;
    }
    if (issue.code === 'unsupported_duration' && capabilities.duration) {
      const rawNum = issue.received !== undefined ? Number(issue.received) : Number.NaN;
      const { minimum, maximum, integer } = capabilities.duration;
      let suggested = Number.isFinite(rawNum)
        ? Math.min(maximum, Math.max(minimum, rawNum))
        : minimum;
      if (integer) suggested = Math.round(suggested);
      patchedInput.duration = suggested;
      changed = true;
      continue;
    }
    if (issue.code === 'unsupported_resolution' && capabilities.resolutions.length > 0) {
      const pick = closestResolution(
        issue.received !== undefined ? String(issue.received) : undefined,
        capabilities.resolutions,
      );
      if (pick) {
        patchedInput.resolution = pick;
        changed = true;
      }
      continue;
    }
    if (issue.code === 'unsupported_aspect_ratio' && capabilities.aspectRatios.length > 0) {
      const pick = closestAspectRatio(
        issue.received !== undefined ? String(issue.received) : undefined,
        capabilities.aspectRatios,
      );
      if (pick) {
        patchedInput.aspectRatio = pick;
        changed = true;
      }
      continue;
    }
    if (bareField === 'input.quality' && capabilities.quality?.length) {
      patchedInput.quality = capabilities.quality[0];
      changed = true;
      continue;
    }
    if (bareField === 'input.size') {
      if (issue.code === 'incompatible_combination') {
        delete patchedInput.size;
        changed = true;
      } else if (acceptedSet.has('size')) {
        patchedInput.size = { width: 1024, height: 1024 };
        delete patchedInput.resolution;
        delete patchedInput.aspectRatio;
        changed = true;
      }
      continue;
    }
    if (bareField === 'input.firstFrame' && acceptedSet.has('firstFrame')) {
      patchedInput.firstFrame = { url: 'https://example.com/frame.png' };
      changed = true;
      continue;
    }
    if (bareField === 'input.sourceVideo' && acceptedSet.has('sourceVideo')) {
      patchedInput.sourceVideo = { url: 'https://example.com/clip.mp4' };
      changed = true;
      continue;
    }
    if (bareField === 'input.sourceMesh' && acceptedSet.has('sourceMesh')) {
      patchedInput.sourceMesh = { url: 'https://example.com/mesh.glb' };
      changed = true;
      continue;
    }
    if (bareField === 'input.references' && acceptedSet.has('references')) {
      const sample = sampleReferenceMedia(capabilities.references?.types?.[0]);
      patchedInput.references = [{ type: sample.type, asset: { url: sample.url } }];
      changed = true;
    }
  }

  // Strip any remaining unknown keys so multi-issue payloads still yield a valid dry-run request.
  for (const key of Object.keys(patchedInput)) {
    if (!acceptedSet.has(key)) {
      delete patchedInput[key];
      changed = true;
    }
  }

  if (!changed) return undefined;
  const repaired = buildEnvelopeWithInput(
    candidate,
    canonicalId,
    matchedProfile.operation,
    patchedInput,
  );
  const checked = generationSchema.safeParse(normalizeGenerationInputRaw(repaired));
  return checked.success ? repaired : undefined;
}

function buildSuggestedEstimateRequest(
  operationId: string,
  record: Record<string, unknown> | undefined,
  issues: readonly GenerationIssue[] | undefined,
): Record<string, unknown> | undefined {
  if (!record || !issues?.length) return undefined;
  if (operationId === 'pricing.estimate') {
    const repaired = repairSingleEstimateCandidate(record, issues);
    if (!repaired) return undefined;
    return Buffer.byteLength(JSON.stringify(repaired), 'utf8') <= MAX_SUGGESTED_REQUEST_BYTES
      ? repaired
      : undefined;
  }
  if (operationId === 'pricing.estimateBatch' && Array.isArray(record.requests)) {
    const repairedRequests: Record<string, unknown>[] = [];
    let repairedAny = false;
    for (const [index, item] of record.requests.entries()) {
      const prefix = `requests[${index}]`;
      const itemIssues = issues.filter(
        (issue) => issue.field === prefix || issue.field.startsWith(`${prefix}.`),
      );
      if (itemIssues.length === 0) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return undefined;
        const checked = generationSchema.safeParse(normalizeGenerationInputRaw(item));
        if (!checked.success) return undefined;
        repairedRequests.push(item as Record<string, unknown>);
        continue;
      }
      const repairedItem = repairSingleEstimateCandidate(item, itemIssues);
      if (!repairedItem) return undefined;
      repairedRequests.push(repairedItem);
      repairedAny = true;
    }
    if (!repairedAny) return undefined;
    const batchRepaired = { requests: repairedRequests };
    return Buffer.byteLength(JSON.stringify(batchRepaired), 'utf8') <= MAX_SUGGESTED_REQUEST_BYTES
      ? batchRepaired
      : undefined;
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
  canonicalId: string,
): GenerationAllowedValues | undefined {
  const allowed: GenerationAllowedValues = {};
  if (capabilities.resolutions.length > 0 && acceptedInputFields.includes('resolution')) {
    allowed.resolution = [...capabilities.resolutions];
  }
  if (capabilities.aspectRatios.length > 0 && acceptedInputFields.includes('aspectRatio')) {
    allowed.aspectRatio = [...capabilities.aspectRatios];
  }
  if (acceptedInputFields.includes('size')) {
    allowed.size = sizeRuleForModel(canonicalId);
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
  if (allowed.size) parts.push(`size: ${allowed.size}`);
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
  let scopedIssues = issues;
  if (operationId === 'pricing.estimateBatch' && Array.isArray(record?.requests)) {
    const indexMatch = firstIssueField ? /^requests\[(\d+)\]/.exec(firstIssueField) : null;
    const itemIndex = indexMatch ? Number(indexMatch[1]) : 0;
    const effectiveIndex = record.requests[itemIndex] !== undefined ? itemIndex : 0;
    const item = record.requests[effectiveIndex];
    candidate =
      item && typeof item === 'object' && !Array.isArray(item)
        ? (item as Record<string, unknown>)
        : undefined;
    if (issues) {
      const prefix = `requests[${effectiveIndex}]`;
      scopedIssues = issues.filter(
        (issue) => issue.field === prefix || issue.field.startsWith(`${prefix}.`),
      );
    }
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
      const allowedValues = buildAllowedValues(capabilities, acceptedInputFields, canonicalId);
      const allowedSummary = allowedValues ? formatAllowedValuesSummary(allowedValues) : '';
      const mediaTip = dryRunMediaHintForField(
        operationId,
        firstIssueField,
        capabilities.references?.types?.[0],
      );
      const suggestedFix = buildIssueSuggestedFix(
        scopedIssues,
        capabilities,
        acceptedInputFields,
        canonicalId,
      );
      const suggestedRequest = buildSuggestedEstimateRequest(operationId, record, issues);
      return {
        hint:
          (suggestedFix ? `${suggestedFix} ` : '') +
          `Inspect "${canonicalId}" with get_model({ id: "${canonicalId}", operation: "${matchedProfile.operation}" }). Allowed input fields: ${acceptedInputFields.join(', ')}.` +
          (allowedSummary ? ` Allowed values — ${allowedSummary}.` : '') +
          mediaTip,
        ...(suggestedFix ? { suggestedFix } : {}),
        ...(suggestedRequest ? { suggestedRequest } : {}),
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
