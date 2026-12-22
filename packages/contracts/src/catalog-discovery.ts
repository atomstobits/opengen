import { audioCapabilityIds } from './audio';
import { z } from './zod-browser';

/** Named media roles are shared by discovery and the canonical request input. */
export const catalogInputRoles = [
  'firstFrame',
  'lastFrame',
  'keyframes',
  'sourceVideo',
  'references.image',
  'references.video',
  'references.audio',
  'references.document',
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
    modality: z.enum(['image', 'video', 'audio']).optional(),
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
export const catalogSearchQuerySchema = catalogSearchFiltersSchema
  .extend({
    q: z.string().max(200).optional(),
    query: z.string().max(200).optional(),
    expand: catalogModelsExpandSchema.optional(),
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
export type CatalogSearchFilters = z.infer<typeof catalogSearchFiltersSchema>;
export type CatalogSearchQuery = z.input<typeof catalogSearchQuerySchema>;

export function resolveCatalogSearchTerm(parsed: { q?: string; query?: string }): string {
  const q = parsed.q ?? '';
  const query = parsed.query ?? '';
  return q.trim() ? q : query;
}
