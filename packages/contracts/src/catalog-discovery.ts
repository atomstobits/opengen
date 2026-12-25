import { audioCapabilityIds } from './audio';
import { unreleasedOperations } from './unreleased';
import { z } from './zod-browser';

/** Named media roles are shared by discovery and the canonical request input. */
export const catalogInputRoles = [
  'firstFrame',
  'lastFrame',
  'keyframes',
  'sourceVideo',
  'sourceMesh',
  'references.image',
  'references.video',
  'references.audio',
  'references.document',
  'references.mesh',
  'mask',
  'elements',
  'targetAudio',
] as const;
export const catalogSearchFiltersSchema = z
  .object({
    capability: z
      .enum(audioCapabilityIds)
      .optional()
      .describe(
        'Require an audio capability on the same operation and route. Use native-audio to find video models with synchronized sound.',
      ),
    modality: z.enum(['image', 'video', 'audio', '3d', 'world']).optional(),
    familyId: z.string().min(1).max(160).optional(),
    providerId: z.string().min(1).max(160).optional(),
    region: z.string().min(1).max(160).optional(),
    operation: z
      .enum([
        'text-to-image',
        'image-edit',
        'image-upscale',
        'background-remove',
        'text-to-video',
        'image-to-video',
        'reference-to-video',
        'video-edit',
        'video-extend',
        'text-to-audio',
        'text-to-speech',
        'voice-cloning',
        'voice-design',
        'image-to-audio',
        'video-dubbing',
        'video-translation',
        'audio-separation',
        'text-to-dialogue',
        'text-to-3d',
        'image-to-3d',
        '3d-retexture',
        '3d-rig',
        'world-session',
        ...unreleasedOperations,
      ])
      .optional(),
    inputRole: z.enum(catalogInputRoles).optional(),
    collection: z
      .string()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .max(80)
      .optional(),
  })
  .strict();
export const catalogModelsExpandSchema = z.enum(['schemas']);
export type CatalogModelsExpand = z.infer<typeof catalogModelsExpandSchema>;
export const catalogModelsSortSchema = z.enum(['price']);
export type CatalogModelsSort = z.infer<typeof catalogModelsSortSchema>;
const limitRule = 'Pass a whole number from 1 to 999.';
export const catalogSearchQuerySchema = catalogSearchFiltersSchema
  .extend({
    q: z.string().max(200).optional(),
    query: z.string().max(200).optional(),
    expand: catalogModelsExpandSchema.optional(),
    sort: catalogModelsSortSchema.optional(),
    limit: z.coerce
      .number(limitRule)
      .int(limitRule)
      .min(1, limitRule)
      .max(999, limitRule)
      .optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const qTrimmed = value.q?.trim() ?? '';
    const queryTrimmed = value.query?.trim() ?? '';
    if (qTrimmed && queryTrimmed && qTrimmed !== queryTrimmed) {
      ctx.addIssue({
        code: 'custom',
        path: ['query'],
        message: 'Provide either q or query (or identical values), not conflicting search terms.',
      });
    }
  });
export const modelGetQuerySchema = z
  .object({
    operation: catalogSearchFiltersSchema.shape.operation,
    // One model always comes with its schemas, so this changes nothing.
    expand: catalogModelsExpandSchema.optional(),
  })
  .strict();
export const routesListQuerySchema = z
  .object({
    modelId: z.string().min(1).max(160).optional(),
    operation: catalogSearchFiltersSchema.shape.operation,
  })
  .strict();
export type CatalogSearchFilters = z.infer<typeof catalogSearchFiltersSchema>;
export type CatalogSearchQuery = z.input<typeof catalogSearchQuerySchema>;

export function resolveCatalogSearchTerm(parsed: { q?: string; query?: string }): string {
  const q = parsed.q ?? '';
  const query = parsed.query ?? '';
  return q.trim() ? q : query;
}

const MODEL_SCHEMA_ID_ALIASES = new Set(['modelid', 'model_id', 'id']);
export const MODEL_SCHEMA_QUERY_REQUIRED_MESSAGE =
  'Query parameters "modelId" and "operation" are required (example: /v1/models/schema?modelId=openai/gpt-image-2&operation=text-to-image).';
export const MODEL_SCHEMA_QUERY_CONFLICT_MESSAGE =
  'Provide a single modelId (modelId, modelid, model_id, or id) and operation, not conflicting values.';

/**
 * Normalizes HTTP query parameters for `GET /v1/models/schema`, accepting case-insensitive
 * `modelId` / `modelid` / `model_id` / `id` and `operation` while rejecting unknown keys and
 * conflicting duplicate or alias values.
 */
export function normalizeModelSchemaQuery(
  query: unknown,
): { modelId: string; operation: string } | { problem: string } {
  if (!query || typeof query !== 'object' || Array.isArray(query)) {
    return { problem: MODEL_SCHEMA_QUERY_REQUIRED_MESSAGE };
  }
  let modelId: string | undefined;
  let operation: string | undefined;
  for (const [rawKey, rawValue] of Object.entries(query as Record<string, unknown>)) {
    const key = rawKey.toLowerCase();
    const values = Array.isArray(rawValue) ? rawValue : [rawValue];
    if (MODEL_SCHEMA_ID_ALIASES.has(key)) {
      for (const value of values) {
        if (typeof value !== 'string' || !value.trim()) {
          return { problem: MODEL_SCHEMA_QUERY_REQUIRED_MESSAGE };
        }
        if (modelId !== undefined && modelId !== value) {
          return { problem: MODEL_SCHEMA_QUERY_CONFLICT_MESSAGE };
        }
        modelId = value;
      }
      continue;
    }
    if (key === 'operation') {
      for (const value of values) {
        if (typeof value !== 'string' || !value.trim()) {
          return { problem: MODEL_SCHEMA_QUERY_REQUIRED_MESSAGE };
        }
        if (operation !== undefined && operation !== value) {
          return { problem: MODEL_SCHEMA_QUERY_CONFLICT_MESSAGE };
        }
        operation = value;
      }
      continue;
    }
    return { problem: MODEL_SCHEMA_QUERY_REQUIRED_MESSAGE };
  }
  if (modelId === undefined || operation === undefined) {
    return { problem: MODEL_SCHEMA_QUERY_REQUIRED_MESSAGE };
  }
  return { modelId, operation };
}

/** Reads a public catalog query, or says which parameter is wrong so that a caller can correct it. */
export function readCatalogQuery<S extends z.ZodObject>(
  schema: S,
  query: unknown,
): { data: z.output<S> } | { problem: string } {
  const result = schema.safeParse(query ?? {});
  if (result.success) return { data: result.data };
  const issue = result.error.issues[0]!;
  if (issue.code === 'custom') return { problem: issue.message };
  if (issue.code !== 'unrecognized_keys')
    return { problem: `Query parameter "${issue.path.join('.')}": ${issue.message}` };
  const unknown = issue.keys.filter((key) => /^[\w.-]{1,40}$/.test(key)).slice(0, 5);
  const names = unknown.length ? `: ${unknown.map((key) => `"${key}"`).join(', ')}` : '';
  return {
    problem: `Unknown query parameter${unknown.length > 1 ? 's' : ''}${names}. Accepted: ${Object.keys(schema.shape).join(', ')}.`,
  };
}
