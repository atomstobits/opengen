import {
  routeDurationsForOperation,
  routeResolutionsForOperation,
  type GenerationArguments,
  type MediaReference,
  type Operation,
  type Route,
} from '@media-router/contracts';
import {
  generationArgumentSchema,
  getGenerationDefinition,
  getGenerationSchema,
} from '@media-router/contracts/generation';

export type ArgumentName = keyof GenerationArguments;
export type FieldSchema = Record<string, unknown>;
export type PlaygroundField = {
  name: ArgumentName;
  schema: FieldSchema;
  required: boolean;
  advanced: boolean;
  choices?: readonly (string | number | boolean)[];
  minimum?: number;
  maximum?: number;
};
export type ReferencePromptTag = {
  /** 1-based position within the reference's media type (image, video, audio, document). */
  typeIndex: number;
  /** Visible badge label for the reference slot (e.g. '@Image1', '@Image2', '<IMAGE_REF_0>', 'Image 1'). */
  label: string;
  /** Prompt token inserted on click when the active model/route has an unambiguous prompt tag, or null otherwise. */
  promptToken: string | null;
};
export type ReferencePromptTagOptions = {
  route?: Route;
  hasFirstFrame?: boolean;
  hasLastFrame?: boolean;
  hasSourceVideo?: boolean;
};
export type AssetOperationShortcut = {
  operation: Operation;
  label: string;
};

const primary = new Set<ArgumentName>([
  'prompt',
  'firstFrame',
  'lastFrame',
  'sourceVideo',
  'references',
  'quality',
  'resolution',
  'duration',
  'aspectRatio',
  'audio',
]);

/** Use the effective model/operation schema; optional controls never add an argument by themselves. */
export function getPlaygroundFields(modelId: string, operation: Operation, route?: Route) {
  const definition = getGenerationDefinition(modelId, operation);
  const schema = getGenerationSchema(modelId, operation);
  if (!definition || !schema) return [];
  const required = new Set(schema.required as string[]);
  const properties = schema.properties as Record<ArgumentName, FieldSchema>;
  const caps = definition.capabilities;
  const routeResolutions = route ? routeResolutionsForOperation(route, operation) : undefined;
  const routeDurations = route ? routeDurationsForOperation(route, operation) : undefined;
  return Object.entries(properties).map(([key, schema]): PlaygroundField => {
    const name = key as ArgumentName;
    const field: PlaygroundField = {
      name,
      schema,
      required: required.has(name),
      advanced: !required.has(name) && !primary.has(name),
      ...(typeof schema.minimum === 'number' ? { minimum: schema.minimum } : {}),
      ...(typeof schema.maximum === 'number' ? { maximum: schema.maximum } : {}),
      ...(Array.isArray(schema.enum) ? { choices: schema.enum } : {}),
    };
    if (name === 'resolution')
      field.choices = caps.resolutions.filter(
        (value) => !routeResolutions || routeResolutions.includes(value),
      );
    if (name === 'aspectRatio') field.choices = caps.aspectRatios;
    if (name === 'quality' && caps.quality) field.choices = caps.quality;
    if (name === 'complexity' && modelId === 'fal/flux-3-max-video')
      field.choices = ['low', 'high'];
    if (name === 'thinkingLevel') {
      if (modelId === 'google/nano-banana-pro') field.choices = ['high'];
      else if (modelId === 'google/nano-banana-2' || modelId === 'google/nano-banana-2-lite')
        field.choices = ['minimal', 'high'];
    }
    if (name === 'count') field.maximum = caps.countMaximum;
    if (name === 'prompt' && definition.promptMaximum !== null)
      field.schema = { ...schema, maxLength: definition.promptMaximum };
    if (name === 'duration' && caps.duration) {
      field.minimum = caps.duration.minimum;
      field.maximum = caps.duration.maximum;
      // fal H3 Max accepts the documented continuous range; its route duration list is not exhaustive.
      const falMax = modelId === 'minimax/h3-max' && route?.adapter === 'fal';
      if (routeDurations && !falMax)
        field.choices = [
          ...routeDurations.filter(
            (value) => value >= caps.duration!.minimum && value <= caps.duration!.maximum,
          ),
          ...(caps.duration.auto ? ['auto'] : []),
        ];
    }
    if (schema.type === 'boolean') field.choices = [true, false];
    if (name === 'audio')
      field.choices =
        caps.audio === 'switchable' ? [true, false] : caps.audio === 'always-on' ? [true] : [];
    if (name === 'promptExpansion') {
      // The shared union includes booleans and tiers; keep the actual JSON types in the request.
      field.choices = [true, false, 'disabled', 'none', 'balanced', 'quality'];
    }
    return field;
  });
}

