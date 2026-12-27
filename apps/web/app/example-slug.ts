import type { Operation } from '@media-router/contracts';

// Display fields only. Keep request settings, workspace handles and private inputs separate.
export interface GalleryExample {
  id: string;
  modelId: string;
  operation: Operation;
  title: string;
  kind: 'video' | 'image' | 'audio' | '3d';
  src: string;
  thumbnail?: string;
  /** Optional silent, lower-bandwidth video for the model-page grid only. */
  preview?: string;
  portrait?: boolean;
  waveform?: string;
  settings: string;
  prompt?: string;
  /** The Blender script, for an example that has a script instead of a prompt. */
  script?: string;
  /** Verified ISO-8601 publication or generation date (`YYYY-MM-DD` or RFC-3339 with timezone). */
  publishedAt?: string;
  /** Optional explicit license / attribution notice (e.g. CC BY-NC-SA 4.0 research-only models). */
  license?: string;
  source?: { label: string; url: string };
}

export interface ParsedExampleSettings {
  resolution?: string;
  aspectRatio?: string;
  duration?: string;
  audio?: string;
}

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
