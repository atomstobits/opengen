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

export type RestoredRemix = Edits & {
  autoInspect?: boolean;
};

export function saveRemix(
  storage: Storage,
  page: SkillsPath,
  draft: Draft,
  options?: { autoInspect?: boolean },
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
  };
}
