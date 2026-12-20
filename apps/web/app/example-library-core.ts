import type { Catalog, Operation } from '@media-router/contracts';
import { getGenerationDefinition } from '@media-router/contracts/generation';
import { playgroundExamples } from './playground-example-data';

// Display fields only. Keep request settings, workspace handles and private inputs separate.
export interface GalleryExample {
  id: string;
  modelId: string;
  operation: Operation;
  title: string;
  kind: 'video' | 'image' | 'audio';
  src: string;
  thumbnail?: string;
  /** Optional silent, lower-bandwidth video for the model-page grid only. */
  preview?: string;
  portrait?: boolean;
  waveform?: string;
  settings: string;
  prompt?: string;
  /** Verified ISO-8601 publication or generation date (`YYYY-MM-DD` or RFC-3339 with timezone). */
  publishedAt?: string;
  source?: { label: string; url: string };
}

export interface ParsedExampleSettings {
  resolution?: string;
  aspectRatio?: string;
  duration?: string;
  audio?: string;
}

export const starterMedia: GalleryExample[] = Object.entries(playgroundExamples).flatMap(
  ([key, item]) => {
    if (!item?.result) return [];
    const [modelId, operation] = key.split(':') as [string, Operation];
    const { src, thumbnail, publishedAt, kind = 'image' } = item.result;
    return [
      {
        id: key,
        modelId,
        operation,
        kind,
        src,
        ...(thumbnail ? { thumbnail } : {}),
        ...(publishedAt ? { publishedAt } : {}),
        settings: item.settings,
        title: item.title,
        prompt: item.input.prompt,
        source: item.source,
      },
    ];
  },
);

function slugifySegment(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Deterministic 32-bit FNV-1a lowercase hex digest (8 chars) of the exact example ID. */
function stableIdHash(id: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Produces a deterministic, URL-safe, collision-free slug for a curated example.
 * Incorporates readable model + title segments plus a stable hash of the exact ID so
 * distinct examples never collide even if they share a model, operation, or title.
 */
export function exampleSlug(
  example: Pick<GalleryExample, 'id' | 'modelId' | 'operation' | 'title'>,
): string {
  const slashIdx = example.modelId.indexOf('/');
  const shortModelRaw = slashIdx === -1 ? example.modelId : example.modelId.slice(slashIdx + 1);
  const shortModelPart = slugifySegment(shortModelRaw);
  const modelPart =
    shortModelPart.length >= 4 ? shortModelPart : slugifySegment(example.modelId) || shortModelPart;
  const titlePart = slugifySegment(example.title);
  const combined =
    modelPart && titlePart && !titlePart.startsWith(modelPart)
      ? `${modelPart}-${titlePart}`
      : titlePart || modelPart || slugifySegment(example.operation) || 'example';
  let trimmedPrefix = combined;
  if (trimmedPrefix.length > 64) {
    const candidate = trimmedPrefix.slice(0, 64);
    const boundary = candidate.lastIndexOf('-');
    trimmedPrefix = boundary >= 20 ? candidate.slice(0, boundary) : candidate;
  }
  const prefix = trimmedPrefix.replace(/^-+|-+$/g, '') || 'example';
  return `${prefix}-${stableIdHash(example.id)}`;
}

export function findExampleBySlug(
  entries: readonly GalleryExample[],
  slug: string,
): GalleryExample | undefined {
  const normalized = slug.trim().toLowerCase();
  if (!normalized) return undefined;
  return entries.find((item) => exampleSlug(item) === normalized);
}

export function examplesForModelIds(
  entries: readonly GalleryExample[],
  modelIds: readonly string[],
): GalleryExample[] {
  const allowed = new Set(modelIds);
  return entries.filter((item) => allowed.has(item.modelId));
}

export function parseExampleSettings(settings: string): ParsedExampleSettings {
  const parsed: ParsedExampleSettings = {};
  for (const rawToken of settings.split(/[·|]/)) {
    const token = rawToken.trim();
    if (!token) continue;
    if (!parsed.resolution && /^(?:\d{3,4}p|[1248]K|\d{3,4}\s*[×x]\s*\d{3,4})$/i.test(token)) {
      parsed.resolution = token;
      continue;
    }
    if (!parsed.aspectRatio && /^(?:\d{1,2}:\d{1,2}|source aspect)$/i.test(token)) {
      parsed.aspectRatio = token;
      continue;
    }
    if (
      !parsed.duration &&
      /^(?:\d+(?:\.\d+)?\s*(?:s|sec|secs|second|seconds)|source duration)$/i.test(token)
    ) {
      parsed.duration = token;
      continue;
    }
    if (!parsed.audio && /^audio\s+(?:on|off)$/i.test(token)) {
      parsed.audio = token;
    }
  }
  return parsed;
}

export function collectExamples(catalog: Catalog, extra: readonly GalleryExample[] = []) {
  const supported = new Set(
    catalog.routes.flatMap((r) =>
      r.status === 'retired' ? [] : r.operations.map((op) => r.modelId + ':' + op),
    ),
  );
  // IDs identify both React cards and deep links. Check the whole collection
  // before filtering to a single model page so every entry point agrees.
  const seen = new Set<string>();
  const entries = [...extra, ...starterMedia];
  for (const { id } of entries) {
    if (!id.trim()) throw new Error('Gallery examples require a non-empty ID.');
    if (seen.has(id)) throw new Error('Duplicate gallery example ID: ' + id);
    seen.add(id);
  }
  return entries.filter((item) => item.src && supported.has(item.modelId + ':' + item.operation));
}

export function matchingExamples(
  entries: readonly GalleryExample[],
  modelId: string,
  operation: Operation,
) {
  return entries.filter((item) => item.modelId === modelId && item.operation === operation);
}

export function promptIdeas(
  catalog: Catalog,
  entries: readonly GalleryExample[],
  modelId: string,
  operation: Operation,
) {
  const definition = getGenerationDefinition(modelId, operation);
  if (!definition?.commonArguments.includes('prompt')) return [];
  const models = new Map(catalog.models.map((m) => [m.id, m]));
  return entries.flatMap((example) => {
    const model = models.get(example.modelId);
    const text = example.prompt;
    if (
      !model ||
      model.id === modelId ||
      example.operation !== operation ||
      !text ||
      (definition.promptMaximum && text.length > definition.promptMaximum)
    )
      return [];
    return [{ model, text, example }];
  });
}
