import type { ReverseVideoBriefState as Draft } from './reverse-video-brief';
import type { SkillsPath } from './example-paths';

// Only the current tab can resume a draft. The nonce is separate from any
// analytics identifier, and login only ever receives the nonce + public IDs.
const key = 'opengen:skills:remix:v1';
const lifetime = 20 * 60 * 1000;
type Edits = Pick<
  Draft,
  | 'sourceMode'
  | 'sourceUrl'
  | 'brief'
  | 'localFileHint'
  | 'workMode'
  | 'aspectRatio'
  | 'reuseAudio'
  | 'reuseVisuals'
>;

export const SKILL_AGENT_SLUGS = [
  'claude',
  'chatgpt',
  'grok',
  'codex',
  'cursor',
  'muse',
  'claude-code',
] as const;
export type SkillAgentSlug = (typeof SKILL_AGENT_SLUGS)[number];
const KNOWN_AGENT_SLUGS: ReadonlySet<string> = new Set(SKILL_AGENT_SLUGS);

function isSkillAgentSlug(value: unknown): value is SkillAgentSlug {
  return typeof value === 'string' && KNOWN_AGENT_SLUGS.has(value);
}

export type RestoredRemix = Edits & {
  autoInspect?: boolean;
  focusUpload?: boolean;
  client?: SkillAgentSlug;
};

export function saveRemix(
  storage: Storage,
  page: SkillsPath,
  draft: Draft,
  options?: { autoInspect?: boolean; focusUpload?: boolean; client?: string },
) {
  const id = crypto.randomUUID();
  const edits: Edits = {
    sourceMode: draft.sourceMode,
    sourceUrl: draft.sourceMode === 'url' ? draft.sourceUrl : '',
    localFileHint: draft.sourceMode === 'local' ? draft.localFileHint : '',
    workMode: draft.workMode,
    brief: draft.brief,
    aspectRatio: draft.aspectRatio,
    reuseAudio: draft.reuseAudio === true,
    reuseVisuals: draft.reuseVisuals === true,
  };
  storage.setItem(
    key,
    JSON.stringify({
      id,
      page,
      edits,
      ...(options?.autoInspect === true ? { autoInspect: true } : {}),
      ...(options?.focusUpload === true ? { focusUpload: true } : {}),
      ...(isSkillAgentSlug(options?.client) ? { client: options.client } : {}),
      created: Date.now(),
    }),
  );
  return id;
}

export function takeRemix(
  storage: Storage,
  page: SkillsPath,
  id: string | null,
): RestoredRemix | null {
  const raw = storage.getItem(key);
  if (!raw) return null;
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    storage.removeItem(key);
    return null;
  }
  const age = Date.now() - value?.created;
  if (!Number.isFinite(age) || age < 0 || age > lifetime) {
    storage.removeItem(key);
    return null;
  }
  if (!id || value.id !== id || value.page !== page) return null;
  storage.removeItem(key);
  const edits = value.edits;
  if (
    !edits ||
    !['local', 'url', 'attachment'].includes(edits.sourceMode) ||
    !['replicate', 'remix'].includes(edits.workMode) ||
    !['match', '9:16', '16:9', '1:1'].includes(edits.aspectRatio) ||
    [edits.sourceUrl, edits.localFileHint, edits.brief].some((v) => typeof v !== 'string')
  )
    return null;
  // Never take spend limits, rendering options or authorization from browser storage.
  const { sourceMode, sourceUrl, localFileHint, workMode, brief, aspectRatio } = edits;
  return {
    sourceMode,
    sourceUrl,
    localFileHint,
    workMode,
    brief,
    aspectRatio,
    reuseAudio: edits.reuseAudio === true,
    reuseVisuals: edits.reuseVisuals === true,
    ...(value.autoInspect === true ? { autoInspect: true } : {}),
    ...(value.focusUpload === true ? { focusUpload: true } : {}),
    ...(isSkillAgentSlug(value.client) ? { client: value.client } : {}),
  };
}