/** Compound field edits commit one complete canonical value, preserving the previous value on failure. */
export function parseStructuredArgument(name: ArgumentName, text: string): unknown {
  if (!text.trim()) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('Enter valid JSON. Your last applied value is unchanged.');
  }
  const result = generationArgumentSchema.safeParse({ [name]: value });
  if (!result.success)
    throw new Error(
      result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '),
    );
  return result.data[name];
}

const referenceTypeTitles: Record<MediaReference['type'], string> = {
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
  document: 'Document',
};

const referenceTagOrder: readonly MediaReference['type'][] = [
  'image',
  'video',
  'audio',
  'document',
];

/**
 * Computes per-media-type badges and prompt tokens for ordered `references`, matching
 * each provider adapter's actual media ordering:
 * - Native Kling (`kling.ts`) assigns `Image1` to `firstFrame` before `refer_image`
 *   references and `Video1` to `sourceVideo` before `feature_video` references, whereas
 *   reseller wrappers (`fal.ts`, `runway.ts`) keep frames/source video in separate fields.
 *   Under Smart routing with mixed frames/source video on Kling, affected tags stay
 *   unclickable (`promptToken: null`) until a route is pinned so clicks never target the wrong asset.
 * - Native Google Omni (`google-video.ts`) binds `<IMAGE_REF_0>` / `<VIDEO_REF_0>` aliases
 *   ahead of shifted `@ImageN` indices when frames or `sourceVideo` are combined with references;
 *   only native Google accepts mixed frames/sourceVideo + references, so those aliases are also
 *   safe under Smart routing.
 * - Pure `reference-to-video` video models use per-type 1-based `@Image1`, `@Video1`, `@Audio1`.
 * - Image-edit models and `document` entries display human labels without `@` tags.
 */
export function getReferencePromptTags(
  modelId: string,
  operation: Operation,
  references: readonly MediaReference[] | undefined,
  options?: ReferencePromptTagOptions,
): ReferencePromptTag[] {
  if (!references?.length) return [];
  const definition = getGenerationDefinition(modelId, operation);
  const isVideo = definition?.modality === 'video';
  const isGoogleOmni = isVideo && modelId.startsWith('google/gemini-omni');
  const isKling = isVideo && modelId.startsWith('kling/');
  const hasGoogleMixedMedia = Boolean(
    options?.hasFirstFrame || options?.hasLastFrame || options?.hasSourceVideo,
  );
  const useGoogleNamedRefs = Boolean(
    isGoogleOmni && (!options?.route || options.route.adapter === 'google') && hasGoogleMixedMedia,
  );
  const counts: Partial<Record<MediaReference['type'], number>> = {};
  return references.map((reference) => {
    const typeIndex = (counts[reference.type] ?? 0) + 1;
    counts[reference.type] = typeIndex;
    const title = referenceTypeTitles[reference.type];
    if (!isVideo || reference.type === 'document') {
      return {
        typeIndex,
        label: `${title} ${typeIndex}`,
        promptToken: null,
      };
    }
    if (useGoogleNamedRefs && (reference.type === 'image' || reference.type === 'video')) {
      const token = `<${reference.type.toUpperCase()}_REF_${typeIndex - 1}>`;
      return { typeIndex, label: token, promptToken: token };
    }
    if (isKling) {
      const shiftedByFirstFrame = reference.type === 'image' && Boolean(options?.hasFirstFrame);
      const shiftedBySourceVideo = reference.type === 'video' && Boolean(options?.hasSourceVideo);
      if (shiftedByFirstFrame || shiftedBySourceVideo) {
        if (!options?.route) {
          // Smart routing may pick native Kling (+1 offset) or fal/Runway (separate arrays).
          return { typeIndex, label: `${title} ${typeIndex}`, promptToken: null };
        }
        if (options.route.adapter === 'kling') {
          const token = `@${title}${typeIndex + 1}`;
          return { typeIndex, label: token, promptToken: token };
        }
      }
    }
    const token = `@${title}${typeIndex}`;
    return { typeIndex, label: token, promptToken: token };
  });
}

/** Explains why reference prompt tags require pinning a route when adapters disagree on numbering. */
export function getReferenceTagRouteNote(
  modelId: string,
  operation: Operation,
  references: readonly MediaReference[] | undefined,
  options?: ReferencePromptTagOptions,
): string | null {
  if (options?.route) return null;
  const definition = getGenerationDefinition(modelId, operation);
  if (definition?.modality !== 'video' || !modelId.startsWith('kling/')) return null;
  const activeTypes = references?.length
    ? new Set(references.map((reference) => reference.type))
    : new Set(definition.capabilities.references.types);
  const hasImageConflict = Boolean(options?.hasFirstFrame) && activeTypes.has('image');
  const hasVideoConflict = Boolean(options?.hasSourceVideo) && activeTypes.has('video');
  if (!hasImageConflict && !hasVideoConflict) return null;
  return 'Pin a provider route to insert exact prompt tags when combining frames or source video with references — Kling AI numbers the first frame/source video first, while fal/Runway use separate reference lists.';
}

