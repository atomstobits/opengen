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
        'text-to-speech',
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
    q: z.string().max(200).default(''),
    expand: catalogModelsExpandSchema.optional(),
  })
  .strict();
export type CatalogSearchFilters = z.infer<typeof catalogSearchFiltersSchema>;
export type CatalogSearchQuery = z.input<typeof catalogSearchQuerySchema>;
