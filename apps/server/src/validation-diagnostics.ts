import { catalog } from '@media-router/catalog';
import type { GenerationIssue } from '@media-router/contracts';
import {
  canonicalizeGenerationOperation,
  generationArgumentSchema,
  generationSchema,
} from '@media-router/contracts/generation';

export const KNOWN_ENVELOPE_FIELDS = new Set([
  ...Object.keys(generationSchema.shape),
  'id',
  'model',
]);
export const KNOWN_INPUT_FIELDS = new Set(Object.keys(generationArgumentSchema.shape));
export const KNOWN_METADATA_FIELDS = new Set(['project', 'tags']);
export const KNOWN_FEE_ACCEPTANCE_FIELDS = new Set(['policyId', 'policyVersion']);
export const KNOWN_CATALOG_MODEL_IDS = new Set(catalog.models.map((model) => model.id));
export const KNOWN_CATALOG_OPERATIONS = new Set<string>([
  ...generationSchema.shape.operation.options,
  ...catalog.routes.flatMap((route) => route.operations),
]);

export const KNOWN_GENERATION_ISSUE_CODES = new Set<GenerationIssue['code']>([
  'unsupported_operation',
  'unsupported_argument',
  'required_argument',
  'invalid_value',
  'too_many_references',
  'unsupported_reference_type',
  'incompatible_combination',
  'unsupported_resolution',
  'unsupported_duration',
  'unsupported_aspect_ratio',
  'route_model_mismatch',
  'unverified_capability',
]);

export const KNOWN_UNSUPPORTED_DIAGNOSTIC_KEYS = new Set([
  'text',
  'script',
  'lyrics',
  'style',
  'voice_id',
  'voiceid',
  'speaker',
  'speaker_id',
  'language',
  'lang',
  'width',
  'height',
  'dimensions',
  'image',
  'image_url',
  'imageurl',
  'input_image',
  'images',
  'reference_image',
  'reference_images',
  'reference_audio',
  'audio_url',
  'voice_sample',
  'video',
  'video_url',
  'videourl',
  'input_video',
  'mesh',
  'mesh_url',
  'model_url',
  'n',
  'num_outputs',
  'batch_size',
  'length',
  'time',
  'duration_sec',
  'duration_s',
  'audio_duration',
  'max_duration',
  'ratio',
  'format',
  'end_frame',
  'start_frame',
  'fps',
  'steps',
  'cfg',
  'guidance_scale',
]);

export function extractBatchItemIndex(field: string | undefined): number | undefined {
  if (!field) return undefined;
  const match = /^requests\[(\d+)\]\./.exec(field);
  if (!match) return undefined;
  const index = Number(match[1]);
  return Number.isSafeInteger(index) && index >= 0 ? index : undefined;
}

export function safeGenerationIssueCode(code: unknown): GenerationIssue['code'] | undefined {
  if (typeof code !== 'string') return undefined;
  return KNOWN_GENERATION_ISSUE_CODES.has(code as GenerationIssue['code'])
    ? (code as GenerationIssue['code'])
    : undefined;
}

export function safeCatalogOperation(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 80) return undefined;
  if (KNOWN_CATALOG_OPERATIONS.has(trimmed)) return trimmed;
  const canonical = canonicalizeGenerationOperation(trimmed);
  return KNOWN_CATALOG_OPERATIONS.has(canonical) ? canonical : undefined;
}

export function safeGenerationIssueField(
  field: string | undefined,
  code: string | undefined,
): string | undefined {
  if (!field) return undefined;
  const normalized = field.replace(/^requests\[\d+\]\./, '');
  const [root, second] = normalized.split('.');
  if (code === 'unsupported_argument') {
    if (root === 'input' && second) {
      if (KNOWN_INPUT_FIELDS.has(second)) return `input.${second}`;
      const lowered = second.toLowerCase();
      if (KNOWN_UNSUPPORTED_DIAGNOSTIC_KEYS.has(lowered)) return `input.${lowered}`;
      return 'input.other';
    }
    return undefined;
  }
  if (!root || !KNOWN_ENVELOPE_FIELDS.has(root)) return 'other';
  if (root === 'input') {
    return second && KNOWN_INPUT_FIELDS.has(second) ? `input.${second}` : 'input';
  }
  if (root === 'metadata') {
    return second && KNOWN_METADATA_FIELDS.has(second) ? `metadata.${second}` : 'metadata';
  }
  if (root === 'feeAcceptance') {
    return second && KNOWN_FEE_ACCEPTANCE_FIELDS.has(second)
      ? `feeAcceptance.${second}`
      : 'feeAcceptance';
  }
  return root;
}

export function safeBodyShapeHints(body: unknown): { modelId?: string; operation?: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {};
  const record = body as Record<string, unknown>;
  const rawModelId = typeof record.modelId === 'string' ? record.modelId.trim() : '';
  const modelId = rawModelId
    ? KNOWN_CATALOG_MODEL_IDS.has(rawModelId)
      ? rawModelId
      : 'unknown'
    : undefined;
  const rawOperation = typeof record.operation === 'string' ? record.operation.trim() : '';
  const operation = rawOperation
    ? KNOWN_CATALOG_OPERATIONS.has(rawOperation)
      ? rawOperation
      : 'unknown'
    : undefined;
  return {
    ...(modelId ? { modelId } : {}),
    ...(operation ? { operation } : {}),
  };
}