/** Sample prompt tokens shown in the empty References hint, matched to the model's supported types. */
export function exampleReferencePromptTokens(
  modelId: string,
  operation: Operation,
  options?: ReferencePromptTagOptions,
): string[] {
  const definition = getGenerationDefinition(modelId, operation);
  if (!definition || definition.modality !== 'video') return [];
  const supported = referenceTagOrder.filter(
    (type) => type !== 'document' && definition.capabilities.references.types.includes(type),
  );
  if (!supported.length) return [];
  const sample: MediaReference[] = supported.map((type) => ({ type, asset: { url: '' } }));
  return getReferencePromptTags(modelId, operation, sample, options)
    .map((entry) => entry.promptToken)
    .filter((token): token is string => Boolean(token));
}

const isTokenBoundaryChar = (char: string | undefined) =>
  char === undefined || !/[A-Za-z0-9_@<>]/.test(char);

/** Checks whether a prompt contains an exact whole-token reference (e.g. `@Image1` won't match `@Image10`). */
export function promptContainsReferenceToken(prompt: string | undefined, token: string): boolean {
  if (!prompt || !token) return false;
  let offset = 0;
  while (offset <= prompt.length - token.length) {
    const found = prompt.indexOf(token, offset);
    if (found === -1) return false;
    const before = found > 0 ? prompt[found - 1] : undefined;
    const after = found + token.length < prompt.length ? prompt[found + token.length] : undefined;
    if (isTokenBoundaryChar(before) && isTokenBoundaryChar(after)) return true;
    offset = found + 1;
  }
  return false;
}

/** Inserts a reference token at the saved textarea selection (or appends cleanly with spacing). */
export function insertPromptToken(
  prompt: string | undefined,
  token: string,
  selection?: { start: number; end: number } | null,
): { text: string; caret: number } {
  const current = prompt ?? '';
  const start = selection ? Math.max(0, Math.min(selection.start, current.length)) : current.length;
  const end = selection ? Math.max(start, Math.min(selection.end, current.length)) : current.length;
  const before = current.slice(0, start);
  const after = current.slice(end);
  const needsLeadingSpace = before.length > 0 && !/\s$/.test(before);
  const needsTrailingSpace = after.length > 0 && !/^[\s.,!?;:)\]}]/.test(after);
  const inserted = `${needsLeadingSpace ? ' ' : ''}${token}${needsTrailingSpace ? ' ' : ''}`;
  return {
    text: `${before}${inserted}${after}`,
    caret: before.length + (needsLeadingSpace ? 1 : 0) + token.length,
  };
}

/**
 * Asset-input mode shortcuts shown on text-only operations (`text-to-video`, `text-to-image`)
 * so users can attach frames, references, or source media in one click.
 */
export function getAssetOperationShortcuts(
  modelId: string,
  currentOperation: Operation,
  supportedOperations: readonly Operation[],
): AssetOperationShortcut[] {
  if (currentOperation !== 'text-to-video' && currentOperation !== 'text-to-image') return [];
  const available = new Set(supportedOperations);
  const shortcuts: AssetOperationShortcut[] = [];
  if (currentOperation === 'text-to-video') {
    if (available.has('image-to-video')) {
      const i2v = getGenerationDefinition(modelId, 'image-to-video');
      shortcuts.push({
        operation: 'image-to-video',
        label: i2v?.capabilities.frames.last ? 'First / last frame' : 'First frame',
      });
    }
    if (available.has('reference-to-video')) {
      const r2v = getGenerationDefinition(modelId, 'reference-to-video');
      const types = r2v?.capabilities.references.types ?? [];
      shortcuts.push({
        operation: 'reference-to-video',
        label: types.length > 0 ? `References · ${types.join('/')}` : 'References',
      });
    }
    if (available.has('video-edit')) {
      shortcuts.push({ operation: 'video-edit', label: 'Edit video' });
    }
    if (available.has('video-extend')) {
      shortcuts.push({ operation: 'video-extend', label: 'Extend video' });
    }
  } else if (available.has('image-edit')) {
    const edit = getGenerationDefinition(modelId, 'image-edit');
    const types = edit?.capabilities.references.types ?? [];
    const extraTypes = types.filter((type) => type !== 'image');
    shortcuts.push({
      operation: 'image-edit',
      label: extraTypes.length > 0 ? `Edit · ${types.join('/')}` : 'Edit / reference image',
    });
  }
  return shortcuts;
}
